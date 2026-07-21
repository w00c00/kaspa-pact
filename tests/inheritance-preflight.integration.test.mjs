import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { kip20CovenantId } from "../app/lib/covenant-id.ts";
import { inheritanceVaultSource } from "../app/lib/inheritance.ts";

const integration = process.env.RUN_TN10_INTEGRATION === "1" ? test : test.skip;

function push(hex) {
  const length = hex.length / 2;
  if (length <= 75) return length.toString(16).padStart(2, "0") + hex;
  if (length <= 255) return `4c${length.toString(16).padStart(2, "0")}${hex}`;
  return `4d${(length & 255).toString(16).padStart(2, "0")}${(length >> 8).toString(16).padStart(2, "0")}${hex}`;
}

function selector(index) { return index === 0 ? "00" : (0x50 + index).toString(16); }

function preflightJson(json) {
  const safe = JSON.parse(json);
  const spk = (value) => typeof value === "string"
    ? { version: Number.parseInt(`${value.slice(2, 4)}${value.slice(0, 2)}`, 16), script: value.slice(4) }
    : value;
  return JSON.stringify({
    version: safe.version,
    inputs: safe.inputs.map((input) => ({
      previousOutpoint: { transactionId: input.transactionId, index: input.index },
      sequence: input.sequence, sigOpCount: input.sigOpCount, computeBudget: input.computeBudget,
      signatureScript: input.signatureScript,
      utxo: {
        amount: input.utxo.amount, scriptPublicKey: spk(input.utxo.scriptPublicKey),
        blockDaaScore: input.utxo.blockDaaScore, isCoinbase: input.utxo.isCoinbase,
        covenantId: input.utxo.covenantId,
      },
    })),
    outputs: safe.outputs.map((output) => ({ ...output, scriptPublicKey: spk(output.scriptPublicKey) })), subnetworkId: safe.subnetworkId, lockTime: safe.lockTime,
    gas: safe.gas, payload: safe.payload,
  });
}

integration("Kascov accepts multi-heir funding, heartbeat, withdrawal, and split inheritance", async () => {
  const kaspa = await import(new URL("../public/kaspa/kaspa.js", import.meta.url));
  await kaspa.default({ module_or_path: await readFile(new URL("../public/kaspa/kaspa_bg.wasm", import.meta.url)) });

  const ownerKey = new kaspa.PrivateKey("01".padStart(64, "0"));
  const beneficiaryKey1 = new kaspa.PrivateKey("03".padStart(64, "0"));
  const beneficiaryKey2 = new kaspa.PrivateKey("04".padStart(64, "0"));
  const ownerAddress = ownerKey.toAddress("testnet-10").toString();
  const beneficiaryAddress1 = beneficiaryKey1.toAddress("testnet-10").toString();
  const beneficiaryAddress2 = beneficiaryKey2.toAddress("testnet-10").toString();
  const ownerPubkey = ownerKey.toPublicKey().toXOnlyPublicKey().toString();
  const beneficiaryPubkey1 = kaspa.payToAddressScript(beneficiaryAddress1).script.slice(2, 66);
  const beneficiaryPubkey2 = kaspa.payToAddressScript(beneficiaryAddress2).script.slice(2, 66);
  const beneficiaryPubkeys = [beneficiaryPubkey1, beneficiaryPubkey2, ...[5, 6, 7].map((number) => {
    const key = new kaspa.PrivateKey(number.toString(16).padStart(64, "0"));
    return kaspa.payToAddressScript(key.toAddress("testnet-10").toString()).script.slice(2, 66);
  })];
  let program;
  if (process.env.LOCAL_SILVERC_ARTIFACT) {
    const artifact = JSON.parse(await readFile(process.env.LOCAL_SILVERC_ARTIFACT, "utf8"));
    program = Buffer.from(artifact.script).toString("hex");
  } else {
    for (let count = 2; count <= 5; count += 1) {
      const baseShare = count === 2 ? 6_000 : Math.floor(10_000 / count);
      const args = [ownerPubkey];
      for (let index = 0; index < count; index += 1) {
        const share = count === 2
          ? (index === 0 ? 6_000 : 4_000)
          : (index === count - 1 ? 10_000 - baseShare * (count - 1) : baseShare);
        args.push(beneficiaryPubkeys[index], String(share));
      }
      args.push("600");
      const compile = await fetch("https://kascov.io/data/testnet-10/compile", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ source: inheritanceVaultSource(count), args }),
      }).then((response) => response.json());
      assert.equal(compile.ok, true, `${count} heirs: ${compile.error}`);
      if (count === 2) program = compile.hex;
    }
  }
  assert.ok(program);
  const fundingOutpoint = { transactionId: "61".repeat(32), index: 0 };
  const fundingInput = new kaspa.TransactionInput({
    previousOutpoint: fundingOutpoint, signatureScript: "", sequence: 0n, sigOpCount: 0, computeBudget: 10,
    utxo: {
      address: new kaspa.Address(ownerAddress), outpoint: fundingOutpoint, amount: 100_500_000n,
      scriptPublicKey: kaspa.payToAddressScript(ownerAddress), blockDaaScore: 1n, isCoinbase: false,
    },
  });
  const p2sh = kaspa.payToScriptHashScript(program);
  const funding = new kaspa.Transaction({
    version: 1, inputs: [fundingInput], outputs: [new kaspa.TransactionOutput(100_000_000n, p2sh)],
    lockTime: 0n, gas: 0n, payload: "", subnetworkId: "00".repeat(20),
  });
  const fundingCovenantId = kip20CovenantId(
    fundingOutpoint,
    [{ index: 0, value: 100_000_000, scriptVersion: 0, scriptHex: p2sh.script }],
  );
  funding.outputs[0].covenant = new kaspa.CovenantBinding(0, new kaspa.Hash(fundingCovenantId));
  kaspa.signTransaction(funding, [ownerKey], true);
  const fundingReport = await fetch("https://kascov.io/data/testnet-10/preflight", {
    method: "POST", headers: { "content-type": "application/json" }, body: preflightJson(funding.serializeToSafeJSON()),
  }).then((response) => response.json());
  assert.equal(fundingReport.verdict, "ready", JSON.stringify(fundingReport));
  const covenantId = JSON.parse(funding.serializeToSafeJSON()).outputs[0].covenant.covenantId;
  const contractAddress = kaspa.addressFromScriptPublicKey(p2sh, "testnet-10").toString();

  async function preflightSpend(kind) {
    const contractOutpoint = { transactionId: funding.id, index: 0 };
    const contractInput = new kaspa.TransactionInput({
      previousOutpoint: contractOutpoint, signatureScript: "", sequence: kind === "inherit" ? 600n : 0n, sigOpCount: 0, computeBudget: 40,
      utxo: {
        address: new kaspa.Address(contractAddress), outpoint: contractOutpoint, amount: 100_000_000n,
        scriptPublicKey: p2sh, blockDaaScore: 0n, isCoinbase: false,
        covenant_id: new kaspa.Hash(covenantId),
      },
    });
    const output = new kaspa.TransactionOutput(
      kind === "inherit" ? 58_800_000n : 98_000_000n,
      kind === "refresh" ? p2sh : kaspa.payToAddressScript(kind === "withdraw" ? ownerAddress : beneficiaryAddress1),
    );
    if (kind === "refresh") output.covenant = new kaspa.CovenantBinding(0, new kaspa.Hash(covenantId));
    const outputs = kind === "inherit"
      ? [output, new kaspa.TransactionOutput(39_200_000n, kaspa.payToAddressScript(beneficiaryAddress2))]
      : [output];
    const transaction = new kaspa.Transaction({
      version: 1, inputs: [contractInput], outputs, lockTime: 0n, gas: 0n, payload: "", subnetworkId: "00".repeat(20),
    });
    const index = kind === "inherit" ? 0 : kind === "withdraw" ? 1 : 2;
    const signature = kind === "inherit" ? "" : kaspa.createInputSignature(transaction, 0, ownerKey);
    transaction.inputs[0].signatureScript = signature + selector(index) + push(program);
    const report = await fetch("https://kascov.io/data/testnet-10/preflight", {
      method: "POST", headers: { "content-type": "application/json" }, body: preflightJson(transaction.serializeToSafeJSON()),
    }).then((response) => response.json());
    assert.equal(report.verdict, "ready", `${kind}: ${JSON.stringify(report)}`);
    assert.ok(report.executed?.every((item) => item.pass), `${kind}: ${JSON.stringify(report.executed)}`);
  }

  await preflightSpend("refresh");
  await preflightSpend("withdraw");
  await preflightSpend("inherit");
});
