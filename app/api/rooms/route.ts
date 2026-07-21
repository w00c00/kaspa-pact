import { desc, eq, or } from "drizzle-orm";
import { getDb } from "../../../db";
import { escrowRooms } from "../../../db/schema";
import {
  ESCROW_ROOM_SOURCE,
  MAX_ESCROW_AMOUNT,
  MIN_ESCROW_AMOUNT,
  isTn10Address,
  normalizeXOnlyPublicKey,
  type EscrowActionKind,
} from "../../lib/escrow";
import { json, kascovRequestHeaders, runtimeEnv, sha256Hex } from "../../lib/server";

export const runtime = "edge";

type RoomRow = typeof escrowRooms.$inferSelect;
type Role = "buyer" | "seller";

function randomHex(bytes: number) {
  const value = new Uint8Array(bytes);
  crypto.getRandomValues(value);
  return [...value].map((item) => item.toString(16).padStart(2, "0")).join("");
}

function parseJson<T>(value: string | null): T | null {
  if (!value) return null;
  try { return JSON.parse(value) as T; } catch { return null; }
}

function roomError(error: unknown) {
  const message = error instanceof Error ? error.message : "订单服务暂时不可用";
  if (/no such table|escrow_rooms|D1 binding/i.test(message)) {
    return "订单数据库尚未初始化，请先应用最新 Cloudflare D1 迁移。";
  }
  return message;
}

async function getRoom(id: string) {
  const [room] = await getDb().select().from(escrowRooms).where(eq(escrowRooms.id, id)).limit(1);
  return room ?? null;
}

async function roleFor(room: RoomRow, token: string | null): Promise<Role | null> {
  if (!token || !/^[0-9a-f]{64}$/i.test(token)) return null;
  const digest = await sha256Hex(token);
  if (digest === room.buyerTokenHash) return "buyer";
  if (digest === room.sellerTokenHash) return "seller";
  return null;
}

function publicRoom(room: RoomRow, viewerRole: Role | null) {
  const authorized = viewerRole !== null;
  return {
    id: room.id,
    network: room.network,
    status: room.status,
    note: room.note,
    viewerRole,
    buyerAddress: room.buyerAddress,
    buyerPublicKey: room.buyerPublicKey,
    buyerAmount: room.buyerAmount,
    buyerUtxo: authorized ? parseJson(room.buyerUtxo) : null,
    sellerAddress: room.sellerAddress,
    sellerPublicKey: room.sellerPublicKey,
    sellerAmount: room.sellerAmount,
    sellerUtxo: authorized ? parseJson(room.sellerUtxo) : null,
    timeoutAt: room.timeoutAt,
    source: room.source,
    programHex: room.programHex,
    fundingJson: authorized ? room.fundingJson : null,
    fundingDigest: authorized ? room.fundingDigest : null,
    buyerFundingSigned: room.buyerFundingSigned,
    sellerFundingSigned: room.sellerFundingSigned,
    fundingTxId: room.fundingTxId,
    covenantId: room.covenantId,
    contractAddress: room.contractAddress,
    actionKind: room.actionKind,
    actionJson: authorized ? room.actionJson : null,
    actionDigest: authorized ? room.actionDigest : null,
    buyerActionSignature: authorized ? room.buyerActionSignature : null,
    sellerActionSignature: authorized ? room.sellerActionSignature : null,
    settlementTxId: room.settlementTxId,
    createdAt: room.createdAt,
    updatedAt: room.updatedAt,
  };
}

function publicRoomSummary(room: RoomRow, viewerRole: Role | null) {
  return {
    id: room.id,
    network: room.network,
    status: room.status,
    note: room.note,
    viewerRole,
    buyerAddress: room.buyerAddress,
    sellerAddress: room.sellerAddress,
    buyerAmount: room.buyerAmount,
    sellerAmount: room.sellerAmount,
    timeoutAt: room.timeoutAt,
    fundingTxId: room.fundingTxId,
    covenantId: room.covenantId,
    settlementTxId: room.settlementTxId,
    createdAt: room.createdAt,
    updatedAt: room.updatedAt,
  };
}

function integer(value: unknown, label: string) {
  const number = Number(value);
  if (!Number.isSafeInteger(number)) throw new Error(`${label}必须是安全整数`);
  return number;
}

function validateAmount(value: unknown, label: string) {
  const number = integer(value, label);
  if (number < MIN_ESCROW_AMOUNT || number > MAX_ESCROW_AMOUNT) {
    throw new Error(`${label}必须在 0.01–10,000 TKAS 之间`);
  }
  return number;
}

function validateUtxo(value: unknown, expectedAddress: string) {
  if (!value || typeof value !== "object") throw new Error("没有选择可用 UTXO");
  const item = value as Record<string, unknown>;
  const outpoint = (item.outpoint ?? (item.entry as Record<string, unknown> | undefined)?.outpoint) as Record<string, unknown> | undefined;
  const transactionId = String(outpoint?.transactionId ?? "");
  const index = integer(outpoint?.index, "UTXO index");
  const amount = integer(item.amount ?? (item.entry as Record<string, unknown> | undefined)?.amount, "UTXO amount");
  const scriptPublicKey = item.scriptPublicKey ?? (item.entry as Record<string, unknown> | undefined)?.scriptPublicKey;
  const address = String(item.addressText ?? item.address ?? expectedAddress);
  if (!/^[0-9a-f]{64}$/i.test(transactionId) || index < 0 || index > 0xffffffff) throw new Error("UTXO outpoint 无效");
  if (amount <= 0 || !scriptPublicKey) throw new Error("UTXO 金额或锁定脚本无效");
  if (address !== expectedAddress && !JSON.stringify(item.address ?? "").includes(expectedAddress.split(":")[1] ?? "")) {
    throw new Error("所选 UTXO 不属于当前角色的钱包地址");
  }
  const normalized = { ...item, addressText: expectedAddress, outpoint: { transactionId, index }, amount };
  const encoded = JSON.stringify(normalized);
  if (encoded.length > 16_000) throw new Error("UTXO 数据过大");
  return encoded;
}

async function compileEscrow(request: Request, buyerKey: string, sellerKey: string, buyerAmount: number, sellerAmount: number, timeoutAt: number) {
  const bindings = runtimeEnv();
  const base = bindings.KASCOV_BASE_URL ?? "https://kascov.io";
  const response = await fetch(`${base.replace(/\/$/, "")}/data/testnet-10/compile`, {
    method: "POST",
    headers: kascovRequestHeaders(request),
    body: JSON.stringify({
      source: ESCROW_ROOM_SOURCE,
      args: [buyerKey, sellerKey, String(buyerAmount), String(sellerAmount), String(timeoutAt)],
    }),
  });
  const data = await response.json() as { ok?: boolean; hex?: string; error?: unknown };
  if (!response.ok || data.ok === false || !data.hex || !/^[0-9a-f]+$/i.test(data.hex)) {
    throw new Error(`固定版本托管契约编译失败：${String(data.error ?? response.status)}`);
  }
  return data.hex.toLowerCase();
}

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const id = (url.searchParams.get("id") ?? "").trim().toUpperCase();
    const address = (url.searchParams.get("address") ?? "").trim();
    const scope = url.searchParams.get("scope");

    if (address) {
      if (!isTn10Address(address)) return json({ error: "钱包地址无效" }, 400);
      const rooms = await getDb().select().from(escrowRooms)
        .where(or(eq(escrowRooms.buyerAddress, address), eq(escrowRooms.sellerAddress, address)))
        .orderBy(desc(escrowRooms.updatedAt))
        .limit(50);
      return json({
        rooms: rooms.map((room) => publicRoomSummary(
          room,
          room.buyerAddress === address ? "buyer" : room.sellerAddress === address ? "seller" : null,
        )),
      });
    }

    if (scope === "open") {
      const rooms = await getDb().select().from(escrowRooms)
        .where(eq(escrowRooms.status, "waiting_seller"))
        .orderBy(desc(escrowRooms.updatedAt))
        .limit(30);
      return json({ rooms: rooms.map((room) => publicRoomSummary(room, null)) });
    }

    if (!/^[0-9A-F]{12}$/.test(id)) return json({ error: "订单编号无效" }, 400);
    const room = await getRoom(id);
    if (!room) return json({ error: "订单不存在" }, 404);
    const role = await roleFor(room, request.headers.get("x-room-token"));
    return json({ room: publicRoom(room, role) });
  } catch (error) {
    return json({ error: roomError(error) }, 500);
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json() as Record<string, unknown>;
    const action = String(body.action ?? "");
    const now = Math.floor(Date.now() / 1000);
    const updatedAt = new Date().toISOString();

    if (action === "create") {
      const buyerAddress = String(body.buyerAddress ?? "").trim();
      if (!isTn10Address(buyerAddress)) throw new Error("买方钱包必须连接 TN10 地址");
      const buyerPublicKey = normalizeXOnlyPublicKey(String(body.buyerPublicKey ?? ""));
      const buyerAmount = validateAmount(body.buyerAmount, "买方金额");
      const sellerAmount = validateAmount(body.sellerAmount, "卖方金额");
      const timeoutAt = integer(body.timeoutAt, "超时时间");
      if (timeoutAt < now + 600 || timeoutAt > now + 30 * 24 * 60 * 60) {
        throw new Error("超时必须设在 10 分钟到 30 天之间");
      }
      const note = String(body.note ?? "").trim().slice(0, 500);
      const token = randomHex(32);
      let id = randomHex(6).toUpperCase();
      while (await getRoom(id)) id = randomHex(6).toUpperCase();
      await getDb().insert(escrowRooms).values({
        id, network: "testnet-10", status: "waiting_seller", note,
        buyerAddress, buyerPublicKey, buyerAmount, buyerTokenHash: await sha256Hex(token),
        sellerAmount, timeoutAt, source: ESCROW_ROOM_SOURCE, updatedAt,
      });
      const room = await getRoom(id);
      return json({ token, room: publicRoom(room!, "buyer") }, 201);
    }

    const id = String(body.id ?? "").trim().toUpperCase();
    if (!/^[0-9A-F]{12}$/.test(id)) return json({ error: "订单编号无效" }, 400);
    const room = await getRoom(id);
    if (!room) return json({ error: "订单不存在" }, 404);

    if (action === "join") {
      if (room.sellerTokenHash || room.status !== "waiting_seller") throw new Error("该订单已经有卖方加入");
      const sellerAddress = String(body.sellerAddress ?? "").trim();
      if (!isTn10Address(sellerAddress)) throw new Error("卖方钱包必须连接 TN10 地址");
      if (sellerAddress === room.buyerAddress) throw new Error("买卖双方不能使用同一个地址");
      const sellerPublicKey = normalizeXOnlyPublicKey(String(body.sellerPublicKey ?? ""));
      if (sellerPublicKey === room.buyerPublicKey) throw new Error("买卖双方不能使用同一个公钥");
      const programHex = await compileEscrow(request, room.buyerPublicKey, sellerPublicKey, room.buyerAmount, room.sellerAmount, room.timeoutAt);
      const token = randomHex(32);
      await getDb().update(escrowRooms).set({
        sellerAddress, sellerPublicKey, sellerTokenHash: await sha256Hex(token), programHex,
        status: "awaiting_utxos", updatedAt,
      }).where(eq(escrowRooms.id, id));
      const next = await getRoom(id);
      return json({ token, room: publicRoom(next!, "seller") });
    }

    const role = await roleFor(room, String(body.token ?? ""));
    if (!role) return json({ error: "订单操作令牌无效，请回到创建或加入订单的浏览器" }, 403);

    if (action === "delete_room") {
      if (role !== "buyer") throw new Error("只有创建房间的买方可以删除房间");
      if (room.status !== "waiting_seller" || room.sellerTokenHash || room.buyerUtxo || room.fundingTxId) {
        throw new Error("只有尚无人加入、尚未登记资金的空房间可以删除");
      }
      await getDb().delete(escrowRooms).where(eq(escrowRooms.id, id));
      return json({ deleted: true });
    }

    if (action === "leave_room") {
      if (room.fundingTxId || room.buyerFundingSigned || room.sellerFundingSigned) {
        throw new Error("已有不可撤销的锁仓签名或广播交易，不能退出；请继续锁仓确认或按结算路径处理");
      }
      if (!["waiting_seller", "awaiting_utxos", "awaiting_funding"].includes(room.status)) {
        throw new Error("当前状态不能退出房间");
      }
      if (role === "seller") {
        await getDb().update(escrowRooms).set({
          status: "waiting_seller",
          sellerAddress: null,
          sellerPublicKey: null,
          sellerTokenHash: null,
          sellerUtxo: null,
          programHex: null,
          buyerUtxo: null,
          fundingJson: null,
          fundingDigest: null,
          buyerFundingSigned: false,
          sellerFundingSigned: false,
          updatedAt,
        }).where(eq(escrowRooms.id, id));
        return json({ left: true });
      }
      await getDb().update(escrowRooms).set({
        status: "cancelled",
        buyerUtxo: null,
        sellerUtxo: null,
        fundingJson: null,
        fundingDigest: null,
        buyerFundingSigned: false,
        sellerFundingSigned: false,
        updatedAt,
      }).where(eq(escrowRooms.id, id));
    } else if (action === "register_utxo") {
      if (!room.sellerAddress || !room.programHex) throw new Error("请先等待卖方加入并完成固定版本编译");
      if (![/^awaiting_utxos$/, /^awaiting_funding$/, /^funding_signing$/].some((pattern) => pattern.test(room.status))) {
        throw new Error("当前订单状态不能更换锁仓 UTXO");
      }
      const expectedAddress = role === "buyer" ? room.buyerAddress : room.sellerAddress;
      const encoded = validateUtxo(body.utxo, expectedAddress!);
      const patch = role === "buyer" ? { buyerUtxo: encoded } : { sellerUtxo: encoded };
      const otherReady = role === "buyer" ? Boolean(room.sellerUtxo) : Boolean(room.buyerUtxo);
      await getDb().update(escrowRooms).set({
        ...patch,
        status: otherReady ? "awaiting_funding" : "awaiting_utxos",
        fundingJson: null, fundingDigest: null, buyerFundingSigned: false, sellerFundingSigned: false,
        updatedAt,
      }).where(eq(escrowRooms.id, id));
    } else if (action === "save_funding") {
      if (!room.buyerUtxo || !room.sellerUtxo || !room.programHex) throw new Error("双方必须先登记足额 UTXO");
      const signedJson = String(body.signedJson ?? "");
      const digest = String(body.digest ?? "").toLowerCase();
      if (!signedJson || signedJson.length > 220_000 || !/^[0-9a-f]{64}$/.test(digest)) throw new Error("锁仓交易数据无效");
      if (room.fundingDigest && room.fundingDigest !== digest) throw new Error("锁仓交易结构发生变化，已拒绝签名拼接");
      await getDb().update(escrowRooms).set({
        fundingJson: signedJson,
        fundingDigest: digest,
        buyerFundingSigned: role === "buyer" ? true : room.buyerFundingSigned,
        sellerFundingSigned: role === "seller" ? true : room.sellerFundingSigned,
        status: "funding_signing",
        updatedAt,
      }).where(eq(escrowRooms.id, id));
    } else if (action === "mark_broadcasted") {
      if (!room.buyerFundingSigned || !room.sellerFundingSigned) throw new Error("锁仓交易还缺少一方签名");
      const fundingTxId = String(body.fundingTxId ?? "").toLowerCase();
      const covenantId = String(body.covenantId ?? "").toLowerCase();
      const contractAddress = String(body.contractAddress ?? "");
      if (!/^[0-9a-f]{64}$/.test(fundingTxId) || !/^[0-9a-f]{64}$/.test(covenantId) || !isTn10Address(contractAddress)) {
        throw new Error("节点返回的锁仓交易标识无效");
      }
      await getDb().update(escrowRooms).set({
        fundingTxId, covenantId, contractAddress, status: "funding_broadcasted", updatedAt,
      }).where(eq(escrowRooms.id, id));
    } else if (action === "confirm_locked") {
      if (room.status !== "funding_broadcasted" || !room.fundingTxId || !room.covenantId || !room.contractAddress) {
        throw new Error("锁仓交易尚未广播，不能标记为链上确认");
      }
      const fundingTxId = String(body.fundingTxId ?? "").toLowerCase();
      const covenantId = String(body.covenantId ?? "").toLowerCase();
      const confirmedAmount = integer(body.confirmedAmount, "链上锁仓金额");
      if (fundingTxId !== room.fundingTxId || covenantId !== room.covenantId) {
        throw new Error("链上确认结果与该房间的锁仓交易不一致");
      }
      if (confirmedAmount !== room.buyerAmount + room.sellerAmount) {
        throw new Error("链上 covenant UTXO 金额与双方约定金额不一致");
      }
      await getDb().update(escrowRooms).set({ status: "locked", updatedAt }).where(eq(escrowRooms.id, id));
    } else if (action === "mark_locked") {
      throw new Error("客户端版本已过期：锁仓必须先广播，再通过节点确认 covenant UTXO");
    } else if (action === "prepare_action") {
      if (role !== "buyer") throw new Error("放款和退款交易必须由买方发起并提供手续费 UTXO");
      if (room.status !== "locked") throw new Error("资金尚未完成链上锁仓，不能发起结算");
      const kind = String(body.kind ?? "") as EscrowActionKind;
      if (!(["release", "mutual_refund", "timeout_refund"] as string[]).includes(kind)) throw new Error("不支持的结算动作");
      if (kind === "timeout_refund" && now < room.timeoutAt) throw new Error("尚未到达超时退款时间");
      const actionJson = String(body.actionJson ?? "");
      const digest = String(body.digest ?? "").toLowerCase();
      if (!actionJson || actionJson.length > 220_000 || !/^[0-9a-f]{64}$/.test(digest)) throw new Error("结算交易数据无效");
      await getDb().update(escrowRooms).set({
        actionKind: kind, actionJson, actionDigest: digest,
        buyerActionSignature: null, sellerActionSignature: null,
        status: `${kind}_signing`, updatedAt,
      }).where(eq(escrowRooms.id, id));
    } else if (action === "save_action_signature") {
      if (!room.actionKind || !room.actionJson || !room.actionDigest) throw new Error("还没有待签名的结算交易");
      if (room.actionKind !== "mutual_refund" && role !== "buyer") throw new Error("该结算路径只接受买方签名");
      const signature = String(body.signature ?? "").toLowerCase();
      if (!/^[0-9a-f]{128,130}$/.test(signature)) throw new Error("交易 Schnorr 签名格式无效");
      const signedJson = typeof body.signedJson === "string" ? body.signedJson : null;
      if (signedJson && signedJson.length > 220_000) throw new Error("结算交易数据过大");
      await getDb().update(escrowRooms).set({
        actionJson: role === "buyer" && signedJson ? signedJson : room.actionJson,
        buyerActionSignature: role === "buyer" ? signature : room.buyerActionSignature,
        sellerActionSignature: role === "seller" ? signature : room.sellerActionSignature,
        updatedAt,
      }).where(eq(escrowRooms.id, id));
    } else if (action === "complete_action") {
      if (!room.actionKind || !room.buyerActionSignature) throw new Error("结算交易缺少买方签名");
      if (room.actionKind === "mutual_refund" && !room.sellerActionSignature) throw new Error("共同退款还缺少卖方签名");
      const settlementTxId = String(body.settlementTxId ?? "").toLowerCase();
      if (!/^[0-9a-f]{64}$/.test(settlementTxId)) throw new Error("结算交易 ID 无效");
      const status = room.actionKind === "release" ? "released" : "refunded";
      await getDb().update(escrowRooms).set({ settlementTxId, status, updatedAt }).where(eq(escrowRooms.id, id));
    } else if (action === "cancel_action") {
      if (role !== "buyer" || !room.status.endsWith("_signing")) throw new Error("当前没有可取消的结算请求");
      await getDb().update(escrowRooms).set({
        status: "locked", actionKind: null, actionJson: null, actionDigest: null,
        buyerActionSignature: null, sellerActionSignature: null, updatedAt,
      }).where(eq(escrowRooms.id, id));
    } else {
      return json({ error: "不支持的订单操作" }, 400);
    }

    const next = await getRoom(id);
    return json({ room: publicRoom(next!, role) });
  } catch (error) {
    const message = roomError(error);
    const status = /令牌无效/.test(message) ? 403 : /数据库|暂时不可用/.test(message) ? 500 : 400;
    return json({ error: message }, status);
  }
}
