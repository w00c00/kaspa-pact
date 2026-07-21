import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { kip20CovenantId } from "../app/lib/covenant-id.ts";

const integration = process.env.RUN_TN10_INTEGRATION === "1" ? test : test.skip;

function push(hex) {
  const length = hex.length / 2;
  if (length <= 75) return length.toString(16).padStart(2, "0") + hex;
  if (length <= 255) return `4c${length.toString(16).padStart(2, "0")}${hex}`;
  return `4d${(length & 255).toString(16).padStart(2, "0")}${(length >> 8).toString(16).padStart(2, "0")}${hex}`;
}

function selector(index) {
  return index === 0 ? "00" : (0x50 + index).toString(16);
}

function preflightJson(json) {
  const safe = JSON.parse(json);
  const spk = (value) => typeof value === "string"
    ? { version: Number.parseInt(`${value.slice(2, 4)}${value.slice(0, 2)}`, 16), script: value.slice(4) }
    : value;
  return JSON.stringify({
    version: safe.version,
    inputs: safe.inputs.map((input) => ({
      previousOutpoint: { transactionId: input.transactionId, index: input.index },
      sequence: input.sequence,
      sigOpCount: input.sigOpCount,
      computeBudget: input.computeBudget,
      signatureScript: input.signatureScript,
      utxo: {
        amount: input.utxo.amount,
        scriptPublicKey: spk(input.utxo.scriptPublicKey),
        blockDaaScore: input.utxo.blockDaaScore,
        isCoinbase: input.utxo.isCoinbase,
        covenantId: input.utxo.covenantId,
      },
    })),
    outputs: safe.outputs.map((output) => ({ ...output, scriptPublicKey: spk(output.scriptPublicKey) })),
    subnetworkId: safe.subnetworkId,
    lockTime: safe.lockTime,
    gas: safe.gas,
    payload: safe.payload,
  });
}

integration("Kascov engine accepts funding, release, mutual refund, and timeout refund", async () => {
  const kaspa = await import(new URL("../public/kaspa/kaspa.js", import.meta.url));
  await kaspa.default({ module_or_path: await readFile(new URL("../public/kaspa/kaspa_bg.wasm", import.meta.url)) });

  const sourceFile = await readFile(new URL("../app/lib/escrow.ts", import.meta.url), "utf8");
  const source = sourceFile.match(/ESCROW_ROOM_SOURCE = `([\s\S]*?)`;/)?.[1];
  assert.ok(source);

  const buyerKey = new kaspa.PrivateKey("01".padStart(64, "0"));
  const sellerKey = new kaspa.PrivateKey("02".padStart(64, "0"));
  const buyerAddress = buyerKey.toAddress("testnet-10").toString();
  const sellerAddress = sellerKey.toAddress("testnet-10").toString();
  const buyerPubkey = buyerKey.toPublicKey().toXOnlyPublicKey().toString();
  const sellerPubkey = sellerKey.toPublicKey().toXOnlyPublicKey().toString();
  const buyerAmount = 100_000_000n;
  const sellerAmount = 200_000_000n;
  const timeout = 1_700_000_000n;

  const compile = await fetch("https://kascov.io/data/testnet-10/compile", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ source, args: [buyerPubkey, sellerPubkey, String(buyerAmount), String(sellerAmount), String(timeout)] }),
  }).then((response) => response.json());
  assert.equal(compile.ok, true, compile.error);
  const program = compile.hex;

  const makePlainInput = (key, byte, index, amount, budget = 10) => {
    const address = key.toAddress("testnet-10").toString();
    const outpoint = { transactionId: byte.repeat(64), index };
    return new kaspa.TransactionInput({
      previousOutpoint: outpoint,
      signatureScript: "",
      sequence: 0n,
      sigOpCount: 0,
      computeBudget: budget,
      utxo: {
        address: new kaspa.Address(address), outpoint, amount,
        scriptPublicKey: kaspa.payToAddressScript(address), blockDaaScore: 1n, isCoinbase: false,
      },
    });
  };

  const p2sh = kaspa.payToScriptHashScript(program);
  const funding = new kaspa.Transaction({
    version: 1,
    inputs: [
      makePlainInput(buyerKey, "1", 0, buyerAmount + 1_000_000n),
      makePlainInput(sellerKey, "2", 0, sellerAmount + 1_000_000n),
    ],
    outputs: [new kaspa.TransactionOutput(buyerAmount + sellerAmount, p2sh)],
    lockTime: 0n, gas: 0n, payload: "", subnetworkId: "00".repeat(20),
  });
  const fundingCovenantId = kip20CovenantId(
    { transactionId: "1".repeat(64), index: 0 },
    [{ index: 0, value: Number(buyerAmount + sellerAmount), scriptVersion: 0, scriptHex: p2sh.script }],
  );
  funding.outputs[0].covenant = new kaspa.CovenantBinding(0, new kaspa.Hash(fundingCovenantId));
  kaspa.signTransaction(funding, [buyerKey, sellerKey], true);
  const fundingJson = funding.serializeToSafeJSON();
  const fundingPreflight = await fetch("https://kascov.io/data/testnet-10/preflight", {
    method: "POST", headers: { "content-type": "application/json" }, body: preflightJson(fundingJson),
  }).then((response) => response.json());
  assert.equal(fundingPreflight.verdict, "ready", JSON.stringify(fundingPreflight.findings));

  const fundingSafe = JSON.parse(fundingJson);
  const covenantId = fundingSafe.outputs[0].covenant.covenantId;
  const contractAddress = kaspa.addressFromScriptPublicKey(p2sh, "testnet-10").toString();

  async function preflightSettlement(kind) {
    const contractOutpoint = { transactionId: funding.id, index: 0 };
    const contractInput = new kaspa.TransactionInput({
      previousOutpoint: contractOutpoint,
      signatureScript: "",
      sequence: 0n,
      sigOpCount: 0,
      computeBudget: 40,
      utxo: {
        address: new kaspa.Address(contractAddress), outpoint: contractOutpoint,
        amount: buyerAmount + sellerAmount,
        scriptPublicKey: kaspa.payToScriptHashScript(program), blockDaaScore: 0n, isCoinbase: false,
        covenant_id: new kaspa.Hash(covenantId),
      },
    });
    const feeInput = makePlainInput(buyerKey, kind === "release" ? "3" : kind === "mutual_refund" ? "4" : "5", 1, 3_000_000n);
    const outputs = kind === "release"
      ? [new kaspa.TransactionOutput(buyerAmount + sellerAmount, kaspa.payToAddressScript(sellerAddress))]
      : [
          new kaspa.TransactionOutput(buyerAmount, kaspa.payToAddressScript(buyerAddress)),
          new kaspa.TransactionOutput(sellerAmount, kaspa.payToAddressScript(sellerAddress)),
        ];
    const transaction = new kaspa.Transaction({
      version: 1, inputs: [contractInput, feeInput], outputs,
      lockTime: kind === "timeout_refund" ? timeout : 0n,
      gas: 0n, payload: "", subnetworkId: "00".repeat(20),
    });
    const buyerSignature = kaspa.createInputSignature(transaction, 0, buyerKey);
    const feeSignature = kaspa.createInputSignature(transaction, 1, buyerKey);
    transaction.inputs[1].signatureScript = feeSignature;
    const index = kind === "release" ? 0 : kind === "mutual_refund" ? 1 : 2;
    const sellerSignature = kind === "mutual_refund" ? kaspa.createInputSignature(transaction, 0, sellerKey) : "";
    transaction.inputs[0].signatureScript = buyerSignature + sellerSignature + selector(index) + push(program);
    const report = await fetch("https://kascov.io/data/testnet-10/preflight", {
      method: "POST", headers: { "content-type": "application/json" }, body: preflightJson(transaction.serializeToSafeJSON()),
    }).then((response) => response.json());
    assert.equal(report.verdict, "ready", `${kind}: ${JSON.stringify(report.findings)}`);
    assert.ok(report.executed?.every((item) => item.pass), `${kind}: ${JSON.stringify(report.executed)}`);
  }

  await preflightSettlement("release");
  await preflightSettlement("mutual_refund");
  await preflightSettlement("timeout_refund");
});
