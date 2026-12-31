import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "@fontsource/plus-jakarta-sans/400.css";
import "@fontsource/plus-jakarta-sans/500.css";
import "@fontsource/plus-jakarta-sans/600.css";
import "@fontsource/plus-jakarta-sans/700.css";
import "@fontsource/plus-jakarta-sans/800.css";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/500.css";
import "@fontsource/jetbrains-mono/600.css";
import "@fontsource/caveat/600.css";
import "@fontsource/caveat/700.css";
import "@fontsource/archivo-black/latin-400.css";
import "./globals.css";
import "../styles/tokens.css";

export const metadata: Metadata = {
  title: "Mirex by VFinite — Deal & Refund Reconciliation OS",
  description:
    "Mirex by VFinite: multi-mediator deal tracking, proof verification, sheet-to-portal payout reconciliation and unit-billed SaaS.",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#FFFBF0",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-[var(--canvas)] font-sans text-[var(--ink)] antialiased">{children}</body>
    </html>
  );
}
