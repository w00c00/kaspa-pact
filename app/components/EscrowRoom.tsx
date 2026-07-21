"use client";

import { useEffect, useMemo, useState } from "react";
import {
  applySettlementWitness,
  assertSameTransactionStructure,
  broadcastTransaction,
  buildFundingTransaction,
  buildSettlementTransaction,
  confirmFundingUtxo,
  extractInputSignature,
  preflightTransaction,
  selectContributionUtxo,
  selectFeeUtxo,
  transactionDigest,
  type TransactionRoom,
} from "../lib/kaspa-client";
import type { EscrowActionKind } from "../lib/escrow";

type Lang = "zh" | "en";
type Role = "buyer" | "seller";
type RoomKasware = {
  getAccounts(): Promise<string[]>;
  requestAccounts(): Promise<string[]>;
  getPublicKey(): Promise<string>;
  switchNetwork(network: "testnet"): Promise<unknown>;
  disconnect(origin: string): Promise<unknown>;
  getUtxoEntries(): Promise<unknown[]>;
  signPskt(request: { txJsonString: string; options: { signInputs: Array<{ index: number; sighashType: number }> } }): Promise<string>;
};
type Room = TransactionRoom & {
  id: string;
  status: string;
  note: string;
  viewerRole: Role | null;
  buyerPublicKey: string;
  sellerPublicKey: string | null;
  programHex: string | null;
  fundingJson: string | null;
  fundingDigest: string | null;
  buyerFundingSigned: boolean;
  sellerFundingSigned: boolean;
  fundingTxId: string | null;
  covenantId: string | null;
  contractAddress: string | null;
  actionKind: EscrowActionKind | null;
  actionJson: string | null;
  actionDigest: string | null;
  buyerActionSignature: string | null;
  sellerActionSignature: string | null;
  settlementTxId: string | null;
  createdAt: string;
  updatedAt: string;
};
type RoomSummary = Pick<Room,
  "id" | "status" | "note" | "buyerAddress" | "sellerAddress" | "buyerAmount" | "sellerAmount" |
  "timeoutAt" | "fundingTxId" | "covenantId" | "settlementTxId" | "createdAt" | "updatedAt"
> & { viewerRole: Role | null };

const text = {
  zh: {
    title: "TN10 双方托管订单", subtitle: "双方从各自钱包签署同一笔 v1 covenant 交易；服务器不持有私钥，也不会代付或代签。",
    create: "创建买方订单", join: "作为卖方加入", connect: "连接 KasWare", switch: "切换到 TN10", connected: "已连接", disconnect: "断开钱包",
    buyerAmount: "买方锁定 TKAS", sellerAmount: "卖方锁定 TKAS", timeout: "超时小时数", note: "交易说明（可选）",
    createButton: "创建并生成分享链接", share: "复制卖方邀请链接", copied: "邀请链接已复制",
    myRooms: "我的房间", openRooms: "等待卖方的公开房间", noRooms: "当前钱包还没有房间", noOpenRooms: "暂时没有等待加入的房间",
    newRoom: "新建房间", backToRooms: "返回房间列表", openRoom: "打开房间", joinRoom: "查看并加入",
    room: "订单", role: "你的角色", buyer: "买方", seller: "卖方", observer: "只读访客", status: "状态",
    register: "选择并登记足额 UTXO", signFunding: "检查并签署锁仓交易", broadcastFunding: "预检并广播锁仓",
    release: "买方确认放款", mutual: "发起共同退款", timeoutRefund: "执行超时退款", signAction: "签署待处理结算",
    cancel: "取消待处理结算", refresh: "刷新状态", source: "固定托管契约", kascov: "在 Kascov 验证", explorer: "查看交易",
    leave: "退出房间", cancelRoom: "取消并退出房间", deleteRoom: "删除空房间",
    leaveConfirm: "确定退出吗？退出只允许在任何一方签署锁仓交易之前进行。",
    deleteConfirm: "确定永久删除这个空房间吗？此操作无法恢复。", left: "已安全退出房间", deleted: "空房间已删除",
    signedCannotLeave: "已有锁仓签名后不能退出或删除，因为签名交易可能仍被广播。请完成链上确认后使用结算路径。",
    walletMismatch: "当前钱包不是该角色登记的地址，请切换 KasWare 账户。", install: "未检测到 KasWare 浏览器扩展。",
    mainnet: "检测到主网钱包；请允许切换到 testnet，或在 KasWare 中手动切换。", noToken: "此浏览器没有该角色的订单操作令牌。请使用创建/加入订单时的原浏览器。",
    success: "操作成功", failed: "操作失败", close: "知道了", locked: "链上节点已确认 covenant 锁仓", final: "订单已链上结算",
    compiledNotLocked: "契约模板已编译，但当前链上锁定金额仍为 0 TKAS。编译成功不代表资金生效。",
    broadcastPending: "锁仓交易已广播，正在等待节点确认 covenant UTXO。", checkConfirmation: "检查链上确认",
    fees: "锁仓时双方各预留 0.005 TKAS；结算手续费由买方额外 UTXO 支付 0.02 TKAS，不从托管金额扣除。",
  },
  en: {
    title: "TN10 two-party escrow room", subtitle: "Each party signs the same v1 covenant transaction from their own wallet. The server never holds keys, pays, or signs for either party.",
    create: "Create buyer order", join: "Join as seller", connect: "Connect KasWare", switch: "Switch to TN10", connected: "Connected", disconnect: "Disconnect wallet",
    buyerAmount: "Buyer locks TKAS", sellerAmount: "Seller locks TKAS", timeout: "Timeout in hours", note: "Trade note (optional)",
    createButton: "Create and generate invite", share: "Copy seller invite", copied: "Invite copied",
    myRooms: "My rooms", openRooms: "Public rooms waiting for a seller", noRooms: "This wallet has no rooms yet", noOpenRooms: "No rooms are waiting for a seller",
    newRoom: "New room", backToRooms: "Back to rooms", openRoom: "Open room", joinRoom: "View and join",
    room: "Room", role: "Your role", buyer: "Buyer", seller: "Seller", observer: "Read-only visitor", status: "Status",
    register: "Select and register a funded UTXO", signFunding: "Review and sign funding transaction", broadcastFunding: "Preflight and broadcast funding",
    release: "Buyer releases funds", mutual: "Request mutual refund", timeoutRefund: "Execute timeout refund", signAction: "Sign pending settlement",
    cancel: "Cancel pending settlement", refresh: "Refresh", source: "Pinned escrow covenant", kascov: "Verify on Kascov", explorer: "View transaction",
    leave: "Leave room", cancelRoom: "Cancel and leave", deleteRoom: "Delete empty room",
    leaveConfirm: "Leave this room? Leaving is only safe before either party signs the funding transaction.",
    deleteConfirm: "Permanently delete this empty room? This cannot be undone.", left: "Safely left the room", deleted: "Empty room deleted",
    signedCannotLeave: "A funding signature already exists, so the room cannot be left or deleted: the signed transaction may still be broadcast. Complete confirmation and use a settlement path.",
    walletMismatch: "The active wallet is not the address registered for this role. Switch accounts in KasWare.", install: "KasWare browser extension was not detected.",
    mainnet: "A mainnet wallet was detected. Allow switching to testnet or switch manually in KasWare.", noToken: "This browser does not hold the role token. Use the browser that created or joined the room.",
    success: "Success", failed: "Operation failed", close: "Close", locked: "A node confirmed the covenant funding UTXO", final: "Room settled on chain",
    compiledNotLocked: "The covenant template is compiled, but the current on-chain locked amount is still 0 TKAS. Compilation does not make funding effective.",
    broadcastPending: "The funding transaction was broadcast and is waiting for a node to confirm the covenant UTXO.", checkConfirmation: "Check on-chain confirmation",
    fees: "Each party reserves 0.005 TKAS for funding. A separate buyer UTXO pays the 0.02 TKAS settlement fee; escrowed amounts are never reduced.",
  },
} as const;

function kas(value: number | null | undefined) {
  return `${((value ?? 0) / 100_000_000).toFixed(8)} TKAS`;
}

function compact(value: string | null | undefined) {
  return value ? `${value.slice(0, 12)}…${value.slice(-8)}` : "—";
}

function statusLabel(status: string, lang: Lang) {
  const labels: Record<string, readonly [string, string]> = {
    waiting_seller: ["等待卖方加入", "Waiting for seller"],
    awaiting_utxos: ["模板已编译 · 等待双方选择资金", "Template compiled · waiting for both UTXOs"],
    awaiting_funding: ["等待双方锁仓签名", "Waiting for both funding signatures"],
    funding_signing: ["锁仓签名中", "Funding signatures in progress"],
    funding_broadcasted: ["已广播 · 等待链上确认", "Broadcast · awaiting on-chain confirmation"],
    locked: ["链上锁仓已确认", "On-chain lock confirmed"],
    release_signing: ["放款签名中", "Release signature in progress"],
    mutual_refund_signing: ["共同退款签名中", "Mutual refund signatures in progress"],
    timeout_refund_signing: ["超时退款签名中", "Timeout refund signature in progress"],
    released: ["已放款", "Released"],
    refunded: ["已退款", "Refunded"],
    cancelled: ["已取消", "Cancelled"],
  };
  const value = labels[status];
  return value ? value[lang === "zh" ? 0 : 1] : status;
}

async function api(body: Record<string, unknown>, token?: string) {
  const response = await fetch("/api/rooms", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...body, token }),
  });
  const data = await response.json() as { room?: Room; token?: string; deleted?: boolean; left?: boolean; error?: unknown };
  if (!response.ok) throw new Error(String(data.error ?? response.status));
  return data;
}

export function EscrowRoom({ lang }: { lang: Lang }) {
  const t = text[lang];
  const [room, setRoom] = useState<Room | null>(null);
  const [myRooms, setMyRooms] = useState<RoomSummary[]>([]);
  const [openRooms, setOpenRooms] = useState<RoomSummary[]>([]);
  const [token, setToken] = useState(() => {
    if (typeof window === "undefined") return "";
    const id = new URLSearchParams(window.location.search).get("room")?.toUpperCase();
    return id ? localStorage.getItem(`silverforge-room-${id}-token`) ?? "" : "";
  });
  const [walletAddress, setWalletAddress] = useState("");
  const [publicKey, setPublicKey] = useState("");
  const [buyerKas, setBuyerKas] = useState("1");
  const [sellerKas, setSellerKas] = useState("1");
  const [timeoutHours, setTimeoutHours] = useState("24");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState("");
  const [modal, setModal] = useState<{ ok: boolean; title: string; message: string } | null>(null);

  const role = room?.viewerRole ?? null;
  const expectedAddress = role === "buyer" ? room?.buyerAddress : role === "seller" ? room?.sellerAddress : null;
  const walletMatches = Boolean(expectedAddress && expectedAddress === walletAddress);
  const roomUrl = useMemo(() => room && typeof window !== "undefined" ? `${window.location.origin}${window.location.pathname}?room=${room.id}#escrow-room` : "", [room]);

  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("room")?.toUpperCase();
    void fetch("/api/rooms?scope=open").then(async (response) => {
      const data = await response.json() as { rooms?: RoomSummary[] };
      if (response.ok) setOpenRooms(data.rooms ?? []);
    }).catch(() => undefined);
    if (!id) return;
    const saved = localStorage.getItem(`silverforge-room-${id}-token`) ?? "";
    const controller = new AbortController();
    void fetch(`/api/rooms?id=${encodeURIComponent(id)}`, {
      headers: saved ? { "x-room-token": saved } : {},
      signal: controller.signal,
    }).then(async (response) => {
      const data = await response.json() as { room?: Room };
      if (response.ok && data.room) setRoom(data.room);
    }).catch(() => undefined);
    return () => controller.abort();
  }, []);

  function notify(ok: boolean, message: string) {
    setModal({ ok, title: ok ? t.success : t.failed, message });
  }

  async function loadRoom(id = room?.id, roomToken = token) {
    if (!id) return null;
    const response = await fetch(`/api/rooms?id=${encodeURIComponent(id)}`, { headers: roomToken ? { "x-room-token": roomToken } : {} });
    const data = await response.json() as { room?: Room; error?: unknown };
    if (!response.ok || !data.room) throw new Error(String(data.error ?? response.status));
    setRoom(data.room);
    return data.room;
  }

  async function loadRoomLists(address = walletAddress) {
    const [mineResponse, openResponse] = await Promise.all([
      address ? fetch(`/api/rooms?address=${encodeURIComponent(address)}`) : Promise.resolve(null),
      fetch("/api/rooms?scope=open"),
    ]);
    if (mineResponse) {
      const mine = await mineResponse.json() as { rooms?: RoomSummary[]; error?: unknown };
      if (!mineResponse.ok) throw new Error(String(mine.error ?? mineResponse.status));
      setMyRooms(mine.rooms ?? []);
    } else {
      setMyRooms([]);
    }
    const open = await openResponse.json() as { rooms?: RoomSummary[]; error?: unknown };
    if (!openResponse.ok) throw new Error(String(open.error ?? openResponse.status));
    setOpenRooms(open.rooms ?? []);
  }

  async function openRoom(id: string) {
    const saved = localStorage.getItem(`silverforge-room-${id}-token`) ?? "";
    setToken(saved);
    await loadRoom(id, saved);
    history.replaceState(null, "", `${location.pathname}?room=${id}#escrow-room`);
  }

  function closeRoom() {
    setRoom(null);
    setToken("");
    history.replaceState(null, "", `${location.pathname}#escrow-room`);
    void loadRoomLists(walletAddress).catch(() => undefined);
  }

  async function connectWallet(forceSwitch = false) {
    const wallet = (window as unknown as { kasware?: RoomKasware }).kasware;
    if (!wallet) throw new Error(t.install);
    let accounts = await wallet.getAccounts().catch(() => []);
    if (!accounts.length) accounts = await wallet.requestAccounts();
    let address = String(accounts[0] ?? "");
    if (forceSwitch || !address.startsWith("kaspatest:")) {
      try { await wallet.switchNetwork("testnet"); } catch { throw new Error(t.mainnet); }
      accounts = await wallet.getAccounts().catch(() => []);
      if (!accounts.length) accounts = await wallet.requestAccounts();
      address = String(accounts[0] ?? "");
    }
    if (!address.startsWith("kaspatest:")) throw new Error(t.mainnet);
    const key = String(await wallet.getPublicKey());
    setWalletAddress(address); setPublicKey(key);
    await loadRoomLists(address);
    return { address, key };
  }

  async function disconnectWallet() {
    const wallet = (window as unknown as { kasware?: RoomKasware }).kasware;
    try { await wallet?.disconnect(window.location.origin); } catch { /* wallet may already be disconnected */ }
    setWalletAddress("");
    setPublicKey("");
    setMyRooms([]);
  }

  async function run(label: string, task: () => Promise<void>) {
    setBusy(label);
    try { await task(); } catch (error) { notify(false, error instanceof Error ? error.message : String(error)); }
    finally { setBusy(""); }
  }

  async function createRoom() {
    await run("create", async () => {
      const wallet = walletAddress && publicKey ? { address: walletAddress, key: publicKey } : await connectWallet();
      const buyerAmount = Math.round(Number(buyerKas) * 100_000_000);
      const sellerAmount = Math.round(Number(sellerKas) * 100_000_000);
      const hours = Number(timeoutHours);
      if (!Number.isFinite(hours)) throw new Error("超时时间无效");
      const data = await api({
        action: "create", buyerAddress: wallet.address, buyerPublicKey: wallet.key,
        buyerAmount, sellerAmount, timeoutAt: Math.floor(Date.now() / 1000 + hours * 3600), note,
      });
      const next = data.room!;
      const nextToken = String(data.token);
      localStorage.setItem(`silverforge-room-${next.id}-token`, nextToken);
      setToken(nextToken); setRoom(next);
      history.replaceState(null, "", `${location.pathname}?room=${next.id}#escrow-room`);
      await loadRoomLists(wallet.address);
      notify(true, `${t.room} ${next.id} · ${t.share}`);
    });
  }

  async function joinRoom() {
    if (!room) return;
    await run("join", async () => {
      const wallet = walletAddress && publicKey ? { address: walletAddress, key: publicKey } : await connectWallet();
      const data = await api({ action: "join", id: room.id, sellerAddress: wallet.address, sellerPublicKey: wallet.key });
      const nextToken = String(data.token);
      localStorage.setItem(`silverforge-room-${room.id}-token`, nextToken);
      setToken(nextToken); setRoom(data.room!);
      await loadRoomLists(wallet.address);
      notify(true, `${t.seller} · ${t.room} ${room.id}`);
    });
  }

  async function copyInvite() {
    await navigator.clipboard.writeText(roomUrl);
    notify(true, t.copied);
  }

  function requireRoleWallet() {
    if (!role || !token) throw new Error(t.noToken);
    if (!walletMatches) throw new Error(t.walletMismatch);
    const wallet = (window as unknown as { kasware?: RoomKasware }).kasware;
    if (!wallet) throw new Error(t.install);
    return wallet;
  }

  async function registerUtxo() {
    if (!room || !role) return;
    await run("utxo", async () => {
      const wallet = requireRoleWallet();
      const contribution = role === "buyer" ? room.buyerAmount : room.sellerAmount;
      const utxo = selectContributionUtxo(await wallet.getUtxoEntries(), walletAddress, contribution);
      const data = await api({ action: "register_utxo", id: room.id, utxo }, token);
      setRoom(data.room!);
      notify(true, `${role === "buyer" ? t.buyer : t.seller}: ${kas(utxo.amount)}`);
    });
  }

  function transactionRoom(value: Room): TransactionRoom {
    if (!value.buyerUtxo || !value.sellerUtxo || !value.sellerAddress || !value.programHex) throw new Error("订单交易资料尚未完整");
    return value as unknown as TransactionRoom;
  }

  async function confirmFunding(value = room) {
    if (!value?.fundingTxId || !value.covenantId || !value.contractAddress) {
      throw new Error("锁仓交易尚未广播");
    }
    const confirmation = await confirmFundingUtxo(transactionRoom(value));
    if (!confirmation.confirmed) {
      setRoom(value);
      notify(true, `${t.broadcastPending}\n${value.fundingTxId}`);
      return false;
    }
    const data = await api({
      action: "confirm_locked",
      id: value.id,
      fundingTxId: value.fundingTxId,
      covenantId: value.covenantId,
      confirmedAmount: confirmation.amount,
    }, token);
    setRoom(data.room!);
    await loadRoomLists(walletAddress);
    notify(true, `${t.locked}\n${value.fundingTxId}`);
    return true;
  }

  async function broadcastFunding(value: Room, signedJson = value.fundingJson) {
    if (!signedJson) throw new Error("锁仓交易尚未完成双方签名");
    const expected = await buildFundingTransaction(transactionRoom(value));
    assertSameTransactionStructure(expected.json, signedJson);
    await preflightTransaction(signedJson);
    const fundingTxId = await broadcastTransaction(signedJson);
    const data = await api({
      action: "mark_broadcasted", id: value.id, fundingTxId,
      covenantId: expected.covenantId, contractAddress: expected.contractAddress,
    }, token);
    setRoom(data.room!);
    await loadRoomLists(walletAddress);
    await confirmFunding(data.room!);
  }

  async function signFunding() {
    if (!room || !role) return;
    await run("funding", async () => {
      const wallet = requireRoleWallet();
      const expected = await buildFundingTransaction(transactionRoom(room));
      const current = room.fundingJson ?? expected.json;
      assertSameTransactionStructure(expected.json, current);
      const signedJson = String(await wallet.signPskt({
        txJsonString: current,
        options: { signInputs: [{ index: role === "buyer" ? 0 : 1, sighashType: 1 }] },
      }));
      assertSameTransactionStructure(expected.json, signedJson);
      const data = await api({ action: "save_funding", id: room.id, signedJson, digest: await transactionDigest(expected.json) }, token);
      setRoom(data.room!);
      if (data.room?.buyerFundingSigned && data.room?.sellerFundingSigned) await broadcastFunding(data.room, signedJson);
      else notify(true, role === "buyer" ? "买方锁仓签名已保存，等待卖方。" : "卖方锁仓签名已保存，等待买方。");
    });
  }

  async function startAction(kind: EscrowActionKind) {
    if (!room || role !== "buyer") return;
    await run(kind, async () => {
      const wallet = requireRoleWallet();
      const feeUtxo = selectFeeUtxo(await wallet.getUtxoEntries(), walletAddress, room.buyerUtxo.outpoint);
      const actionJson = await buildSettlementTransaction(transactionRoom(room), kind, feeUtxo);
      const data = await api({ action: "prepare_action", id: room.id, kind, actionJson, digest: await transactionDigest(actionJson) }, token);
      setRoom(data.room!);
      await signPendingAction(data.room!);
    });
  }

  async function finishAction(value: Room, signedJson: string, buyerSignature: string, sellerSignature?: string | null) {
    const finalJson = await applySettlementWitness(signedJson, value.actionKind!, value.programHex!, buyerSignature, sellerSignature);
    await preflightTransaction(finalJson);
    const settlementTxId = await broadcastTransaction(finalJson);
    const data = await api({ action: "complete_action", id: value.id, settlementTxId }, token);
    setRoom(data.room!);
    await loadRoomLists(walletAddress);
    notify(true, `${t.final}\n${settlementTxId}`);
  }

  async function signPendingAction(value = room) {
    if (!value || !value.actionKind || !value.actionJson || !role) return;
    const wallet = requireRoleWallet();
    if (await transactionDigest(value.actionJson) !== value.actionDigest) throw new Error("结算交易结构摘要不匹配");
    const indices = role === "buyer" ? [0, 1] : [0];
    const signedJson = String(await wallet.signPskt({
      txJsonString: value.actionJson,
      options: { signInputs: indices.map((index) => ({ index, sighashType: 1 })) },
    }));
    if (await transactionDigest(signedJson) !== value.actionDigest) throw new Error("钱包返回的结算交易结构发生变化");
    const signature = extractInputSignature(signedJson, 0);
    const data = await api({ action: "save_action_signature", id: value.id, signature, signedJson: role === "buyer" ? signedJson : undefined }, token);
    const next = data.room!;
    setRoom(next);
    if (next.actionKind === "mutual_refund" && !next.sellerActionSignature) {
      notify(true, role === "buyer" ? "买方退款签名已保存，等待卖方。" : "等待买方签名。");
      return;
    }
    await finishAction(next, role === "seller" ? signedJson : next.actionJson!, next.buyerActionSignature!, next.sellerActionSignature);
  }

  async function cancelAction() {
    if (!room) return;
    await run("cancel", async () => setRoom((await api({ action: "cancel_action", id: room.id }, token)).room!));
  }

  async function leaveRoom(remove: boolean) {
    if (!room || !role) return;
    const prompt = remove ? t.deleteConfirm : t.leaveConfirm;
    if (!window.confirm(prompt)) return;
    await run(remove ? "delete-room" : "leave-room", async () => {
      await api({ action: remove ? "delete_room" : "leave_room", id: room.id }, token);
      localStorage.removeItem(`silverforge-room-${room.id}-token`);
      closeRoom();
      notify(true, remove ? t.deleted : t.left);
    });
  }

  const canRegister = role && ["awaiting_utxos", "awaiting_funding", "funding_signing"].includes(room?.status ?? "");
  const roleSignedFunding = role === "buyer" ? room?.buyerFundingSigned : room?.sellerFundingSigned;
  const terminal = ["released", "refunded"].includes(room?.status ?? "");
  const hasFundingSignature = Boolean(room?.buyerFundingSigned || room?.sellerFundingSigned);
  const canLeave = Boolean(role && !hasFundingSignature && !room?.fundingTxId
    && ["waiting_seller", "awaiting_utxos", "awaiting_funding"].includes(room?.status ?? ""));
  const canDelete = Boolean(canLeave && role === "buyer" && room?.status === "waiting_seller"
    && !room?.sellerAddress && !room?.buyerUtxo);

  return (
    <section className="escrow-section" id="escrow-room">
      <div className="escrow-heading">
        <div><span className="step">LIVE / TN10</span><h2>{t.title}</h2><p>{t.subtitle}</p></div>
        <div className="actions">
          {room && <button className="ghost" onClick={closeRoom}>{t.backToRooms}</button>}
          {!walletAddress ? <button className="wallet-btn" onClick={() => void run("wallet", async () => { await connectWallet(); })} disabled={Boolean(busy)}>{t.connect}</button>
            : <span className="network-pill live">{t.connected} · {compact(walletAddress)}</span>}
          {walletAddress && !walletAddress.startsWith("kaspatest:") && <button className="ghost" onClick={() => void run("wallet", async () => { await connectWallet(true); })}>{t.switch}</button>}
          {walletAddress && <button className="ghost" onClick={() => void run("disconnect-wallet", disconnectWallet)} disabled={Boolean(busy)}>{t.disconnect}</button>}
        </div>
      </div>

      {!room && <div className="room-directory">
        <article className="panel"><div className="panel-accent" />
          <div className="panel-head"><div><h2>{t.myRooms}</h2><p>{walletAddress ? compact(walletAddress) : t.connect}</p></div><span className="step">{myRooms.length}</span></div>
          <div className="panel-body room-list">
            {!walletAddress ? <div className="notice">{t.connect}</div> : myRooms.length === 0 ? <div className="notice">{t.noRooms}</div> : myRooms.map((item) => <button className="room-list-item" key={item.id} onClick={() => void run("open-room", async () => { await openRoom(item.id); })}>
              <span><strong>#{item.id}</strong><small>{item.viewerRole === "buyer" ? t.buyer : t.seller} · {statusLabel(item.status, lang)}</small></span>
              <span><strong>{kas(item.buyerAmount + item.sellerAmount)}</strong><small>{new Date(item.updatedAt).toLocaleString(lang === "zh" ? "zh-CN" : "en")}</small></span>
            </button>)}
          </div>
        </article>
        <article className="panel"><div className="panel-accent" />
          <div className="panel-head"><div><h2>{t.openRooms}</h2><p>TN10</p></div><span className="step">{openRooms.length}</span></div>
          <div className="panel-body room-list">
            {openRooms.length === 0 ? <div className="notice">{t.noOpenRooms}</div> : openRooms.map((item) => <button className="room-list-item" key={item.id} onClick={() => void run("open-room", async () => { await openRoom(item.id); })}>
              <span><strong>#{item.id}</strong><small>{item.note || statusLabel(item.status, lang)}</small></span>
              <span><strong>{kas(item.buyerAmount)} + {kas(item.sellerAmount)}</strong><small>{t.joinRoom}</small></span>
            </button>)}
          </div>
        </article>
      </div>}

      {!room ? <div className="escrow-grid single">
        <article className="panel"><div className="panel-accent" /><div className="panel-head"><div><h2>{t.create}</h2><p>{t.fees}</p></div><span className="step">01</span></div>
          <div className="panel-body escrow-form">
            <label><span className="label">{t.buyerAmount}</span><input className="field" inputMode="decimal" value={buyerKas} onChange={(e) => setBuyerKas(e.target.value)} /></label>
            <label><span className="label">{t.sellerAmount}</span><input className="field" inputMode="decimal" value={sellerKas} onChange={(e) => setSellerKas(e.target.value)} /></label>
            <label><span className="label">{t.timeout}</span><input className="field" inputMode="decimal" value={timeoutHours} onChange={(e) => setTimeoutHours(e.target.value)} /></label>
            <label className="wide"><span className="label">{t.note}</span><input className="field" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></label>
            <button className="primary wide" onClick={() => void createRoom()} disabled={Boolean(busy)}>{busy === "create" ? "…" : t.createButton}</button>
          </div>
        </article>
      </div> : <div className="escrow-grid">
        <article className="panel room-summary"><div className="panel-accent" />
          <div className="panel-head"><div><h2>{t.room} #{room.id}</h2><p>{room.note || t.fees}</p></div><span className="step">{statusLabel(room.status, lang)}</span></div>
          <div className="panel-body">
            <div className="room-metrics">
              <div><span>{t.role}</span><strong>{role === "buyer" ? t.buyer : role === "seller" ? t.seller : t.observer}</strong></div>
              <div><span>{t.buyer}</span><strong>{kas(room.buyerAmount)}</strong><small>{compact(room.buyerAddress)}</small></div>
              <div><span>{t.seller}</span><strong>{kas(room.sellerAmount)}</strong><small>{compact(room.sellerAddress)}</small></div>
              <div><span>{t.timeout}</span><strong>{new Date(room.timeoutAt * 1000).toLocaleString(lang === "zh" ? "zh-CN" : "en")}</strong></div>
            </div>
            <div className="room-progress" aria-label="Escrow progress">
              {["waiting_seller", "awaiting_utxos", "funding_signing", "funding_broadcasted", "locked", "released"].map((item, index) => <span key={item} className={index <= ["waiting_seller", "awaiting_utxos", "awaiting_funding", "funding_signing", "funding_broadcasted", "locked", "released", "refunded"].indexOf(room.status) ? "active" : ""} />)}
            </div>
            <div className="actions room-actions">
              <button className="ghost" onClick={() => void run("refresh", async () => { await loadRoom(); })}>{t.refresh}</button>
              <button className="ghost" onClick={() => void copyInvite()}>{t.share}</button>
              {canDelete && <button className="danger-button" onClick={() => void leaveRoom(true)} disabled={Boolean(busy)}>{t.deleteRoom}</button>}
              {canLeave && !canDelete && <button className="danger-button" onClick={() => void leaveRoom(false)} disabled={Boolean(busy)}>{role === "buyer" ? t.cancelRoom : t.leave}</button>}
              {room.covenantId && <a className="ghost link-button" target="_blank" rel="noreferrer" href={`https://kascov.io/testnet-10/c/${room.covenantId}?program=${encodeURIComponent(room.programHex ?? "")}`}>{t.kascov}</a>}
              {room.fundingTxId && <a className="ghost link-button" target="_blank" rel="noreferrer" href={`https://explorer-tn10.kaspa.org/txs/${room.fundingTxId}`}>{t.explorer}</a>}
            </div>
            {!role && !room.sellerAddress && <button className="primary full" onClick={() => void joinRoom()} disabled={Boolean(busy)}>{t.join}</button>}
            {!role && room.sellerAddress && <div className="notice">{t.noToken}</div>}
            {role && !walletMatches && <div className="notice wallet-notice">{t.walletMismatch}</div>}
            {!room.fundingTxId && <div className="notice funding-warning">{t.compiledNotLocked}</div>}
            {room.status === "funding_broadcasted" && <div className="notice wallet-notice">{t.broadcastPending}<br />{room.fundingTxId && compact(room.fundingTxId)}</div>}
            {hasFundingSignature && !room.fundingTxId && <div className="notice funding-warning">{t.signedCannotLeave}</div>}
          </div>
        </article>

        <article className="panel"><div className="panel-accent" /><div className="panel-head"><div><h2>{room.status === "locked" || room.status.endsWith("_signing") || terminal ? "Settlement / 结算" : "Funding / 锁仓"}</h2><p>{t.fees}</p></div><span className="step">02–04</span></div>
          <div className="panel-body action-stack">
            {canRegister && <button className="secondary full" onClick={() => void registerUtxo()} disabled={Boolean(busy) || !walletMatches}>{t.register}</button>}
            {room.buyerUtxo && <div className="utxo-line"><span>{t.buyer} UTXO</span><code>{compact(room.buyerUtxo.outpoint.transactionId)} · {kas(room.buyerUtxo.amount)}</code></div>}
            {room.sellerUtxo && <div className="utxo-line"><span>{t.seller} UTXO</span><code>{compact(room.sellerUtxo.outpoint.transactionId)} · {kas(room.sellerUtxo.amount)}</code></div>}
            {["awaiting_funding", "funding_signing"].includes(room.status) && role && <button className="primary full" onClick={() => void signFunding()} disabled={Boolean(busy) || !walletMatches || Boolean(roleSignedFunding)}>{roleSignedFunding ? "✓ SIGNED" : t.signFunding}</button>}
            {room.buyerFundingSigned && room.sellerFundingSigned && !room.fundingTxId && <button className="secondary full" onClick={() => void run("broadcast", async () => { await broadcastFunding(room); })} disabled={Boolean(busy)}>{t.broadcastFunding}</button>}
            {room.status === "funding_broadcasted" && role && <button className="secondary full" onClick={() => void run("confirm", async () => { await confirmFunding(room); })} disabled={Boolean(busy)}>{t.checkConfirmation}</button>}
            {room.status === "locked" && role === "buyer" && <>
              <button className="primary full" onClick={() => void startAction("release")} disabled={Boolean(busy)}>{t.release}</button>
              <button className="ghost full" onClick={() => void startAction("mutual_refund")} disabled={Boolean(busy)}>{t.mutual}</button>
              <button className="ghost full" onClick={() => void startAction("timeout_refund")} disabled={Boolean(busy) || Date.now() / 1000 < room.timeoutAt}>{t.timeoutRefund}</button>
            </>}
            {room.status.endsWith("_signing") && role && !(role === "buyer" ? room.buyerActionSignature : room.sellerActionSignature) && <button className="primary full" onClick={() => void run("action-sign", async () => { await signPendingAction(); })} disabled={Boolean(busy) || !walletMatches}>{t.signAction}</button>}
            {room.status.endsWith("_signing") && role === "buyer" && <button className="ghost full" onClick={() => void cancelAction()} disabled={Boolean(busy)}>{t.cancel}</button>}
            {room.status === "locked" && <div className="notice wallet-notice">{t.locked}<br />Covenant: {compact(room.covenantId)}</div>}
            {terminal && <div className="notice wallet-notice">{t.final}<br />{room.settlementTxId && <a target="_blank" rel="noreferrer" href={`https://explorer-tn10.kaspa.org/txs/${room.settlementTxId}`}>{room.settlementTxId}</a>}</div>}
          </div>
        </article>
      </div>}

      {modal && <div className="dialog-backdrop" role="dialog" aria-modal="true"><div className={`status-dialog ${modal.ok ? "" : "error"}`}><div className="dialog-icon">{modal.ok ? "✓" : "!"}</div><h2>{modal.title}</h2><p>{modal.message}</p><button className="primary" onClick={() => setModal(null)}>{t.close}</button></div></div>}
    </section>
  );
}
