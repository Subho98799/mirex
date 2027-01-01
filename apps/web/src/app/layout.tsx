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

const SITE_URL = "https://mirex.vfinite.com";
const SITE_NAME = "Mirex by VFinite";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: "Mirex by VFinite — Deal Management & Payout Reconciliation Software",
    template: "%s | Mirex by VFinite",
  },
  description:
    "Mirex by VFinite is a multi-mediator deal management and payout reconciliation platform. Track review deals, verify screenshots and proofs, sync payout sheets, and bill only per verified completed deal — with zero escrow custody.",
  keywords: [
    "Mirex",
    "Mirex by VFinite",
    "Mirex deal site",
    "Mirex review deal site",
    "Mirex deal management",
    "Mirex review deal management",
    "review deal site",
    "review deal management",
    "review deal management software",
    "deal management software",
    "deal tracking software",
    "deal management platform India",
    "mediator deal tracking",
    "payout reconciliation software",
    "sheet to portal payout sync",
    "proof verification software",
    "screenshot proof verification",
    "order proof verification",
    "cashback deal tracking",
    "cashback reconciliation",
    "flipkart review deal tracking",
    "amazon review deal tracking",
    "seller deal management",
    "mediator dashboard",
    "deal ledger",
    "VFinite",
    "VFinite Mirex",
  ],
  applicationName: SITE_NAME,
  category: "BusinessApplication",
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-image-preview": "large",
      "max-snippet": -1,
      "max-video-preview": -1,
    },
  },
  alternates: {
    canonical: "/",
  },
  openGraph: {
    type: "website",
    locale: "en_IN",
    url: SITE_URL,
    siteName: SITE_NAME,
    title: "Mirex by VFinite — Deal Management & Payout Reconciliation Software",
    description:
      "Review deal site and deal management platform for mediators. Proof verification, payout sheet sync, tenant isolation, and per-deal SaaS billing with zero escrow custody.",
    images: [
      {
        url: "/mirex-full-cream.png",
        width: 600,
        height: 515,
        alt: "Mirex by VFinite — deal management and payout reconciliation platform",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Mirex by VFinite — Deal Management & Payout Reconciliation Software",
    description:
      "Review deal site and deal management platform for mediators. Proof verification, payout sheet sync, tenant isolation, and per-deal SaaS billing.",
    images: ["/mirex-full-cream.png"],
  },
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
