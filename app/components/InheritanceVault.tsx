"use client";
/* eslint-disable @next/next/no-html-link-for-pages -- Vinext's current next/link client shim creates a duplicate React hook runtime. */

import { useEffect, useMemo, useState } from "react";
import {
  applyInheritanceWitness,
  beneficiaryScriptFromAddress,
  broadcastTransaction,
  buildInheritanceFundingTransaction,
  buildInheritanceSpendTransaction,
  confirmInheritanceFundingUtxo,
  extractInputSignature,
  preflightTransaction,
  selectInheritanceFundingUtxo,
  type InheritanceTransactionVault,
} from "../lib/kaspa-client";
import { formatDaaDuration, formatSompiAsKas, formatSompiRaw } from "../lib/display-units";
import { INHERITANCE_SPEND_FEE, MAX_INHERITANCE_BENEFICIARIES, heartbeatSecondsToDaa } from "../lib/inheritance";
import { SiteNav } from "./SiteNav";

type Lang = "zh" | "en";
type Kasware = {
  getAccounts(): Promise<string[]>;
  requestAccounts(): Promise<string[]>;
  getPublicKey(): Promise<string>;
  switchNetwork(network: "testnet"): Promise<unknown>;
  disconnect(origin: string): Promise<unknown>;
  getUtxoEntries(): Promise<unknown[]>;
  signPskt(request: { txJsonString: string; options: { signInputs: Array<{ index: number; sighashType: number }> } }): Promise<string>;
};
type Vault = InheritanceTransactionVault & {
  id: string;
  status: string;
  owner: boolean;
  ownerPublicKey: string;
  heartbeatPeriod: number;
  source: string;
  fundingTxId: string | null;
  covenantId: string | null;
  contractAddress: string | null;
  currentTxId: string | null;
  currentOutputIndex: number | null;
  currentAmount: number | null;
  lastHeartbeatAt: number | null;
  nextHeartbeatAt: number | null;
  outcomeTxId: string | null;
  createdAt: string;
  updatedAt: string;
};
type VaultSummary = Pick<Vault, "id" | "status" | "beneficiaryAddress" | "beneficiaries" | "heartbeatPeriod" | "requestedAmount" | "currentAmount" | "nextHeartbeatAt" | "outcomeTxId" | "createdAt" | "updatedAt">;
type BeneficiaryInput = { address: string; share: string };

const periods = [
  { seconds: 60, zh: "1 分钟（测试）", en: "1 minute (test)" },
  { seconds: 300, zh: "5 分钟（测试）", en: "5 minutes (test)" },
  { seconds: 3600, zh: "1 小时", en: "1 hour" },
  { seconds: 86400, zh: "1 天", en: "1 day" },
  { seconds: 604800, zh: "7 天", en: "7 days" },
  { seconds: 2592000, zh: "30 天", en: "30 days" },
  { seconds: 31536000, zh: "1 年", en: "1 year" },
];

const copy = {
  zh: {
    title: "心跳继承保险库", subtitle: "所有者定期签名续期；超过约定周期后，任何执行者都可触发领取，但契约强制按创建时固定的比例向一至五位继承人分配余额。",
    connect: "连接 KasWare", connected: "已连接", disconnect: "断开钱包", switch: "切换 TN10", create: "创建继承保险库", my: "我的保险库", none: "当前钱包还没有保险库",
    amount: "锁定金额 TKAS", beneficiary: "继承人 TN10 钱包与份额", addBeneficiary: "添加继承人", removeBeneficiary: "移除", sharePercent: "份额 %", totalShare: "份额合计", people: "位继承人", period: "多久签名一次", createButton: "编译并创建保险库", back: "返回列表",
    fund: "选择 UTXO、签名并广播锁仓", confirm: "检查锁仓确认", heartbeat: "签名续期并重置倒计时", withdraw: "所有者撤回余额", claim: "触发继承并按份额分配",
    delete: "删除未锁仓保险库", share: "复制受益人链接", copied: "链接已复制", verify: "Kascov 验证", explorer: "查看链上交易",
    owner: "所有者", beneficiaryLabel: "固定继承分配", balance: "链上余额", deadline: "预计继承时间", status: "状态", fee: "每次续期、撤回或继承从保险库扣除 2,000,000 sompi（0.02 TKAS）矿工费。",
    estimate: "预计时间按 TN10 当前约 10 DAA/秒换算；链上实际以 UTXO 年龄达到相对 DAA 锁为准，日期可能略有偏差。",
    remaining: "约剩余", reached: "链上相对时间锁预计已到达",
    keeper: "重要：区块链不会自己发起交易。超时后资金仍由契约锁住，直到继承人、亲友或 keeper 点击“触发继承”；执行者无法更改继承钱包、份额或输出顺序。",
    compiled: "契约已编译，但链上余额仍为 0 TKAS；只有签名广播且节点确认后才生效。", pending: "锁仓已广播，正在等待节点确认。",
    token: "此浏览器没有所有者令牌，只能查看或在到期后触发继承。", mismatch: "当前钱包不是保险库所有者钱包。", install: "未检测到 KasWare 浏览器扩展。",
    success: "操作成功", failed: "操作失败", close: "知道了", deleteConfirm: "确定删除这个尚未锁仓的保险库吗？此操作无法恢复。",
  },
  en: {
    title: "Heartbeat inheritance vault", subtitle: "The owner signs periodic refreshes. After the chosen period, anyone may trigger a claim, but the covenant distributes the balance among one to five heirs at immutable creation-time shares.",
    connect: "Connect KasWare", connected: "Connected", disconnect: "Disconnect wallet", switch: "Switch to TN10", create: "Create inheritance vault", my: "My vaults", none: "This wallet has no vaults yet",
    amount: "Amount to lock in TKAS", beneficiary: "Heir TN10 wallets and shares", addBeneficiary: "Add heir", removeBeneficiary: "Remove", sharePercent: "Share %", totalShare: "Total shares", people: "heirs", period: "Required signing interval", createButton: "Compile and create vault", back: "Back to vaults",
    fund: "Select UTXO, sign, and broadcast funding", confirm: "Check funding confirmation", heartbeat: "Sign heartbeat and reset timer", withdraw: "Owner withdraws balance", claim: "Trigger inheritance distribution",
    delete: "Delete unfunded vault", share: "Copy beneficiary link", copied: "Link copied", verify: "Verify on Kascov", explorer: "View transaction",
    owner: "Owner", beneficiaryLabel: "Fixed heir allocation", balance: "On-chain balance", deadline: "Estimated inheritance time", status: "Status", fee: "Each refresh, withdrawal, or inheritance deducts a 2,000,000 sompi (0.02 TKAS) miner fee from the vault.",
    estimate: "Dates assume the current TN10 rate of about 10 DAA/sec. Consensus uses the UTXO's relative DAA age, so the wall-clock estimate may drift slightly.",
    remaining: "about", reached: "Relative on-chain timelock is estimated to be reached",
    keeper: "Important: a blockchain cannot initiate its own transaction. After expiry, funds remain locked until an heir, trusted person, or keeper triggers inheritance. The executor cannot change heir wallets, shares, or output order.",
    compiled: "The covenant is compiled, but its on-chain balance is still 0 TKAS. It becomes active only after wallet signing, broadcast, and node confirmation.", pending: "Funding was broadcast and is waiting for node confirmation.",
    token: "This browser has no owner token. It can only view or trigger inheritance after expiry.", mismatch: "The active wallet is not this vault's owner wallet.", install: "KasWare browser extension was not detected.",
    success: "Success", failed: "Operation failed", close: "Close", deleteConfirm: "Delete this unfunded vault permanently? This cannot be undone.",
  },
} as const;

function compact(value: string | null | undefined) { return value ? `${value.slice(0, 12)}…${value.slice(-8)}` : "—"; }
function kas(value: number | null | undefined, lang: Lang) { return formatSompiAsKas(value ?? 0, lang) ?? "—"; }
function statusLabel(status: string, lang: Lang) {
  const labels: Record<string, readonly [string, string]> = {
    awaiting_funding: ["等待锁仓", "Awaiting funding"], funding_broadcasted: ["已广播 · 待确认", "Broadcast · awaiting confirmation"],
    active: ["链上生效", "Active on chain"], claimed: ["已继承", "Claimed"], withdrawn: ["已撤回", "Withdrawn"],
  };
  return labels[status]?.[lang === "zh" ? 0 : 1] ?? status;
}

function equalBeneficiaries(values: BeneficiaryInput[], count: number) {
  const each = Math.floor(10_000 / count);
  return Array.from({ length: count }, (_, index) => ({
    address: values[index]?.address ?? "",
    share: ((index === count - 1 ? 10_000 - each * (count - 1) : each) / 100).toFixed(2).replace(/\.00$/, ""),
  }));
}

async function vaultApi(body: Record<string, unknown>, token?: string) {
  const response = await fetch("/api/inheritance", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, token }) });
  const data = await response.json() as { vault?: Vault; token?: string; deleted?: boolean; error?: unknown };
  if (!response.ok) throw new Error(String(data.error ?? response.status));
  return data;
}

export function InheritanceVault() {
  const [lang, setLang] = useState<Lang>("zh");
  const t = copy[lang];
  const [walletAddress, setWalletAddress] = useState("");
  const [publicKey, setPublicKey] = useState("");
  const [vault, setVault] = useState<Vault | null>(null);
  const [vaults, setVaults] = useState<VaultSummary[]>([]);
  const [token, setToken] = useState("");
  const [beneficiaries, setBeneficiaries] = useState<BeneficiaryInput[]>([{ address: "", share: "100" }]);
  const [amountKas, setAmountKas] = useState("1");
  const [heartbeatPeriod, setHeartbeatPeriod] = useState("86400");
  const [nowMs, setNowMs] = useState(0);
  const [busy, setBusy] = useState("");
  const [modal, setModal] = useState<{ ok: boolean; message: string } | null>(null);
  const ownerMatches = Boolean(vault?.owner && walletAddress === vault.ownerAddress);
  const vaultUrl = useMemo(() => vault && typeof window !== "undefined" ? `${location.origin}/inheritance?vault=${vault.id}` : "", [vault]);
  const expired = Boolean(vault?.nextHeartbeatAt && nowMs / 1000 >= vault.nextHeartbeatAt);
  const selectedDaa = heartbeatSecondsToDaa(Number(heartbeatPeriod));
  const beneficiaryTotal = beneficiaries.reduce((total, item) => total + (Number(item.share) || 0), 0);

  useEffect(() => {
    const languageTimer = window.setTimeout(() => {
      if (localStorage.getItem("silverforge-lang") === "en") setLang("en");
    }, 0);
    const id = new URLSearchParams(location.search).get("vault")?.toUpperCase();
    if (id) void openVault(id);
    return () => window.clearTimeout(languageTimer);
  }, []);

  useEffect(() => {
    const initial = window.setTimeout(() => setNowMs(Date.now()), 0);
    const timer = window.setInterval(() => setNowMs(Date.now()), 10_000);
    return () => { window.clearTimeout(initial); window.clearInterval(timer); };
  }, []);

  function changeLanguage(next: Lang) { setLang(next); localStorage.setItem("silverforge-lang", next); }
  function notify(ok: boolean, message: string) { setModal({ ok, message }); }
  async function run(label: string, task: () => Promise<void>) {
    setBusy(label);
    try { await task(); } catch (error) { notify(false, error instanceof Error ? error.message : String(error)); }
    finally { setBusy(""); }
  }
  async function connectWallet(force = false) {
    const wallet = (window as unknown as { kasware?: Kasware }).kasware;
    if (!wallet) throw new Error(t.install);
    let accounts = await wallet.getAccounts().catch(() => []);
    if (!accounts.length) accounts = await wallet.requestAccounts();
    let address = String(accounts[0] ?? "");
    if (force || !address.startsWith("kaspatest:")) {
      await wallet.switchNetwork("testnet");
      accounts = await wallet.getAccounts().catch(() => []);
      if (!accounts.length) accounts = await wallet.requestAccounts();
      address = String(accounts[0] ?? "");
    }
    if (!address.startsWith("kaspatest:")) throw new Error("KasWare 仍未切换到 TN10/testnet");
    const key = String(await wallet.getPublicKey());
    setWalletAddress(address); setPublicKey(key);
    await loadVaults(address);
    return { wallet, address, key };
  }
  async function disconnectWallet() {
    try { await (window as unknown as { kasware?: Kasware }).kasware?.disconnect(location.origin); } catch { /* wallet may already be disconnected */ }
    setWalletAddress(""); setPublicKey(""); setVaults([]);
  }
  function ownerWallet() {
    const wallet = (window as unknown as { kasware?: Kasware }).kasware;
    if (!wallet) throw new Error(t.install);
    if (!vault?.owner || !token) throw new Error(t.token);
    if (!ownerMatches) throw new Error(t.mismatch);
    return wallet;
  }
  async function loadVaults(address = walletAddress) {
    if (!address) return setVaults([]);
    const response = await fetch(`/api/inheritance?address=${encodeURIComponent(address)}`);
    const data = await response.json() as { vaults?: VaultSummary[]; error?: unknown };
    if (!response.ok) throw new Error(String(data.error ?? response.status));
    setVaults(data.vaults ?? []);
  }
  async function openVault(id: string) {
    const saved = localStorage.getItem(`silverforge-vault-${id}-token`) ?? "";
    const response = await fetch(`/api/inheritance?id=${encodeURIComponent(id)}`, { headers: saved ? { "x-vault-token": saved } : {} });
    const data = await response.json() as { vault?: Vault; error?: unknown };
    if (!response.ok || !data.vault) throw new Error(String(data.error ?? response.status));
    setToken(saved); setVault(data.vault);
    history.replaceState(null, "", `/inheritance?vault=${id}`);
  }
  function closeVault() { setVault(null); setToken(""); history.replaceState(null, "", "/inheritance"); void loadVaults(); }
  async function createVault() {
    await run("create", async () => {
      const connected = walletAddress && publicKey ? { address: walletAddress, key: publicKey } : await connectWallet();
      const requestedAmount = Math.round(Number(amountKas) * 100_000_000);
      if (!Number.isSafeInteger(requestedAmount)) throw new Error("锁定金额无效");
      const compiledBeneficiaries = await Promise.all(beneficiaries.map(async (item) => ({
        address: item.address.trim(),
        script: await beneficiaryScriptFromAddress(item.address.trim()),
        shareBps: Math.round(Number(item.share) * 100),
      })));
      const data = await vaultApi({ action: "create", ownerAddress: connected.address, ownerPublicKey: connected.key, beneficiaries: compiledBeneficiaries, heartbeatPeriod: Number(heartbeatPeriod), requestedAmount });
      const next = data.vault!; const nextToken = String(data.token);
      localStorage.setItem(`silverforge-vault-${next.id}-token`, nextToken);
      setToken(nextToken); setVault(next); history.replaceState(null, "", `/inheritance?vault=${next.id}`);
      await loadVaults(connected.address); notify(true, `${t.create} #${next.id}`);
    });
  }
  async function fundVault() {
    if (!vault) return;
    await run("fund", async () => {
      const wallet = ownerWallet();
      const utxo = selectInheritanceFundingUtxo(await wallet.getUtxoEntries(), walletAddress, vault.requestedAmount);
      const built = await buildInheritanceFundingTransaction(vault, utxo);
      const signed = String(await wallet.signPskt({ txJsonString: built.json, options: { signInputs: [{ index: 0, sighashType: 1 }] } }));
      await preflightTransaction(signed);
      const fundingTxId = await broadcastTransaction(signed);
      const data = await vaultApi({ action: "mark_broadcasted", id: vault.id, fundingTxId, covenantId: built.covenantId, contractAddress: built.contractAddress }, token);
      setVault(data.vault!);
      notify(true, `${t.pending}\n${fundingTxId}`);
    });
  }
  async function confirmFunding() {
    if (!vault) return;
    await run("confirm", async () => {
      const confirmation = await confirmInheritanceFundingUtxo(vault);
      if (!confirmation.confirmed) return notify(true, t.pending);
      const data = await vaultApi({ action: "confirm_active", id: vault.id, txId: vault.fundingTxId, covenantId: vault.covenantId, amount: confirmation.amount }, token);
      setVault(data.vault!); await loadVaults(walletAddress); notify(true, `${statusLabel("active", lang)} · ${kas(confirmation.amount, lang)}`);
    });
  }
  async function ownerSpend(kind: "refresh" | "withdraw") {
    if (!vault) return;
    await run(kind, async () => {
      const wallet = ownerWallet();
      const previousTxId = vault.currentTxId!;
      const built = await buildInheritanceSpendTransaction(vault, kind);
      const signed = String(await wallet.signPskt({ txJsonString: built.json, options: { signInputs: [{ index: 0, sighashType: 1 }] } }));
      const signature = extractInputSignature(signed, 0);
      const finalJson = await applyInheritanceWitness(signed, kind, vault.programHex, signature);
      await preflightTransaction(finalJson);
      const txId = await broadcastTransaction(finalJson);
      const data = await vaultApi({ action: kind === "refresh" ? "heartbeat" : "withdraw", id: vault.id, previousTxId, txId, amount: built.nextAmount }, token);
      setVault(data.vault!); await loadVaults(walletAddress); notify(true, `${kind === "refresh" ? t.heartbeat : t.withdraw}\n${txId}`);
    });
  }
  async function claim() {
    if (!vault) return;
    await run("claim", async () => {
      const previousTxId = vault.currentTxId!;
      const built = await buildInheritanceSpendTransaction(vault, "inherit");
      const finalJson = await applyInheritanceWitness(built.json, "inherit", vault.programHex);
      await preflightTransaction(finalJson);
      const txId = await broadcastTransaction(finalJson);
      const data = await vaultApi({ action: "claim", id: vault.id, previousTxId, txId });
      setVault(data.vault!); notify(true, `${t.claim}\n${txId}`);
    });
  }
  async function deleteVault() {
    if (!vault || !window.confirm(t.deleteConfirm)) return;
    await run("delete", async () => {
      await vaultApi({ action: "delete", id: vault.id }, token);
      localStorage.removeItem(`silverforge-vault-${vault.id}-token`); closeVault(); notify(true, t.delete);
    });
  }

  return <main className="shell">
    <header className="topbar">
      <a className="brand" href="/"><span className="brand-mark"><span>K</span></span>Kaspa Pact</a>
      <SiteNav lang={lang} current="inheritance" />
      <div className="network-row"><span className="network-pill live"><span className="network-dot" />TN10 LIVE</span><span className="network-pill">MAINNET · LOCKED</span></div>
      <div className="language-switch"><button className={lang === "zh" ? "active" : ""} onClick={() => changeLanguage("zh")}>中</button><button className={lang === "en" ? "active" : ""} onClick={() => changeLanguage("en")}>EN</button></div>
    </header>
    <section className="hero product-hero">
      <div className="hero-grid" aria-hidden="true" /><div className="eyebrow"><span className="eyebrow-line" />DEAD-MAN SWITCH · TN10</div>
      <h1>{lang === "zh" ? "定期守护资产，" : "Protect what matters."}<br /><span>{lang === "zh" ? "到期依约传承。" : "Pass it on by covenant."}</span></h1><p className="hero-copy">{t.subtitle}</p>
    </section>
    <section className="escrow-section">
      <div className="escrow-heading"><div><span className="step">LIVE / TN10</span><h2>{t.title}</h2><p>{t.fee}</p></div><div className="actions">{vault && <button className="ghost" onClick={closeVault}>{t.back}</button>}{!walletAddress ? <button className="wallet-btn" onClick={() => void run("wallet", async () => { await connectWallet(); })}>{t.connect}</button> : <><span className="network-pill live">{t.connected} · {compact(walletAddress)}</span><button className="ghost" onClick={() => void disconnectWallet()}>{t.disconnect}</button></>}</div></div>
      <div className="notice funding-warning inheritance-warning">{t.keeper}</div>

      {!vault && <><div className="room-directory inheritance-directory"><article className="panel"><div className="panel-accent" /><div className="panel-head"><div><h2>{t.my}</h2><p>{walletAddress ? compact(walletAddress) : t.connect}</p></div><span className="step">{vaults.length}</span></div><div className="panel-body room-list">{!walletAddress ? <div className="notice">{t.connect}</div> : vaults.length === 0 ? <div className="notice">{t.none}</div> : vaults.map((item) => <button className="room-list-item" key={item.id} onClick={() => void run("open", async () => openVault(item.id))}><span><strong>#{item.id}</strong><small>{item.beneficiaries?.length ?? 1} {t.people} · {compact(item.beneficiaryAddress)}</small></span><span><strong>{kas(item.currentAmount ?? item.requestedAmount, lang)}</strong><small>{statusLabel(item.status, lang)}</small></span></button>)}</div></article></div>
      <article className="panel"><div className="panel-accent" /><div className="panel-head"><div><h2>{t.create}</h2><p>{t.compiled}</p></div><span className="step">01</span></div><div className="panel-body escrow-form">
        <label><span className="label">{t.amount}</span><input className="field" inputMode="decimal" value={amountKas} onChange={(e) => setAmountKas(e.target.value)} /></label>
        <label><span className="label">{t.period}</span><select className="field" value={heartbeatPeriod} onChange={(e) => setHeartbeatPeriod(e.target.value)}>{periods.map((item) => <option key={item.seconds} value={item.seconds}>{item[lang]} · {heartbeatSecondsToDaa(item.seconds).toLocaleString(lang === "zh" ? "zh-CN" : "en-US")} DAA</option>)}</select><small className="field-hint">{selectedDaa.toLocaleString(lang === "zh" ? "zh-CN" : "en-US")} DAA ≈ {formatDaaDuration(selectedDaa, lang)}{nowMs > 0 ? ` · ${new Date(nowMs + Number(heartbeatPeriod) * 1000).toLocaleString(lang === "zh" ? "zh-CN" : "en-US")}` : ""}</small></label>
        <div className="wide beneficiary-editor"><div className="beneficiary-editor-head"><span className="label">{t.beneficiary}</span><button className="ghost" disabled={beneficiaries.length >= MAX_INHERITANCE_BENEFICIARIES} onClick={() => setBeneficiaries((values) => equalBeneficiaries(values, values.length + 1))}>+ {t.addBeneficiary}</button></div>{beneficiaries.map((item, index) => <div className="beneficiary-row" key={index}><span className="beneficiary-number">{index + 1}</span><input aria-label={`${t.beneficiary} ${index + 1}`} className="field" value={item.address} onChange={(event) => setBeneficiaries((values) => values.map((value, itemIndex) => itemIndex === index ? { ...value, address: event.target.value.trim() } : value))} placeholder="kaspatest:…" /><label><span>{t.sharePercent}</span><input aria-label={`${t.sharePercent} ${index + 1}`} className="field" inputMode="decimal" value={item.share} onChange={(event) => setBeneficiaries((values) => values.map((value, itemIndex) => itemIndex === index ? { ...value, share: event.target.value } : value))} /></label>{beneficiaries.length > 1 && <button className="danger-button" aria-label={`${t.removeBeneficiary} ${index + 1}`} onClick={() => setBeneficiaries((values) => equalBeneficiaries(values.filter((_, itemIndex) => itemIndex !== index), values.length - 1))}>{t.removeBeneficiary}</button>}</div>)}<small className={`share-total ${Math.abs(beneficiaryTotal - 100) < 0.001 ? "valid" : "invalid"}`}>{t.totalShare}: {beneficiaryTotal.toFixed(2)}%</small></div>
        <button className="primary wide" disabled={Boolean(busy) || Math.abs(beneficiaryTotal - 100) >= 0.001} onClick={() => void createVault()}>{busy === "create" ? "…" : t.createButton}</button>
      </div></article></>}

      {vault && <div className="escrow-grid"><article className="panel room-summary"><div className="panel-accent" /><div className="panel-head"><div><h2>Vault #{vault.id}</h2><p>{statusLabel(vault.status, lang)}</p></div><span className="step">{vault.status.toUpperCase()}</span></div><div className="panel-body">
        <div className="room-metrics"><div><span>{t.owner}</span><strong>{compact(vault.ownerAddress)}</strong></div><div><span>{t.beneficiaryLabel}</span><strong>{vault.beneficiaries?.length ?? 1} {t.people}</strong><small>{compact(vault.beneficiaryAddress)}</small></div><div><span>{t.balance}</span><strong>{kas(vault.currentAmount, lang)}</strong><small>{formatSompiRaw(vault.currentAmount ?? 0, lang)}</small></div><div><span>{t.deadline}</span><strong>{vault.nextHeartbeatAt ? new Date(vault.nextHeartbeatAt * 1000).toLocaleString(lang === "zh" ? "zh-CN" : "en-US") : "—"}</strong><small>{heartbeatSecondsToDaa(vault.heartbeatPeriod).toLocaleString(lang === "zh" ? "zh-CN" : "en-US")} DAA · {expired ? t.reached : `${t.remaining} ${formatDaaDuration(Math.max(0, ((vault.nextHeartbeatAt ?? 0) - nowMs / 1000) * 10), lang)}`}</small></div></div>
        <div className="beneficiary-allocation">{(vault.beneficiaries?.length ? vault.beneficiaries : [{ address: vault.beneficiaryAddress, shareBps: 10_000 }]).map((item, index) => <div key={`${item.address}-${index}`}><span>{index + 1} · {(item.shareBps / 100).toFixed(2).replace(/\.00$/, "")}%</span><code>{item.address}</code></div>)}</div>
        <div className="unit-help inheritance-estimate">{t.estimate}</div>
        <div className="actions room-actions"><button className="ghost" onClick={() => void run("reload", async () => openVault(vault.id))}>↻ {t.status}</button><button className="ghost" onClick={() => void navigator.clipboard.writeText(vaultUrl).then(() => notify(true, t.copied))}>{t.share}</button>{vault.covenantId && <a className="ghost link-button" target="_blank" rel="noreferrer" href={`https://kascov.io/testnet-10/c/${vault.covenantId}?program=${encodeURIComponent(vault.programHex)}`}>{t.verify}</a>}{(vault.currentTxId || vault.outcomeTxId) && <a className="ghost link-button" target="_blank" rel="noreferrer" href={`https://explorer-tn10.kaspa.org/txs/${vault.outcomeTxId ?? vault.currentTxId}`}>{t.explorer}</a>}</div>
        {!vault.owner && <div className="notice">{t.token}</div>}{vault.owner && !ownerMatches && <div className="notice wallet-notice">{t.mismatch}</div>}{vault.status === "awaiting_funding" && <div className="notice funding-warning">{t.compiled}</div>}{vault.status === "funding_broadcasted" && <div className="notice wallet-notice">{t.pending}</div>}
      </div></article><article className="panel"><div className="panel-accent" /><div className="panel-head"><div><h2>Actions / 操作</h2><p>{t.fee}</p></div><span className="step">02—04</span></div><div className="panel-body action-stack">
        {vault.status === "awaiting_funding" && vault.owner && <><button className="primary full" disabled={Boolean(busy) || !ownerMatches} onClick={() => void fundVault()}>{t.fund}</button><button className="danger-button full" disabled={Boolean(busy)} onClick={() => void deleteVault()}>{t.delete}</button></>}
        {vault.status === "funding_broadcasted" && vault.owner && <button className="secondary full" disabled={Boolean(busy)} onClick={() => void confirmFunding()}>{t.confirm}</button>}
        {vault.status === "active" && vault.owner && <><button className="primary full" disabled={Boolean(busy) || !ownerMatches} onClick={() => void ownerSpend("refresh")}>{t.heartbeat}</button><button className="ghost full" disabled={Boolean(busy) || !ownerMatches} onClick={() => void ownerSpend("withdraw")}>{t.withdraw}</button></>}
        {vault.status === "active" && <button className={expired ? "secondary full" : "ghost full"} disabled={Boolean(busy) || !expired} onClick={() => void claim()}>{expired ? t.claim : `${t.claim} · ${vault.nextHeartbeatAt ? new Date(vault.nextHeartbeatAt * 1000).toLocaleString(lang === "zh" ? "zh-CN" : "en") : ""}`}</button>}
        {vault.status === "active" && vault.currentAmount != null && <div className="notice">{lang === "zh" ? `下次操作后余额：${kas(vault.currentAmount - INHERITANCE_SPEND_FEE, lang)}（${formatSompiRaw(vault.currentAmount - INHERITANCE_SPEND_FEE, lang)}）` : `Balance after next action: ${kas(vault.currentAmount - INHERITANCE_SPEND_FEE, lang)} (${formatSompiRaw(vault.currentAmount - INHERITANCE_SPEND_FEE, lang)})`}</div>}
        {["claimed", "withdrawn"].includes(vault.status) && <div className="notice wallet-notice">{statusLabel(vault.status, lang)}<br />{vault.outcomeTxId}</div>}
      </div></article></div>}
    </section>
    <footer className="footer">{lang === "zh" ? "TN10 实验功能 · 请勿在主网承诺前跳过独立审计" : "Experimental TN10 feature · obtain an independent audit before any mainnet commitment"}</footer>
    {modal && <div className="dialog-backdrop" role="dialog" aria-modal="true"><div className={`status-dialog ${modal.ok ? "" : "error"}`}><div className="dialog-icon">{modal.ok ? "✓" : "!"}</div><h2>{modal.ok ? t.success : t.failed}</h2><p>{modal.message}</p><button className="primary" onClick={() => setModal(null)}>{t.close}</button></div></div>}
  </main>;
}
