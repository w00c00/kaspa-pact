type Lang = "zh" | "en";

export function SiteNav({ lang, current }: { lang: Lang; current: "studio" | "trade" | "inheritance" }) {
  const items = [
    { id: "trade" as const, href: "/", zh: "买卖托管", en: "Trade" },
    { id: "inheritance" as const, href: "/inheritance", zh: "继承保险库", en: "Inheritance" },
  ];
  return <nav className="product-nav" aria-label={lang === "zh" ? "产品功能" : "Products"}>
    {items.map((item) => <a key={item.id} className={current === item.id ? "active" : ""} href={item.href}>{item[lang]}</a>)}
  </nav>;
}
