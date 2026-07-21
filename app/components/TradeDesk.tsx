"use client";
/* eslint-disable @next/next/no-html-link-for-pages -- Vinext's current next/link client shim creates a duplicate React hook runtime. */

import { useEffect, useState } from "react";
import { EscrowRoom } from "./EscrowRoom";
import { SiteNav } from "./SiteNav";

type Lang = "zh" | "en";

export function TradeDesk() {
  const [lang, setLang] = useState<Lang>("zh");
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (localStorage.getItem("silverforge-lang") === "en") setLang("en");
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);
  function changeLanguage(next: Lang) {
    setLang(next);
    localStorage.setItem("silverforge-lang", next);
  }
  return <main className="shell">
    <header className="topbar">
      <a className="brand" href="/"><span className="brand-mark"><span>K</span></span>Kaspa Pact</a>
      <SiteNav lang={lang} current="trade" />
      <div className="network-row"><span className="network-pill live"><span className="network-dot" />TN10 LIVE</span><span className="network-pill">MAINNET · LOCKED</span></div>
      <div className="language-switch" aria-label="Language"><button className={lang === "zh" ? "active" : ""} onClick={() => changeLanguage("zh")}>中</button><button className={lang === "en" ? "active" : ""} onClick={() => changeLanguage("en")}>EN</button></div>
    </header>
    <section className="hero product-hero">
      <div className="hero-grid" aria-hidden="true" />
      <div className="eyebrow"><span className="eyebrow-line" />MULTI-ROOM ESCROW · TN10</div>
      <h1>{lang === "zh" ? "双方签名，" : "Two signatures."}<br /><span>{lang === "zh" ? "金额才真正锁定。" : "One verifiable lock."}</span></h1>
      <p className="hero-copy">{lang === "zh" ? "创建多个独立买卖房间；双方选择 UTXO 并签署同一笔交易，节点确认后才显示为已锁仓。签名前可安全退出，空房间可删除。" : "Create multiple independent trade rooms. Funds are locked only after both parties sign the same transaction and a node confirms its covenant UTXO. Leave safely before signing or delete an unused room."}</p>
    </section>
    <EscrowRoom lang={lang} />
    <footer className="footer">{lang === "zh" ? "TN10 实验功能 · 主网入口保持关闭" : "Experimental TN10 feature · mainnet remains disabled"}</footer>
  </main>;
}
