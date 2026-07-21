import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Kaspa Pact · TN10 Covenant Tools",
  description:
    "Kaspa TN10 买卖托管与继承保险库。Trade escrow and inheritance vaults on Kaspa testnet-10.",
  icons: {
    icon: "/favicon.svg",
    shortcut: "/favicon.svg",
  },
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
