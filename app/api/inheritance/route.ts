import { desc, eq } from "drizzle-orm";
import { getDb } from "../../../db";
import { inheritanceVaults } from "../../../db/schema";
import {
  INHERITANCE_SPEND_FEE,
  MAX_HEARTBEAT_SECONDS,
  MAX_INHERITANCE_AMOUNT,
  MIN_HEARTBEAT_SECONDS,
  MIN_INHERITANCE_AMOUNT,
  beneficiaryPublicKeyFromScript,
  heartbeatSecondsToDaa,
  inheritanceVaultSource,
  validateBeneficiaryShares,
  validateBeneficiaryScript,
} from "../../lib/inheritance";
import { isTn10Address, normalizeXOnlyPublicKey } from "../../lib/escrow";
import { json, kascovRequestHeaders, runtimeEnv, sha256Hex } from "../../lib/server";

export const runtime = "edge";

type VaultRow = typeof inheritanceVaults.$inferSelect;
type StoredBeneficiary = { address: string; script: string; shareBps: number };

function randomHex(bytes: number) {
  const value = new Uint8Array(bytes);
  crypto.getRandomValues(value);
  return [...value].map((item) => item.toString(16).padStart(2, "0")).join("");
}

function integer(value: unknown, label: string) {
  const number = Number(value);
  if (!Number.isSafeInteger(number)) throw new Error(`${label}必须是安全整数`);
  return number;
}

function inheritanceError(error: unknown) {
  const message = error instanceof Error ? error.message : "继承保险库服务暂时不可用";
  if (/no such table|inheritance_vaults|D1 binding/i.test(message)) {
    return "继承保险库数据库尚未初始化，请先应用最新 Cloudflare D1 迁移。";
  }
  return message;
}

async function getVault(id: string) {
  const [vault] = await getDb().select().from(inheritanceVaults).where(eq(inheritanceVaults.id, id)).limit(1);
  return vault ?? null;
}

async function isOwner(vault: VaultRow, token: string | null) {
  if (!token || !/^[0-9a-f]{64}$/i.test(token)) return false;
  return await sha256Hex(token) === vault.ownerTokenHash;
}

function vaultBeneficiaries(vault: VaultRow): StoredBeneficiary[] {
  if (vault.beneficiariesJson) {
    try {
      const parsed = JSON.parse(vault.beneficiariesJson) as StoredBeneficiary[];
      if (Array.isArray(parsed) && parsed.length) return validateBeneficiaryShares(parsed.map((item) => ({
        address: String(item.address),
        script: validateBeneficiaryScript(String(item.script)),
        shareBps: integer(item.shareBps, "继承份额"),
      })));
    } catch { /* fall through to the legacy single-beneficiary columns */ }
  }
  return [{ address: vault.beneficiaryAddress, script: vault.beneficiaryScript, shareBps: 10_000 }];
}

function publicBeneficiaries(vault: VaultRow) {
  return vaultBeneficiaries(vault).map(({ address, shareBps }) => ({ address, shareBps }));
}

function publicVault(vault: VaultRow, owner: boolean) {
  return {
    id: vault.id,
    network: vault.network,
    status: vault.status,
    owner,
    ownerAddress: vault.ownerAddress,
    ownerPublicKey: vault.ownerPublicKey,
    beneficiaryAddress: vault.beneficiaryAddress,
    beneficiaries: publicBeneficiaries(vault),
    heartbeatPeriod: vault.heartbeatPeriod,
    requestedAmount: vault.requestedAmount,
    source: vault.source,
    programHex: vault.programHex,
    fundingTxId: vault.fundingTxId,
    covenantId: vault.covenantId,
    contractAddress: vault.contractAddress,
    currentTxId: vault.currentTxId,
    currentOutputIndex: vault.currentOutputIndex,
    currentAmount: vault.currentAmount,
    lastHeartbeatAt: vault.lastHeartbeatAt,
    nextHeartbeatAt: vault.nextHeartbeatAt,
    outcomeTxId: vault.outcomeTxId,
    createdAt: vault.createdAt,
    updatedAt: vault.updatedAt,
  };
}

function publicSummary(vault: VaultRow) {
  return {
    id: vault.id,
    status: vault.status,
    owner: true,
    ownerAddress: vault.ownerAddress,
    beneficiaryAddress: vault.beneficiaryAddress,
    beneficiaries: publicBeneficiaries(vault),
    heartbeatPeriod: vault.heartbeatPeriod,
    requestedAmount: vault.requestedAmount,
    currentAmount: vault.currentAmount,
    nextHeartbeatAt: vault.nextHeartbeatAt,
    outcomeTxId: vault.outcomeTxId,
    createdAt: vault.createdAt,
    updatedAt: vault.updatedAt,
  };
}

async function compileVault(request: Request, ownerPublicKey: string, beneficiaries: StoredBeneficiary[], heartbeatPeriod: number) {
  const bindings = runtimeEnv();
  const base = bindings.KASCOV_BASE_URL ?? "https://kascov.io";
  const source = inheritanceVaultSource(beneficiaries.length);
  const args = beneficiaries.length === 1
    ? [ownerPublicKey, beneficiaryPublicKeyFromScript(beneficiaries[0].script), String(heartbeatSecondsToDaa(heartbeatPeriod))]
    : [
        ownerPublicKey,
        ...beneficiaries.flatMap((beneficiary) => [beneficiaryPublicKeyFromScript(beneficiary.script), String(beneficiary.shareBps)]),
        String(heartbeatSecondsToDaa(heartbeatPeriod)),
      ];
  const response = await fetch(`${base.replace(/\/$/, "")}/data/testnet-10/compile`, {
    method: "POST",
    headers: kascovRequestHeaders(request),
    body: JSON.stringify({
      source,
      args,
    }),
  });
  const data = await response.json() as { ok?: boolean; hex?: string; error?: unknown };
  if (!response.ok || data.ok === false || !data.hex || !/^[0-9a-f]+$/i.test(data.hex)) {
    throw new Error(`固定版本继承契约编译失败：${String(data.error ?? response.status)}`);
  }
  return { programHex: data.hex.toLowerCase(), source };
}

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const id = (url.searchParams.get("id") ?? "").trim().toUpperCase();
    const address = (url.searchParams.get("address") ?? "").trim();

    if (address) {
      if (!isTn10Address(address)) return json({ error: "钱包地址无效" }, 400);
      const vaults = await getDb().select().from(inheritanceVaults)
        .where(eq(inheritanceVaults.ownerAddress, address))
        .orderBy(desc(inheritanceVaults.updatedAt))
        .limit(50);
      return json({ vaults: vaults.map(publicSummary) });
    }

    if (!/^[0-9A-F]{12}$/.test(id)) return json({ error: "保险库编号无效" }, 400);
    const vault = await getVault(id);
    if (!vault) return json({ error: "保险库不存在" }, 404);
    return json({ vault: publicVault(vault, await isOwner(vault, request.headers.get("x-vault-token"))) });
  } catch (error) {
    return json({ error: inheritanceError(error) }, 500);
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json() as Record<string, unknown>;
    const action = String(body.action ?? "");
    const now = Math.floor(Date.now() / 1000);
    const updatedAt = new Date().toISOString();

    if (action === "create") {
      const ownerAddress = String(body.ownerAddress ?? "").trim();
      if (!isTn10Address(ownerAddress)) throw new Error("所有者钱包必须是 TN10 地址");
      const ownerPublicKey = normalizeXOnlyPublicKey(String(body.ownerPublicKey ?? ""));
      const rawBeneficiaries = Array.isArray(body.beneficiaries) ? body.beneficiaries : [{
        address: body.beneficiaryAddress,
        script: body.beneficiaryScript,
        shareBps: 10_000,
      }];
      const beneficiaries = validateBeneficiaryShares(rawBeneficiaries.map((item) => {
        const value = item as Record<string, unknown>;
        const address = String(value.address ?? "").trim();
        if (!isTn10Address(address)) throw new Error("每位继承人都必须使用有效的 TN10 地址");
        if (address === ownerAddress) throw new Error("继承人钱包不能与所有者钱包相同");
        return {
          address,
          script: validateBeneficiaryScript(String(value.script ?? "")),
          shareBps: integer(value.shareBps, "继承份额"),
        };
      }));
      if (new Set(beneficiaries.map((item) => item.address)).size !== beneficiaries.length) {
        throw new Error("继承人钱包不能重复");
      }
      if (new Set(beneficiaries.map((item) => item.script)).size !== beneficiaries.length) {
        throw new Error("继承人公钥不能重复");
      }
      const heartbeatPeriod = integer(body.heartbeatPeriod, "签名周期");
      if (heartbeatPeriod < MIN_HEARTBEAT_SECONDS || heartbeatPeriod > MAX_HEARTBEAT_SECONDS) {
        throw new Error("签名周期必须在 60 秒到 10 年之间");
      }
      const requestedAmount = integer(body.requestedAmount, "锁定金额");
      if (requestedAmount < MIN_INHERITANCE_AMOUNT || requestedAmount > MAX_INHERITANCE_AMOUNT) {
        throw new Error("锁定金额必须在 0.1–10,000 TKAS 之间");
      }
      const compiled = await compileVault(request, ownerPublicKey, beneficiaries, heartbeatPeriod);
      const token = randomHex(32);
      let id = randomHex(6).toUpperCase();
      while (await getVault(id)) id = randomHex(6).toUpperCase();
      await getDb().insert(inheritanceVaults).values({
        id,
        network: "testnet-10",
        status: "awaiting_funding",
        ownerAddress,
        ownerPublicKey,
        ownerTokenHash: await sha256Hex(token),
        beneficiaryAddress: beneficiaries[0].address,
        beneficiaryScript: beneficiaries[0].script,
        beneficiariesJson: JSON.stringify(beneficiaries),
        heartbeatPeriod,
        requestedAmount,
        source: compiled.source,
        programHex: compiled.programHex,
        updatedAt,
      });
      const vault = await getVault(id);
      return json({ token, vault: publicVault(vault!, true) }, 201);
    }

    const id = String(body.id ?? "").trim().toUpperCase();
    if (!/^[0-9A-F]{12}$/.test(id)) return json({ error: "保险库编号无效" }, 400);
    const vault = await getVault(id);
    if (!vault) return json({ error: "保险库不存在" }, 404);
    const owner = await isOwner(vault, String(body.token ?? ""));

    if (action === "claim") {
      if (vault.status !== "active" || !vault.currentTxId || !vault.currentAmount) throw new Error("保险库当前不可领取");
      if (vault.nextHeartbeatAt && now < vault.nextHeartbeatAt) throw new Error("续期窗口尚未到期，链上契约不会允许领取");
      if (String(body.previousTxId ?? "").toLowerCase() !== vault.currentTxId) throw new Error("领取交易引用的不是当前保险库 UTXO");
      const txId = String(body.txId ?? "").toLowerCase();
      if (!/^[0-9a-f]{64}$/.test(txId)) throw new Error("领取交易 ID 无效");
      await getDb().update(inheritanceVaults).set({ status: "claimed", outcomeTxId: txId, updatedAt })
        .where(eq(inheritanceVaults.id, id));
      const next = await getVault(id);
      return json({ vault: publicVault(next!, false) });
    }

    if (!owner) return json({ error: "保险库操作令牌无效，请使用创建保险库时的浏览器" }, 403);

    if (action === "delete") {
      if (vault.status !== "awaiting_funding" || vault.fundingTxId) throw new Error("只有尚未广播锁仓交易的保险库可以删除");
      await getDb().delete(inheritanceVaults).where(eq(inheritanceVaults.id, id));
      return json({ deleted: true });
    }

    if (action === "mark_broadcasted") {
      if (vault.status !== "awaiting_funding") throw new Error("保险库不在等待锁仓状态");
      const fundingTxId = String(body.fundingTxId ?? "").toLowerCase();
      const covenantId = String(body.covenantId ?? "").toLowerCase();
      const contractAddress = String(body.contractAddress ?? "");
      if (!/^[0-9a-f]{64}$/.test(fundingTxId) || !/^[0-9a-f]{64}$/.test(covenantId) || !isTn10Address(contractAddress)) {
        throw new Error("锁仓交易或 covenant 标识无效");
      }
      await getDb().update(inheritanceVaults).set({
        status: "funding_broadcasted",
        fundingTxId,
        covenantId,
        contractAddress,
        updatedAt,
      }).where(eq(inheritanceVaults.id, id));
    } else if (action === "confirm_active") {
      if (vault.status !== "funding_broadcasted" || !vault.fundingTxId || !vault.covenantId) {
        throw new Error("锁仓交易尚未广播");
      }
      const txId = String(body.txId ?? "").toLowerCase();
      const covenantId = String(body.covenantId ?? "").toLowerCase();
      const amount = integer(body.amount, "链上锁定金额");
      if (txId !== vault.fundingTxId || covenantId !== vault.covenantId || amount !== vault.requestedAmount) {
        throw new Error("节点确认结果与保险库约定不一致");
      }
      await getDb().update(inheritanceVaults).set({
        status: "active",
        currentTxId: txId,
        currentOutputIndex: 0,
        currentAmount: amount,
        lastHeartbeatAt: now,
        nextHeartbeatAt: now + vault.heartbeatPeriod,
        updatedAt,
      }).where(eq(inheritanceVaults.id, id));
    } else if (action === "heartbeat") {
      if (vault.status !== "active" || !vault.currentTxId || !vault.currentAmount) throw new Error("保险库当前不能续期");
      if (String(body.previousTxId ?? "").toLowerCase() !== vault.currentTxId) throw new Error("续期交易引用的不是当前保险库 UTXO");
      const txId = String(body.txId ?? "").toLowerCase();
      const amount = integer(body.amount, "续期后金额");
      if (!/^[0-9a-f]{64}$/.test(txId) || amount !== vault.currentAmount - INHERITANCE_SPEND_FEE) {
        throw new Error("续期交易 ID 或金额无效");
      }
      await getDb().update(inheritanceVaults).set({
        currentTxId: txId,
        currentOutputIndex: 0,
        currentAmount: amount,
        lastHeartbeatAt: now,
        nextHeartbeatAt: now + vault.heartbeatPeriod,
        updatedAt,
      }).where(eq(inheritanceVaults.id, id));
    } else if (action === "withdraw") {
      if (vault.status !== "active" || !vault.currentTxId) throw new Error("保险库当前不能撤回");
      if (String(body.previousTxId ?? "").toLowerCase() !== vault.currentTxId) throw new Error("撤回交易引用的不是当前保险库 UTXO");
      const txId = String(body.txId ?? "").toLowerCase();
      if (!/^[0-9a-f]{64}$/.test(txId)) throw new Error("撤回交易 ID 无效");
      await getDb().update(inheritanceVaults).set({ status: "withdrawn", outcomeTxId: txId, updatedAt })
        .where(eq(inheritanceVaults.id, id));
    } else {
      return json({ error: "不支持的保险库操作" }, 400);
    }

    const next = await getVault(id);
    return json({ vault: publicVault(next!, true) });
  } catch (error) {
    const message = inheritanceError(error);
    const status = /令牌无效/.test(message) ? 403 : /数据库|暂时不可用/.test(message) ? 500 : 400;
    return json({ error: message }, status);
  }
}
