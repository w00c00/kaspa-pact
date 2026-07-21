import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { kip20CovenantId } from "../app/lib/covenant-id.ts";

let sdkPromise;

async function sdk() {
  if (!sdkPromise) {
    sdkPromise = (async () => {
      const kaspa = await import(new URL("../public/kaspa/kaspa.js", import.meta.url));
      const wasm = await readFile(new URL("../public/kaspa/kaspa_bg.wasm", import.meta.url));
      await kaspa.default({ module_or_path: wasm });
      return kaspa;
    })();
  }
  return sdkPromise;
}

const ADDRESS = "kaspatest:qz9dvce5d92czd6t6msm5km3p5m9dyxh5av9xkzjl6pz8hhvc4q7wqg8njjyp";

test("browser KIP-20 hashing matches rusty-kaspa 98a4ccd", () => {
  const actual = kip20CovenantId(
    { transactionId: "61".repeat(32), index: 0 },
    [{
      index: 0,
      value: 100_000_000,
      scriptVersion: 0,
      scriptHex: "0000aa20ce57216285125006ec18197bd8184221cefa559bb0798410d99a5bba5b07cd1d87",
    }],
  );
  assert.equal(actual, "c4c790a03ecb58ecd70a00c6ec7e20d4147e668a8ec465dc397f98cf81b9b5bb");
});

test("official pinned SDK builds a version-1 covenant genesis output", async () => {
  const kaspa = await sdk();
  const outpoint = { transactionId: "11".repeat(32), index: 0 };
  const input = new kaspa.TransactionInput({
    previousOutpoint: outpoint,
    signatureScript: "",
    sequence: 0n,
    sigOpCount: 0,
    computeBudget: 10,
    utxo: {
      address: new kaspa.Address(ADDRESS),
      outpoint,
      amount: 100_500_000n,
      scriptPublicKey: kaspa.payToAddressScript(ADDRESS),
      blockDaaScore: 1n,
      isCoinbase: false,
    },
  });
  const transaction = new kaspa.Transaction({
    version: 1,
    inputs: [input],
    outputs: [new kaspa.TransactionOutput(100_000_000n, kaspa.payToScriptHashScript("51"))],
    lockTime: 0n,
    gas: 0n,
    payload: "",
    subnetworkId: "00".repeat(20),
  });
  transaction.populateGenesisCovenants([new kaspa.GenesisCovenantGroup(0, [0])]);
  const safe = JSON.parse(transaction.serializeToSafeJSON());
  assert.equal(safe.version, 1);
  assert.equal(safe.inputs[0].computeBudget, 10);
  assert.equal(safe.outputs[0].covenant.authorizingInput, 0);
  assert.match(safe.outputs[0].covenant.covenantId, /^[0-9a-f]{64}$/);
});

test("official pinned SDK preserves the covenant id on a spending UTXO", async () => {
  const kaspa = await sdk();
  const outpoint = { transactionId: "22".repeat(32), index: 0 };
  const covenantId = "33".repeat(32);
  const input = new kaspa.TransactionInput({
    previousOutpoint: outpoint,
    signatureScript: "",
    sequence: 0n,
    sigOpCount: 0,
    computeBudget: 40,
    utxo: {
      address: new kaspa.Address(ADDRESS),
      outpoint,
      amount: 100_000_000n,
      scriptPublicKey: kaspa.payToScriptHashScript("51"),
      blockDaaScore: 0n,
      isCoinbase: false,
      covenant_id: new kaspa.Hash(covenantId),
    },
  });
  const transaction = new kaspa.Transaction({
    version: 1,
    inputs: [input],
    outputs: [new kaspa.TransactionOutput(99_000_000n, kaspa.payToAddressScript(ADDRESS))],
    lockTime: 0n,
    gas: 0n,
    payload: "",
    subnetworkId: "00".repeat(20),
  });
  const safe = JSON.parse(transaction.serializeToSafeJSON());
  assert.equal(safe.inputs[0].utxo.covenantId, covenantId);
  assert.equal(safe.inputs[0].computeBudget, 40);
});

test("heartbeat continuation keeps the same covenant id on output zero", async () => {
  const kaspa = await sdk();
  const outpoint = { transactionId: "44".repeat(32), index: 0 };
  const covenantId = "55".repeat(32);
  const p2sh = kaspa.payToScriptHashScript("51");
  const output = new kaspa.TransactionOutput(98_000_000n, p2sh);
  output.covenant = new kaspa.CovenantBinding(0, new kaspa.Hash(covenantId));
  const transaction = new kaspa.Transaction({
    version: 1,
    inputs: [new kaspa.TransactionInput({
      previousOutpoint: outpoint, signatureScript: "", sequence: 0n, sigOpCount: 0, computeBudget: 40,
      utxo: {
        address: new kaspa.Address(ADDRESS), outpoint, amount: 100_000_000n,
        scriptPublicKey: p2sh, blockDaaScore: 1n, isCoinbase: false,
        covenant_id: new kaspa.Hash(covenantId),
      },
    })],
    outputs: [output], lockTime: 0n, gas: 0n, payload: "", subnetworkId: "00".repeat(20),
  });
  const safe = JSON.parse(transaction.serializeToSafeJSON());
  assert.equal(safe.outputs[0].covenant.authorizingInput, 0);
  assert.equal(safe.outputs[0].covenant.covenantId, covenantId);
  assert.equal(safe.outputs[0].value, "98000000");
});
