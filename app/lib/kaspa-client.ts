/* eslint-disable @typescript-eslint/no-explicit-any -- The pinned wasm-bindgen SDK is loaded dynamically and exposes runtime-generated classes. */
import { FUNDING_FEE_PER_PARTY, SETTLEMENT_FEE, type EscrowActionKind } from "./escrow";
import {
  INHERITANCE_FUNDING_FEE,
  INHERITANCE_SPEND_FEE,
  computeInheritancePayouts,
  heartbeatSecondsToDaa,
  validateBeneficiaryShares,
  type InheritanceBeneficiary,
} from "./inheritance";
import { kip20CovenantId } from "./covenant-id";

export type WalletUtxo = {
  addressText: string;
  outpoint: { transactionId: string; index: number };
  amount: number;
  scriptPublicKey: { version: number; script: string };
  blockDaaScore: number;
  isCoinbase: boolean;
};

export type TransactionRoom = {
  buyerAddress: string;
  buyerAmount: number;
  buyerUtxo: WalletUtxo;
  sellerAddress: string;
  sellerAmount: number;
  sellerUtxo: WalletUtxo;
  timeoutAt: number;
  programHex: string;
  fundingTxId?: string | null;
  covenantId?: string | null;
  contractAddress?: string | null;
};

export type InheritanceTransactionVault = {
  ownerAddress: string;
  beneficiaryAddress: string;
  beneficiaries?: InheritanceBeneficiary[];
  requestedAmount: number;
  programHex: string;
  fundingTxId?: string | null;
  covenantId?: string | null;
  contractAddress?: string | null;
  currentTxId?: string | null;
  currentOutputIndex?: number | null;
  currentAmount?: number | null;
  heartbeatPeriod?: number;
};

export type InheritanceSpendKind = "inherit" | "withdraw" | "refresh";

type KaspaSdk = Record<string, any> & { default: (options?: unknown) => Promise<unknown> };
const MIN_CHANGE_OUTPUT = 10_000_000;

let sdkPromise: Promise<KaspaSdk> | null = null;

export function loadKaspaSdk() {
  if (!sdkPromise) {
    sdkPromise = (async () => {
      const url = "/kaspa/kaspa.js";
      const sdk = await import(/* @vite-ignore */ url) as KaspaSdk;
      await sdk.default({ module_or_path: "/kaspa/kaspa_bg.wasm" });
      return sdk;
    })();
  }
  return sdkPromise;
}

function rawUtxo(value: Record<string, any>, address: string): WalletUtxo {
  const entry = value.entry ?? value;
  const outpoint = value.outpoint ?? entry.outpoint;
  const scriptPublicKey = value.scriptPublicKey ?? entry.scriptPublicKey;
  return {
    addressText: address,
    outpoint: { transactionId: String(outpoint.transactionId), index: Number(outpoint.index) },
    amount: Number(value.amount ?? entry.amount),
    scriptPublicKey: { version: Number(scriptPublicKey.version ?? 0), script: String(scriptPublicKey.script) },
    blockDaaScore: Number(value.blockDaaScore ?? entry.blockDaaScore ?? 0),
    isCoinbase: Boolean(value.isCoinbase ?? entry.isCoinbase),
  };
}

export function selectContributionUtxo(values: unknown[], address: string, contribution: number) {
  const minimum = contribution + FUNDING_FEE_PER_PARTY;
  const candidates = values
    .map((value) => rawUtxo(value as Record<string, any>, address))
    .filter((value) => !value.isCoinbase && Number.isSafeInteger(value.amount) && value.amount >= minimum)
    .sort((a, b) => a.amount - b.amount);
  if (!candidates.length) throw new Error(`没有找到至少 ${(minimum / 100_000_000).toFixed(8)} TKAS 的成熟普通 UTXO`);
  return candidates[0];
}

export function selectFeeUtxo(values: unknown[], address: string, excludedOutpoint: { transactionId: string; index: number }) {
  const candidates = values
    .map((value) => rawUtxo(value as Record<string, any>, address))
    .filter((value) => !value.isCoinbase
      && Number.isSafeInteger(value.amount)
      && value.amount > SETTLEMENT_FEE + 100_000
      && !(value.outpoint.transactionId === excludedOutpoint.transactionId && value.outpoint.index === excludedOutpoint.index))
    .sort((a, b) => a.amount - b.amount);
  if (!candidates.length) throw new Error(`买方需要一个独立、成熟且大于 ${(SETTLEMENT_FEE / 100_000_000).toFixed(8)} TKAS 的手续费 UTXO`);
  return candidates[0];
}

export function selectInheritanceFundingUtxo(values: unknown[], address: string, amount: number) {
  const minimum = amount + INHERITANCE_FUNDING_FEE;
  const candidates = values
    .map((value) => rawUtxo(value as Record<string, any>, address))
    .filter((value) => !value.isCoinbase && Number.isSafeInteger(value.amount) && value.amount >= minimum)
    .sort((a, b) => a.amount - b.amount);
  if (!candidates.length) throw new Error(`没有找到至少 ${(minimum / 100_000_000).toFixed(8)} TKAS 的成熟普通 UTXO`);
  return candidates[0];
}

function sdkUtxo(sdk: KaspaSdk, value: WalletUtxo, covenantId?: string) {
  const outpoint = { transactionId: value.outpoint.transactionId, index: value.outpoint.index };
  return {
    address: new sdk.Address(value.addressText),
    outpoint,
    amount: BigInt(value.amount),
    scriptPublicKey: new sdk.ScriptPublicKey(value.scriptPublicKey.version, value.scriptPublicKey.script),
    blockDaaScore: BigInt(value.blockDaaScore),
    isCoinbase: value.isCoinbase,
    // The pinned WASM bridge currently accepts the Rust field spelling here;
    // its safe JSON serializer emits the public `covenantId` spelling.
    ...(covenantId ? { covenant_id: new sdk.Hash(covenantId) } : {}),
  };
}

function transactionInput(sdk: KaspaSdk, value: WalletUtxo, computeBudget: number, covenantId?: string, sequence = 0n) {
  return new sdk.TransactionInput({
    previousOutpoint: value.outpoint,
    signatureScript: "",
    sequence,
    sigOpCount: 0,
    computeBudget,
    utxo: sdkUtxo(sdk, value, covenantId),
  });
}

export async function buildFundingTransaction(room: TransactionRoom) {
  const sdk = await loadKaspaSdk();
  const buyerChange = room.buyerUtxo.amount - room.buyerAmount - FUNDING_FEE_PER_PARTY;
  const sellerChange = room.sellerUtxo.amount - room.sellerAmount - FUNDING_FEE_PER_PARTY;
  if (buyerChange < 0 || sellerChange < 0) throw new Error("登记的 UTXO 金额不足以覆盖锁仓金额和手续费");

  const p2sh = sdk.payToScriptHashScript(room.programHex);
  const outputs = [new sdk.TransactionOutput(BigInt(room.buyerAmount + room.sellerAmount), p2sh)];
  if (buyerChange >= MIN_CHANGE_OUTPUT) outputs.push(new sdk.TransactionOutput(BigInt(buyerChange), sdk.payToAddressScript(room.buyerAddress)));
  if (sellerChange >= MIN_CHANGE_OUTPUT) outputs.push(new sdk.TransactionOutput(BigInt(sellerChange), sdk.payToAddressScript(room.sellerAddress)));

  const transaction = new sdk.Transaction({
    version: 1,
    inputs: [transactionInput(sdk, room.buyerUtxo, 10), transactionInput(sdk, room.sellerUtxo, 10)],
    outputs,
    lockTime: 0n,
    gas: 0n,
    payload: "",
    subnetworkId: "00".repeat(20),
  });
  const covenantId = kip20CovenantId(room.buyerUtxo.outpoint, [{
    index: 0, value: room.buyerAmount + room.sellerAmount, scriptVersion: Number(p2sh.version ?? 0), scriptHex: String(p2sh.script),
  }]);
  transaction.outputs[0].covenant = new sdk.CovenantBinding(0, new sdk.Hash(covenantId));
  const covenant = transaction.outputs[0].covenant;
  const contractAddress = sdk.addressFromScriptPublicKey(transaction.outputs[0].scriptPublicKey, "testnet-10")?.toString();
  if (!covenant || !contractAddress) throw new Error("无法生成 covenant ID 或 TN10 P2SH 地址");
  return {
    json: transaction.serializeToSafeJSON(),
    covenantId: covenant.covenantId.toString(),
    contractAddress,
  };
}

export async function beneficiaryScriptFromAddress(address: string) {
  const sdk = await loadKaspaSdk();
  const script = String(sdk.payToAddressScript(address).script).toLowerCase();
  if (!/^[0-9a-f]{68}$/.test(script)) throw new Error("受益地址必须是 KasWare 使用的标准 P2PK 地址");
  return script;
}

export async function buildInheritanceFundingTransaction(vault: InheritanceTransactionVault, ownerUtxo: WalletUtxo) {
  const sdk = await loadKaspaSdk();
  const change = ownerUtxo.amount - vault.requestedAmount - INHERITANCE_FUNDING_FEE;
  if (change < 0) throw new Error("所选 UTXO 不足以覆盖锁定金额和手续费");
  const p2sh = sdk.payToScriptHashScript(vault.programHex);
  const outputs = [new sdk.TransactionOutput(BigInt(vault.requestedAmount), p2sh)];
  if (change >= MIN_CHANGE_OUTPUT) {
    outputs.push(new sdk.TransactionOutput(BigInt(change), sdk.payToAddressScript(vault.ownerAddress)));
  }
  const transaction = new sdk.Transaction({
    version: 1,
    inputs: [transactionInput(sdk, ownerUtxo, 10)],
    outputs,
    lockTime: 0n,
    gas: 0n,
    payload: "",
    subnetworkId: "00".repeat(20),
  });
  const covenantId = kip20CovenantId(ownerUtxo.outpoint, [{
    index: 0, value: vault.requestedAmount, scriptVersion: Number(p2sh.version ?? 0), scriptHex: String(p2sh.script),
  }]);
  transaction.outputs[0].covenant = new sdk.CovenantBinding(0, new sdk.Hash(covenantId));
  const covenant = transaction.outputs[0].covenant;
  const contractAddress = sdk.addressFromScriptPublicKey(transaction.outputs[0].scriptPublicKey, "testnet-10")?.toString();
  if (!covenant || !contractAddress) throw new Error("无法生成继承 covenant ID 或 TN10 P2SH 地址");
  return {
    json: transaction.serializeToSafeJSON(),
    covenantId: covenant.covenantId.toString(),
    contractAddress,
  };
}

function cleanForComparison(json: string) {
  const value = JSON.parse(json) as Record<string, any>;
  delete value.id;
  delete value.mass;
  delete value.storageMass;
  for (const input of value.inputs ?? []) input.signatureScript = "";
  return stableStringify(value);
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    const object = value as Record<string, unknown>;
    return `{${Object.keys(object).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(object[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export function assertSameTransactionStructure(expected: string, candidate: string) {
  if (cleanForComparison(expected) !== cleanForComparison(candidate)) {
    throw new Error("待签名交易的输入、输出、金额或 covenant 绑定与订单不一致");
  }
}

export async function transactionDigest(json: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(cleanForComparison(json)));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function firstPush(scriptHex: string) {
  const bytes = Uint8Array.from(scriptHex.match(/../g)?.map((value) => Number.parseInt(value, 16)) ?? []);
  if (!bytes.length) throw new Error("钱包没有返回输入签名");
  let offset = 1;
  let length = bytes[0];
  if (bytes[0] === 0x4c) { length = bytes[1]; offset = 2; }
  else if (bytes[0] === 0x4d) { length = bytes[1] | (bytes[2] << 8); offset = 3; }
  if (length < 64 || offset + length > bytes.length) throw new Error("无法从钱包签名脚本中提取 Schnorr 签名");
  return [...bytes.slice(offset, offset + length)].map((value) => value.toString(16).padStart(2, "0")).join("");
}

export function extractInputSignature(signedJson: string, inputIndex = 0) {
  const value = JSON.parse(signedJson) as { inputs?: Array<{ signatureScript?: string }> };
  return firstPush(String(value.inputs?.[inputIndex]?.signatureScript ?? ""));
}

function pushData(hex: string) {
  const bytes = Math.floor(hex.length / 2);
  if (bytes <= 75) return bytes.toString(16).padStart(2, "0") + hex;
  if (bytes <= 255) return `4c${bytes.toString(16).padStart(2, "0")}${hex}`;
  if (bytes <= 65535) return `4d${(bytes & 255).toString(16).padStart(2, "0")}${(bytes >> 8).toString(16).padStart(2, "0")}${hex}`;
  throw new Error("SilverScript 程序超过签名脚本推送上限");
}

function selectorOpcode(selector: number) {
  if (selector === 0) return "00";
  if (selector >= 1 && selector <= 16) return (0x50 + selector).toString(16);
  throw new Error("不支持的 SilverScript entrypoint selector");
}

export async function buildSettlementTransaction(room: TransactionRoom, kind: EscrowActionKind, feeUtxo: WalletUtxo) {
  if (!room.fundingTxId || !room.covenantId || !room.contractAddress) throw new Error("订单缺少已确认的 covenant 锁仓信息");
  const sdk = await loadKaspaSdk();
  const total = room.buyerAmount + room.sellerAmount;
  const contractUtxo: WalletUtxo = {
    addressText: room.contractAddress,
    outpoint: { transactionId: room.fundingTxId, index: 0 },
    amount: total,
    scriptPublicKey: { version: 0, script: sdk.payToScriptHashScript(room.programHex).script },
    blockDaaScore: 0,
    isCoinbase: false,
  };
  const feeChange = feeUtxo.amount - SETTLEMENT_FEE;
  if (feeChange <= 0) throw new Error("手续费 UTXO 金额不足");

  const outputs = kind === "release"
    ? [new sdk.TransactionOutput(BigInt(total), sdk.payToAddressScript(room.sellerAddress))]
    : [
        new sdk.TransactionOutput(BigInt(room.buyerAmount), sdk.payToAddressScript(room.buyerAddress)),
        new sdk.TransactionOutput(BigInt(room.sellerAmount), sdk.payToAddressScript(room.sellerAddress)),
      ];
  if (feeChange >= MIN_CHANGE_OUTPUT) outputs.push(new sdk.TransactionOutput(BigInt(feeChange), sdk.payToAddressScript(room.buyerAddress)));

  const transaction = new sdk.Transaction({
    version: 1,
    inputs: [transactionInput(sdk, contractUtxo, 40, room.covenantId), transactionInput(sdk, feeUtxo, 10)],
    outputs,
    lockTime: BigInt(kind === "timeout_refund" ? room.timeoutAt : 0),
    gas: 0n,
    payload: "",
    subnetworkId: "00".repeat(20),
  });
  return transaction.serializeToSafeJSON();
}

export async function applySettlementWitness(
  signedJson: string,
  kind: EscrowActionKind,
  programHex: string,
  buyerSignature: string,
  sellerSignature?: string | null,
) {
  const sdk = await loadKaspaSdk();
  const selector = kind === "release" ? 0 : kind === "mutual_refund" ? 1 : 2;
  const args = pushData(buyerSignature) + (kind === "mutual_refund" ? pushData(String(sellerSignature ?? "")) : "");
  if (kind === "mutual_refund" && !sellerSignature) throw new Error("共同退款缺少卖方签名");
  const transaction = sdk.Transaction.deserializeFromSafeJSON(signedJson);
  transaction.inputs[0].signatureScript = args + selectorOpcode(selector) + pushData(programHex);
  return transaction.serializeToSafeJSON();
}

async function inheritanceUtxo(vault: InheritanceTransactionVault) {
  if (!vault.contractAddress || !vault.covenantId || !vault.currentTxId || vault.currentAmount == null) {
    throw new Error("保险库缺少当前链上 covenant UTXO");
  }
  const sdk = await loadKaspaSdk();
  const rpc = new sdk.RpcClient({ resolver: new sdk.Resolver(), networkId: "testnet-10" });
  try {
    await rpc.connect();
    const response = await rpc.getUtxosByAddresses([vault.contractAddress]);
    const expectedScript = String(sdk.payToScriptHashScript(vault.programHex).script).toLowerCase();
    for (const reference of response.entries ?? []) {
      const raw = reference.toJSON?.() ?? reference;
      const entry = raw.entry ?? raw;
      const outpoint = raw.outpoint ?? entry.outpoint ?? reference.outpoint;
      const transactionId = String(outpoint?.transactionId ?? "").toLowerCase();
      const index = Number(outpoint?.index ?? -1);
      if (transactionId !== vault.currentTxId.toLowerCase() || index !== Number(vault.currentOutputIndex ?? 0)) continue;
      const value: WalletUtxo = {
        addressText: vault.contractAddress,
        outpoint: { transactionId, index },
        amount: Number(raw.amount ?? entry.amount ?? reference.amount),
        scriptPublicKey: {
          version: Number(raw.scriptPublicKey?.version ?? entry.scriptPublicKey?.version ?? 0),
          script: String(raw.scriptPublicKey?.script ?? entry.scriptPublicKey?.script ?? "").toLowerCase(),
        },
        blockDaaScore: Number(raw.blockDaaScore ?? entry.blockDaaScore ?? reference.blockDaaScore ?? 0),
        isCoinbase: Boolean(raw.isCoinbase ?? entry.isCoinbase ?? reference.isCoinbase),
      };
      const covenantId = String(raw.covenantId ?? entry.covenantId ?? reference.entry?.covenantId ?? "").toLowerCase();
      if (value.amount !== vault.currentAmount || value.scriptPublicKey.script !== expectedScript || covenantId !== vault.covenantId.toLowerCase()) {
        throw new Error("节点返回的保险库金额、脚本或 covenant ID 与记录不一致");
      }
      if (value.blockDaaScore <= 0) throw new Error("当前保险库 UTXO 尚未被区块确认，请稍后重试");
      return value;
    }
    throw new Error("节点没有找到当前保险库 UTXO；它可能尚未确认或已经被花费");
  } finally {
    await rpc.disconnect().catch(() => undefined);
  }
}

export async function buildInheritanceSpendTransaction(vault: InheritanceTransactionVault, kind: InheritanceSpendKind) {
  if (!vault.covenantId || vault.currentAmount == null) throw new Error("保险库尚未完成链上确认");
  if (vault.currentAmount <= INHERITANCE_SPEND_FEE) throw new Error("保险库余额不足以支付本次链上手续费");
  const sdk = await loadKaspaSdk();
  const input = await inheritanceUtxo(vault);
  const nextAmount = vault.currentAmount - INHERITANCE_SPEND_FEE;
  let outputs: any[];
  if (kind === "inherit") {
    const beneficiaries = validateBeneficiaryShares(vault.beneficiaries?.length
      ? vault.beneficiaries
      : [{ address: vault.beneficiaryAddress, shareBps: 10_000 }]);
    outputs = computeInheritancePayouts(nextAmount, beneficiaries).map((beneficiary) =>
      new sdk.TransactionOutput(beneficiary.amount, sdk.payToAddressScript(beneficiary.address)));
  } else {
    const destination = kind === "refresh" ? sdk.payToScriptHashScript(vault.programHex) : sdk.payToAddressScript(vault.ownerAddress);
    const output = new sdk.TransactionOutput(BigInt(nextAmount), destination);
    if (kind === "refresh") output.covenant = new sdk.CovenantBinding(0, new sdk.Hash(vault.covenantId));
    outputs = [output];
  }
  const transaction = new sdk.Transaction({
    version: 1,
    inputs: [transactionInput(
      sdk,
      input,
      40,
      vault.covenantId,
      kind === "inherit" ? BigInt(heartbeatSecondsToDaa(vault.heartbeatPeriod ?? 0)) : 0n,
    )],
    outputs,
    lockTime: 0n,
    gas: 0n,
    payload: "",
    subnetworkId: "00".repeat(20),
  });
  return { json: transaction.serializeToSafeJSON(), nextAmount };
}

export async function applyInheritanceWitness(
  json: string,
  kind: InheritanceSpendKind,
  programHex: string,
  ownerSignature?: string,
) {
  const sdk = await loadKaspaSdk();
  const selector = kind === "inherit" ? 0 : kind === "withdraw" ? 1 : 2;
  if (kind !== "inherit" && !ownerSignature) throw new Error("所有者签名缺失");
  const transaction = sdk.Transaction.deserializeFromSafeJSON(json);
  transaction.inputs[0].signatureScript = (ownerSignature ? pushData(ownerSignature) : "")
    + selectorOpcode(selector)
    + pushData(programHex);
  return transaction.serializeToSafeJSON();
}

export async function preflightTransaction(json: string) {
  const safe = JSON.parse(json) as Record<string, any>;
  const normalizeScriptPublicKey = (value: unknown) => {
    if (typeof value !== "string") return value;
    if (!/^[0-9a-f]{4,}$/i.test(value)) return value;
    const version = Number.parseInt(`${value.slice(2, 4)}${value.slice(0, 2)}`, 16);
    return { version, script: value.slice(4) };
  };
  const preflightJson = JSON.stringify({
    version: safe.version,
    inputs: (safe.inputs ?? []).map((input: Record<string, any>) => ({
      previousOutpoint: { transactionId: input.transactionId, index: input.index },
      sequence: input.sequence,
      sigOpCount: input.sigOpCount,
      computeBudget: input.computeBudget,
      signatureScript: input.signatureScript,
      utxo: input.utxo ? {
        amount: input.utxo.amount,
        scriptPublicKey: normalizeScriptPublicKey(input.utxo.scriptPublicKey),
        blockDaaScore: input.utxo.blockDaaScore,
        isCoinbase: input.utxo.isCoinbase,
        covenantId: input.utxo.covenantId,
      } : undefined,
    })),
    outputs: (safe.outputs ?? []).map((output: Record<string, any>) => ({
      ...output,
      scriptPublicKey: normalizeScriptPublicKey(output.scriptPublicKey),
    })),
    subnetworkId: safe.subnetworkId,
    lockTime: safe.lockTime,
    gas: safe.gas,
    payload: safe.payload,
  });
  const response = await fetch("/api/preflight", { method: "POST", headers: { "content-type": "application/json" }, body: preflightJson });
  const data = await response.json() as { verdict?: string; findings?: Array<{ severity?: string; message?: string }>; error?: unknown };
  const errors = data.findings?.filter((item) => item.severity === "error").map((item) => item.message).filter(Boolean) ?? [];
  if (!response.ok || data.verdict !== "ready" || errors.length) {
    throw new Error(`Kascov 交易预检未通过：${errors.join("；") || String(data.error ?? data.verdict ?? response.status)}`);
  }
  return data;
}

export async function broadcastTransaction(json: string) {
  const sdk = await loadKaspaSdk();
  const rpc = new sdk.RpcClient({ resolver: new sdk.Resolver(), networkId: "testnet-10" });
  try {
    await rpc.connect();
    const transaction = sdk.Transaction.deserializeFromSafeJSON(json);
    const response = await rpc.submitTransaction({ transaction, allowOrphan: false });
    return String(response.transactionId);
  } finally {
    await rpc.disconnect().catch(() => undefined);
  }
}

export async function confirmFundingUtxo(room: TransactionRoom) {
  if (!room.fundingTxId || !room.covenantId || !room.contractAddress) {
    throw new Error("房间缺少已广播的锁仓交易信息");
  }
  const sdk = await loadKaspaSdk();
  const rpc = new sdk.RpcClient({ resolver: new sdk.Resolver(), networkId: "testnet-10" });
  try {
    await rpc.connect();
    const response = await rpc.getUtxosByAddresses([room.contractAddress]);
    const expectedScript = String(sdk.payToScriptHashScript(room.programHex).script).toLowerCase();
    const expectedAmount = room.buyerAmount + room.sellerAmount;
    for (const reference of response.entries ?? []) {
      const raw = reference.toJSON?.() ?? reference;
      const entry = raw.entry ?? raw;
      const outpoint = raw.outpoint ?? entry.outpoint ?? reference.outpoint;
      const transactionId = String(outpoint?.transactionId ?? "").toLowerCase();
      const index = Number(outpoint?.index ?? -1);
      if (transactionId !== room.fundingTxId.toLowerCase() || index !== 0) continue;

      const amount = Number(raw.amount ?? entry.amount ?? reference.amount);
      const script = String(
        raw.scriptPublicKey?.script ?? entry.scriptPublicKey?.script ?? reference.scriptPublicKey?.script ?? "",
      ).toLowerCase();
      const covenantId = String(
        raw.covenantId ?? entry.covenantId ?? reference.entry?.covenantId ?? "",
      ).toLowerCase();
      const blockDaaScore = Number(raw.blockDaaScore ?? entry.blockDaaScore ?? reference.blockDaaScore ?? 0);
      if (amount !== expectedAmount || script !== expectedScript || covenantId !== room.covenantId.toLowerCase()) {
        throw new Error("节点找到同一交易输出，但金额、脚本或 covenant ID 与房间约定不一致");
      }
      return { confirmed: blockDaaScore > 0, amount, blockDaaScore };
    }
    return { confirmed: false, amount: 0, blockDaaScore: 0 };
  } finally {
    await rpc.disconnect().catch(() => undefined);
  }
}

export async function confirmInheritanceFundingUtxo(vault: InheritanceTransactionVault) {
  if (!vault.fundingTxId || !vault.covenantId || !vault.contractAddress) {
    throw new Error("保险库缺少已广播的锁仓交易信息");
  }
  const probe: InheritanceTransactionVault = {
    ...vault,
    currentTxId: vault.fundingTxId,
    currentOutputIndex: 0,
    currentAmount: vault.requestedAmount,
  };
  try {
    const value = await inheritanceUtxo(probe);
    return { confirmed: true, amount: value.amount, blockDaaScore: value.blockDaaScore };
  } catch (error) {
    if (error instanceof Error && /尚未被区块确认|没有找到/.test(error.message)) {
      return { confirmed: false, amount: 0, blockDaaScore: 0 };
    }
    throw error;
  }
}
