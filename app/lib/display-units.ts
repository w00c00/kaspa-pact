export type DisplayLang = "zh" | "en";

export const SOMPI_PER_KAS = 100_000_000n;
export const TN10_DAA_PER_SECOND = 10;

function locale(lang: DisplayLang) {
  return lang === "zh" ? "zh-CN" : "en-US";
}

function integer(value: string | number | bigint) {
  const text = String(value).trim().replace(/[,_]/g, "");
  if (!/^-?\d+$/.test(text)) return null;
  try { return BigInt(text); } catch { return null; }
}

export function formatSompiAsKas(value: string | number | bigint, lang: DisplayLang, ticker = "TKAS") {
  const amount = integer(value);
  if (amount == null) return null;
  const negative = amount < 0n;
  const absolute = negative ? -amount : amount;
  const whole = absolute / SOMPI_PER_KAS;
  const fraction = (absolute % SOMPI_PER_KAS).toString().padStart(8, "0").replace(/0+$/, "");
  const formattedWhole = whole.toLocaleString(locale(lang));
  return `${negative ? "-" : ""}${formattedWhole}${fraction ? `.${fraction}` : ""} ${ticker}`;
}

export function formatSompiRaw(value: string | number | bigint, lang: DisplayLang) {
  const amount = integer(value);
  return amount == null ? String(value) : `${amount.toLocaleString(locale(lang))} sompi`;
}

export function formatDaaDuration(daa: number, lang: DisplayLang) {
  if (!Number.isFinite(daa) || daa < 0) return "—";
  let seconds = Math.max(0, Math.round(daa / TN10_DAA_PER_SECOND));
  const units = lang === "zh"
    ? [[365 * 86400, "年"], [86400, "天"], [3600, "小时"], [60, "分钟"], [1, "秒"]] as const
    : [[365 * 86400, "yr"], [86400, "day"], [3600, "hr"], [60, "min"], [1, "sec"]] as const;
  const parts: string[] = [];
  for (const [size, label] of units) {
    const count = Math.floor(seconds / size);
    if (!count && parts.length === 0) continue;
    if (count) {
      const suffix = lang === "en" && count !== 1 && ["yr", "day", "hr", "min", "sec"].includes(label) ? "s" : "";
      parts.push(`${count.toLocaleString(locale(lang))} ${label}${suffix}`);
      seconds -= count * size;
    }
    if (parts.length === 2) break;
  }
  return parts.join(lang === "zh" ? " " : " ") || (lang === "zh" ? "不到 1 秒" : "under 1 sec");
}
