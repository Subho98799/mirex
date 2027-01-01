"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import Link from "next/link";
import {
  ArrowRight,
  ArrowUpRight,
  BadgeCheck,
  Check,
  FileSpreadsheet,
  Fingerprint,
  ImagePlus,
  Lock,
  Mail,
  MessageCircle,
  Minus,
  Plus,
  ReceiptText,
  ShieldCheck,
  Sparkles,
  Store,
  Wallet,
} from "lucide-react";
import type { Principal } from "@contracts/types";
import { authApi } from "@/lib/api";
import { useAsync } from "@/lib/hooks";

function dashboardHref(principal: Principal | null): string {
  if (!principal) return "/login";
  if (principal.role === "mediator_user") return "/mediator";
  if (principal.role === "platform_admin") return "/admin";
  return "/deals";
}

const NAV_ANCHORS = [
  { href: "#how-it-works", label: "How it works" },
  { href: "#for-mediators", label: "For mediators" },
  { href: "#pricing", label: "Pricing" },
  { href: "#faq", label: "FAQ" },
];

const FAQS = [
  {
    q: "What is Mirex by VFinite?",
    a: "Mirex by VFinite is a review deal site and deal management platform for mediators. It tracks every deal from order form to verified proof to cleared payout, with a full audit ledger. Mirex never holds buyer refunds or cashback money.",
  },
  {
    q: "How does review deal management work in Mirex?",
    a: "Each deal moves through clear stages: order form, review and rating proof, Day-35 proof, seller feedback, and refund payout. Buyers upload compressed screenshots, mediators approve or reject each proof once, and every action is logged.",
  },
  {
    q: "Is Mirex a review deal site for buyers?",
    a: "Buyers join a mediator's deal program through an invite link or code, then sign in with Google or Email OTP. They see only their own deals, proof status, and payout status for that mediator.",
  },
  {
    q: "How does payout reconciliation work?",
    a: "Mediators import their payout sheet (CSV or XLSX) and run a dry-run diff first. Mirex flags duplicates, amount mismatches, unknown order IDs, already-paid orders, bad dates, and formula injection. Only after review does the mediator apply the changes.",
  },
  {
    q: "How much does Mirex cost?",
    a: "Mirex costs ₹0 fixed monthly and ₹3–₹5 per verified completed deal, configurable per mediator. You pay only when a deal is verified and marked paid. Start with a free pilot.",
  },
  {
    q: "Is each mediator's data isolated?",
    a: "Yes. Every campaign, order, proof, payout, and invoice carries a mediator_id and is enforced server-side. Buyers never see another mediator's sellers, formulas, or notes. Cross-mediator duplicates appear only as anonymized alerts.",
  },
];

const JSON_LD = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": "https://mirex.vfinite.com/#organization",
      "name": "VFinite",
      "url": "https://vfinite.com",
      "email": "hello@vfinite.com",
    },
    {
      "@type": "WebSite",
      "@id": "https://mirex.vfinite.com/#website",
      "name": "Mirex by VFinite",
      "alternateName": ["Mirex", "Mirex review deal site", "Mirex deal management"],
      "url": "https://mirex.vfinite.com/",
      "inLanguage": "en-IN",
      "publisher": { "@id": "https://mirex.vfinite.com/#organization" },
    },
    {
      "@type": "SoftwareApplication",
      "@id": "https://mirex.vfinite.com/#software",
      "name": "Mirex by VFinite",
      "alternateName": "Mirex review deal management platform",
      "applicationCategory": "BusinessApplication",
      "operatingSystem": "Web",
      "url": "https://mirex.vfinite.com/",
      "description":
        "Multi-mediator deal management and payout reconciliation software. Track review deals, verify screenshots and proofs, sync payout sheets, and bill per verified completed deal with zero escrow custody.",
      "offers": {
        "@type": "Offer",
        "price": "0",
        "priceCurrency": "INR",
        "description": "₹0 fixed monthly. ₹3–₹5 per verified completed deal, configurable per mediator.",
      },
      "publisher": { "@id": "https://mirex.vfinite.com/#organization" },
      "featureList": [
        "Review deal tracking",
        "Screenshot proof verification",
        "Sheet-to-portal payout reconciliation",
        "Multi-mediator tenant isolation",
        "Immutable audit ledger",
        "Per-deal unit billing",
        "WhatsApp follow-up queue",
      ],
    },
    {
      "@type": "FAQPage",
      "@id": "https://mirex.vfinite.com/#faq",
      "mainEntity": FAQS.map((item) => ({
        "@type": "Question",
        "name": item.q,
        "acceptedAnswer": { "@type": "Answer", "text": item.a },
      })),
    },
  ],
};

const STEPS = [
  {
    n: "01",
    title: "Share the deal link",
    body: "Every mediator gets an isolated tenant workspace keyed by mediator_id. Buyers join through your invite code and never see another mediator's data.",
    color: "#4285F4",
    ink: "#ffffff",
    note: "one link per mediator",
  },
  {
    n: "02",
    title: "Verify proofs once",
    body: "Buyers upload compressed order and review screenshots straight to private cloud storage. Hashes and status land in the ledger for one clear approval.",
    color: "#FBBC05",
    ink: "#111111",
    note: "hash, approve, move on",
  },
  {
    n: "03",
    title: "Sync & clear payouts",
    body: "Zero escrow custody. Clear refunds via dry-run spreadsheet sync with an immutable audit trail and unit-billing ledger behind every deal.",
    color: "#34A853",
    ink: "#ffffff",
    note: "sheet in, audit out",
  },
];

const CAPABILITIES = [
  {
    icon: Lock,
    title: "Tenant isolation",
    body: "Strict tenant boundaries. Every campaign, order, proof, and invoice carries its mediator_id and is enforced server-side.",
    color: "#4285F4",
  },
  {
    icon: Fingerprint,
    title: "Immutable audit ledger",
    body: "Append-only before/after records for every payout, lock change, and invoice. Cross-mediator collisions surface anonymized, never raw.",
    color: "#EA4335",
  },
  {
    icon: Mail,
    title: "Google OAuth + Email OTP",
    body: "Zero-cost buyer sign-in. Google primary, 6-digit Email OTP fallback. No paid SMS required to launch.",
    color: "#FBBC05",
  },
  {
    icon: MessageCircle,
    title: "WhatsApp follow-ups",
    body: "Due-Today queues open pre-filled wa.me links. Nudge buyers without SMS bloat or extra messaging bills.",
    color: "#34A853",
  },
];

const MARQUEE_ITEMS = [
  "Proof-verified deals",
  "Zero escrow custody",
  "Per-deal SaaS billing",
  "Tenant isolation",
  "Sheet-to-portal payout sync",
  "Immutable audit trail",
  "WhatsApp follow-ups",
];

function MarqueeBand({
  items,
  background,
  color,
  rotate = 0,
  reverse = false,
  slower = false,
}: {
  items: string[];
  background: string;
  color: string;
  rotate?: number;
  reverse?: boolean;
  slower?: boolean;
}) {
  const row = [...items, ...items];
  return (
    <div className="w-full overflow-hidden py-2" aria-hidden="true">
      <div className="w-[104%] -ml-[2%]" style={{ transform: `rotate(${rotate}deg)` }}>
        <div
          className="flex items-center overflow-hidden border-y-[1.5px] border-[var(--ink)]"
          style={{ background, color }}
        >
          <div className={`marquee-track ${reverse ? "marquee-reverse" : ""} ${slower ? "marquee-slower" : ""}`}>
            {row.map((item, i) => (
              <span
                key={`${item}-${i}`}
                className="flex shrink-0 items-center gap-4 px-5 py-2.5 text-[12px] font-extrabold uppercase tracking-[0.12em] sm:text-[13px]"
              >
                {item}
                <Sparkles size={14} strokeWidth={2.4} />
              </span>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function PreviewLedger() {
  return (
    <div className="relative mx-auto w-full max-w-4xl">
      <div
        className="card-flat relative overflow-hidden text-left"
        style={{ borderWidth: 2, boxShadow: "8px 8px 0 var(--ink)" }}
      >
        <div className="flex items-center justify-between gap-3 border-b-[1.5px] border-[var(--ink)] bg-[var(--canvas-soft)] px-4 py-3">
          <div className="flex items-center gap-2.5">
            <span className="flex gap-1.5" aria-hidden="true">
              <span className="h-2.5 w-2.5 rounded-full border border-[var(--ink)] !bg-[var(--red)]" />
              <span className="h-2.5 w-2.5 rounded-full border border-[var(--ink)] !bg-[var(--yellow)]" />
              <span className="h-2.5 w-2.5 rounded-full border border-[var(--ink)] !bg-[var(--green)]" />
            </span>
            <span className="eyebrow !text-[var(--ink)]">Order ledger · live preview</span>
          </div>
          <span className="hidden items-center gap-1.5 rounded-full border-[1.5px] border-[var(--ink)] !bg-[var(--green)] px-2.5 py-0.5 font-mono text-2xs font-semibold tabular-nums text-white sm:inline-flex">
            <span className="h-1.5 w-1.5 rounded-full bg-white" aria-hidden="true" />
            tenant isolated
          </span>
        </div>

        <div className="overflow-x-auto">
          <div className="min-w-[660px]">
            <div className="grid grid-cols-[1.1fr_1.2fr_1.5fr_1.2fr_0.7fr] gap-3 border-b-[1.5px] border-[var(--ink)] bg-[var(--surface)] px-4 py-2.5 text-2xs font-extrabold uppercase tracking-[0.09em] text-[var(--ink-secondary)]">
              <span>Order</span>
              <span>Buyer</span>
              <span>Proof</span>
              <span className="text-right">Payout</span>
              <span className="text-right">Fee</span>
            </div>

            <div className="grid grid-cols-[1.1fr_1.2fr_1.5fr_1.2fr_0.7fr] items-center gap-3 border-b-[1.5px] border-[var(--ink)] px-4 py-4">
              <div className="min-w-0">
                <div className="font-mono text-[13px] font-semibold tabular-nums text-[var(--ink)]">AMZ-10294</div>
                <div className="truncate text-2xs font-medium text-[var(--ink-muted)]">Arclight Media · Home</div>
              </div>
              <div className="flex items-center gap-2 text-xs font-semibold text-[var(--ink-secondary)]">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-[1.5px] border-[var(--ink)] !bg-[var(--yellow)] font-mono text-2xs font-bold tabular-nums text-[var(--ink)]">
                  AS
                </span>
                Aarav Sharma
              </div>
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full border-[1.5px] border-[var(--ink)] bg-[var(--status-paid-bg)] px-2.5 py-1 text-2xs font-extrabold uppercase tracking-wide text-[var(--status-paid)]">
                  <BadgeCheck size={13} strokeWidth={2} />
                  Screenshot verified
                </span>
              </div>
              <div className="text-right">
                <div className="font-mono text-[13px] font-semibold tabular-nums text-[var(--status-paid)]">₹1,500</div>
                <div className="text-2xs font-medium text-[var(--ink-muted)]">Refund cleared</div>
              </div>
              <div className="text-right">
                <div className="font-mono text-[13px] font-semibold tabular-nums text-[var(--blue-deep)]">₹4</div>
                <div className="text-2xs font-medium text-[var(--ink-muted)]">Fee</div>
              </div>
            </div>

            <div className="grid grid-cols-[1.1fr_1.2fr_1.5fr_1.2fr_0.7fr] items-center gap-3 bg-[#fffdf7] px-4 py-4">
              <div className="min-w-0">
                <div className="font-mono text-[13px] font-semibold tabular-nums text-[var(--ink)]">FLK-8831</div>
                <div className="truncate text-2xs font-medium text-[var(--ink-muted)]">Arclight Media · Kitchen</div>
              </div>
              <div className="flex items-center gap-2 text-xs font-semibold text-[var(--ink-secondary)]">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-[1.5px] border-[var(--ink)] !bg-[var(--green)] font-mono text-2xs font-bold tabular-nums text-white">
                  RK
                </span>
                Rohan K.
              </div>
              <div>
                <span className="inline-flex items-center gap-1.5 rounded-full border-[1.5px] border-[var(--ink)] bg-[var(--status-pending-bg)] px-2.5 py-1 text-2xs font-extrabold uppercase tracking-wide text-[var(--status-pending)]">
                  <ImagePlus size={13} strokeWidth={2} />
                  Day-35 proof pending
                </span>
              </div>
              <div className="text-right">
                <div className="font-mono text-[13px] font-semibold tabular-nums text-[var(--ink-secondary)]">₹899</div>
                <div className="text-2xs font-medium text-[var(--ink-muted)]">Return window</div>
              </div>
              <div className="text-right">
                <div className="font-mono text-[13px] tabular-nums text-[var(--ink-muted)]">—</div>
                <div className="text-2xs font-medium text-[var(--ink-muted)]">Unbilled</div>
              </div>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t-[1.5px] border-[var(--ink)] bg-[var(--canvas-soft)] px-4 py-3 text-2xs font-semibold text-[var(--ink-secondary)]">
          <span className="inline-flex items-center gap-1.5">
            <span className="flex h-4 w-4 items-center justify-center rounded-full border border-[var(--ink)] !bg-[var(--green)] text-white">
              <Check size={10} strokeWidth={3} />
            </span>
            Proof verified once
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="flex h-4 w-4 items-center justify-center rounded-full border border-[var(--ink)] !bg-[var(--green)] text-white">
              <Check size={10} strokeWidth={3} />
            </span>
            Payout recorded off-platform
          </span>
          <span className="inline-flex items-center gap-1.5">
            <ReceiptText size={13} strokeWidth={2} className="text-[var(--blue-deep)]" />
            1 deal locked to billing ledger
          </span>
        </div>
      </div>

      <div className="pointer-events-none absolute -left-4 -top-5 hidden sm:block">
        <span className="sticker -rotate-6 !bg-[var(--yellow)]">
          <ShieldCheck size={13} strokeWidth={2.2} /> Tenant isolated
        </span>
      </div>
      <div className="pointer-events-none absolute -right-3 -bottom-6 hidden sm:block">
        <span className="sticker rotate-3 !bg-[var(--green)] !text-white">
          <Wallet size={13} strokeWidth={2.2} /> ₹4 / verified deal
        </span>
      </div>
    </div>
  );
}

export default function LandingPage() {
  const { data: me } = useAsync(() => authApi.me().catch(() => null), []);
  const principal = me || null;
  const loggedIn = Boolean(principal);
  const target = dashboardHref(principal);

  const wordmarkRef = useRef<HTMLDivElement>(null);
  const [wordmarkLive, setWordmarkLive] = useState(false);
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  useEffect(() => {
    const node = wordmarkRef.current;
    if (!node) return;
    if (typeof IntersectionObserver === "undefined") {
      setWordmarkLive(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setWordmarkLive(true);
          observer.disconnect();
        }
      },
      { rootMargin: "120px 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="min-h-screen bg-[var(--canvas)] text-[var(--ink)]">
      <script
        type="application/ld+json"
        // eslint-disable-next-line react/no-danger
        dangerouslySetInnerHTML={{ __html: JSON.stringify(JSON_LD) }}
      />
      {/* Sticky nav */}
      <header className="sticky top-0 z-40 border-b-[1.5px] border-[var(--ink)] bg-[var(--canvas)]">
        <div className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
          <Link href="/" className="flex items-center gap-2.5 text-[var(--ink)] no-underline hover:no-underline">
            <span className="flex h-9 w-9 rotate-[-3deg] items-center justify-center rounded-xl border-[1.5px] border-[var(--ink)] bg-[var(--ink)] shadow-[2px_2px_0_var(--blue)]">
              <img src="/mirex-mark-yellow.png" alt="" width={128} height={139} className="h-[22px] w-auto" aria-hidden="true" />
            </span>
            <span className="flex items-center gap-2">
              <img src="/mirex-wordmark-ink.png" alt="Mirex by VFinite" width={480} height={111} className="h-[15px] w-auto" />
              <span className="hidden rounded-full border-[1.5px] border-[var(--ink)] bg-[var(--surface)] px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.1em] text-[var(--ink-secondary)] sm:inline">
                by VFinite
              </span>
            </span>
          </Link>

          <nav
            className="hidden items-center gap-1 rounded-full border-[1.5px] border-[var(--ink)] bg-[var(--surface)] p-1 shadow-[2px_2px_0_var(--ink)] md:flex"
            aria-label="Landing navigation"
          >
            {NAV_ANCHORS.map((a) => (
              <a
                key={a.href}
                href={a.href}
                className="rounded-full px-3.5 py-1.5 text-[13px] font-bold text-[var(--ink-secondary)] no-underline transition-colors hover:!bg-[var(--yellow)] hover:text-[var(--ink)]"
              >
                {a.label}
              </a>
            ))}
          </nav>

          <div className="flex items-center gap-2">
            {loggedIn ? (
              <Link href={target} className="btn btn-sm btn-primary" data-testid="landing-dashboard" data-href={target}>
                Go to Dashboard
                <ArrowRight size={13} strokeWidth={2} />
              </Link>
            ) : (
              <>
                <Link href="/login" className="btn btn-sm btn-ghost hidden sm:inline-flex">
                  Log in
                </Link>
                <Link href="/login" className="btn btn-sm btn-primary">
                  Start Free
                  <ArrowUpRight size={13} strokeWidth={2.2} />
                </Link>
              </>
            )}
          </div>
        </div>
        <div className="rainbow-bar" />
      </header>

      <main>
        {/* Hero */}
        <section className="relative overflow-hidden border-b-[1.5px] border-[var(--ink)]">
          <div className="grid-texture grid-fade pointer-events-none absolute inset-0" aria-hidden="true" />

          {/* Festival shapes */}
          <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
            <div className="absolute -right-24 -top-24 h-72 w-72 rounded-full border-[2px] border-[var(--ink)] !bg-[var(--yellow)] opacity-90" />
            <div className="absolute -left-16 top-40 h-40 w-40 rotate-12 rounded-[32px] border-[2px] border-[var(--ink)] bg-[var(--blue)] opacity-90" />
            <div className="absolute bottom-24 right-12 hidden h-16 w-16 rotate-12 rounded-2xl border-[2px] border-[var(--ink)] !bg-[var(--red)] lg:block" />
            <div className="absolute left-[8%] top-16 hidden h-9 w-9 rounded-full border-[2px] border-[var(--ink)] !bg-[var(--green)] lg:block" />
          </div>

          <div className="relative mx-auto w-full max-w-6xl px-4 pb-16 pt-12 sm:px-6 sm:pb-24 sm:pt-20">
            <div className="mx-auto max-w-4xl text-center">
              <div className="inline-flex -rotate-2 items-center gap-2 rounded-full border-[1.5px] border-[var(--ink)] bg-[var(--surface)] px-4 py-1.5 text-2xs font-extrabold uppercase tracking-[0.12em] text-[var(--ink)] shadow-[3px_3px_0_var(--ink)]">
                <span className="h-2 w-2 rounded-full !bg-[var(--red)]" aria-hidden="true" />
                Deal &amp; refund reconciliation OS
                <span className="h-2 w-2 rounded-full !bg-[var(--green)]" aria-hidden="true" />
              </div>

              <h1 className="mt-7 text-[42px] font-extrabold leading-[0.98] tracking-[-0.055em] text-[var(--ink)] sm:text-[68px] lg:text-[82px]">
                Every deal, proof &amp; payout —{" "}
                <span className="relative inline-block whitespace-nowrap">
                  <span className="marker-yellow">reconciled.</span>
                  <svg
                    className="absolute -bottom-3 left-0 h-4 w-full text-[var(--red)]"
                    viewBox="0 0 300 16"
                    fill="none"
                    preserveAspectRatio="none"
                    aria-hidden="true"
                  >
                    <path d="M4 11C62 3 108 14 164 7C216 1 258 10 296 5" stroke="currentColor" strokeWidth="4" strokeLinecap="round" />
                  </svg>
                </span>
              </h1>

              <p className="hand mx-auto mt-6 max-w-xl -rotate-1 text-[22px] leading-none text-[var(--red)] sm:text-[28px]">
                no spreadsheet chaos, promise.
              </p>

              <p className="mx-auto mt-5 max-w-2xl text-[15px] font-medium leading-7 text-[var(--ink-secondary)] sm:text-[17px]">
                Mirex by VFinite is a review deal site and deal management workspace for mediators. Multi-mediator
                isolation, zero escrow custody, and instant proof verification in one clean place. Mirex bills only
                per verified completed deal — never your buyers&apos; refunds.
              </p>

              <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
                <Link href={loggedIn ? target : "/login"} className="btn btn-lg btn-primary w-full sm:w-auto">
                  {loggedIn ? "Open Workspace" : "Launch Workspace"}
                  <ArrowRight size={16} strokeWidth={2.2} />
                </Link>
                <a href="#how-it-works" className="btn btn-lg w-full !bg-[var(--yellow)] sm:w-auto">
                  See how it works
                </a>
              </div>

              <div className="mt-6 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-[12px] font-bold text-[var(--ink-secondary)]">
                <span className="inline-flex items-center gap-1.5">
                  <Check size={14} strokeWidth={3} className="text-[var(--green-ink)]" /> Google + Email OTP sign-in
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Check size={14} strokeWidth={3} className="text-[var(--green-ink)]" /> ₹0 fixed monthly
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Check size={14} strokeWidth={3} className="text-[var(--green-ink)]" /> Tenant-isolated by design
                </span>
              </div>
            </div>

            <div className="relative mx-auto mt-14 max-w-4xl sm:mt-20">
              <PreviewLedger />
            </div>
          </div>
        </section>

        <MarqueeBand items={MARQUEE_ITEMS} background="var(--blue-deep)" color="#ffffff" rotate={-1.2} />
        <MarqueeBand items={MARQUEE_ITEMS} background="var(--yellow)" color="var(--ink)" rotate={0.8} reverse slower />

        {/* How it works */}
        <section id="how-it-works" className="scroll-mt-24 border-b-[1.5px] border-[var(--ink)]">
          <div className="mx-auto w-full max-w-6xl px-4 py-16 sm:px-6 sm:py-24">
            <div className="flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <span className="sticker rotate-[-2deg] !bg-[var(--red)] !text-white">How it works</span>
                <h2 className="mt-5 max-w-2xl text-[34px] font-extrabold leading-[1.02] tracking-[-0.045em] sm:text-[48px]">
                  Three steps from deal link to <span className="hand text-[var(--blue-deep)]">cleared payout.</span>
                </h2>
              </div>
              <span className="font-mono text-xs font-semibold tabular-nums text-[var(--ink-muted)]">01 → 02 → 03</span>
            </div>

            <div className="mt-10 grid gap-5 md:grid-cols-3">
              {STEPS.map((s, i) => (
                <div
                  key={s.n}
                  className="relative flex flex-col overflow-hidden rounded-[20px] border-[1.5px] border-[var(--ink)] p-6 shadow-[5px_5px_0_var(--ink)]"
                  style={{ background: s.color, color: s.ink, transform: i === 1 ? "rotate(0.8deg)" : i === 0 ? "rotate(-0.8deg)" : "rotate(0.4deg)" }}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-mono text-xs font-bold tabular-nums opacity-80">{s.n}</span>
                    <span className="hand text-[22px] leading-none opacity-90">{s.note}</span>
                  </div>
                  <div className="mt-auto pt-12">
                    <h3 className="text-[24px] font-extrabold leading-[1.05] tracking-[-0.035em]">{s.title}</h3>
                    <p className="mt-3 text-[13.5px] font-medium leading-6 opacity-90">{s.body}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* For mediators */}
        <section id="for-mediators" className="scroll-mt-24 border-b-[1.5px] border-[var(--ink)] bg-[var(--ink)] text-[#fffbf0]">
          <div className="mx-auto w-full max-w-6xl px-4 py-16 sm:px-6 sm:py-24">
            <div className="grid grid-cols-1 gap-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] lg:items-start">
              <div className="lg:sticky lg:top-28">
                <span className="sticker rotate-[2deg] !bg-[var(--yellow)] !text-[var(--ink)]">Built for scale</span>
                <h2 className="mt-6 max-w-xl text-[34px] font-extrabold leading-[1.02] tracking-[-0.045em] sm:text-[46px]">
                  The operating layer behind e-commerce deal programs.
                </h2>
                <p className="mt-5 max-w-md text-[15px] font-medium leading-7 text-[#fffbf0]/75">
                  Run multiple mediator tenants safely, verify every proof once, and reconcile payouts from a sheet
                  with a full audit trail. No escrow, no SMS bills, no spreadsheet guesswork.
                </p>

                <div className="mt-8 rotate-[-1deg] rounded-2xl border-[1.5px] border-[#fffbf0] bg-[#1c1c1c] p-5 shadow-[5px_5px_0_var(--blue)]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-extrabold uppercase tracking-[0.12em] text-[var(--yellow)]">Tenant boundary</span>
                    <span className="font-mono text-2xs font-semibold tabular-nums text-[#fffbf0]/60">mediator_id</span>
                  </div>
                  <div className="mt-4 space-y-2 font-mono text-xs">
                    {[
                      ["campaigns", "scoped", "#4285F4"],
                      ["slot_requests", "scoped", "#EA4335"],
                      ["orders", "scoped", "#FBBC05"],
                      ["billing_ledger_entries", "scoped", "#34A853"],
                    ].map(([table, state, color]) => (
                      <div key={table} className="flex items-center justify-between gap-3 border-b border-white/10 pb-2 last:border-b-0 last:pb-0">
                        <span className="text-[#fffbf0]/70">{table}</span>
                        <span className="inline-flex items-center gap-1.5 font-bold text-[#fffbf0]">
                          <span className="h-2 w-2 rounded-full" style={{ background: color }} aria-hidden="true" />
                          {state}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="min-w-0 sm:contents">
                  <p className="flex items-center justify-end gap-1.5 font-mono text-2xs font-semibold uppercase tracking-[0.14em] text-[#fffbf0]/50 sm:hidden">
                    Swipe the stack
                    <ArrowRight size={12} strokeWidth={2.2} />
                  </p>
                  <div className="scrollbar-hide -mx-4 flex min-w-0 snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-2 pt-1 sm:mx-0 sm:contents">
                    {CAPABILITIES.map((cap, idx) => {
                      const Icon = cap.icon;
                      return (
                        <div
                          key={cap.title}
                          className="relative flex w-[72vw] max-w-[282px] shrink-0 snap-start flex-col overflow-hidden rounded-lg border-[1.5px] border-[var(--ink)] bg-[var(--ink)] p-5 text-[#fffbf0] shadow-[4px_4px_0_var(--accent)] sm:w-auto sm:max-w-none sm:shrink sm:rounded-2xl sm:bg-[var(--canvas)] sm:p-5 sm:text-[var(--ink)] sm:shadow-[4px_4px_0_var(--accent)] sm:transition-transform sm:hover:-translate-y-0.5"
                        >
                          <div className="flex items-center justify-between">
                            <span
                              className="flex h-10 w-10 items-center justify-center rounded-xl border-[1.5px] border-[var(--ink)] text-white"
                              style={{ background: cap.color }}
                            >
                              <Icon size={18} strokeWidth={2} />
                            </span>
                            <span className="font-mono text-[11px] font-bold tabular-nums tracking-[0.16em] text-[#fffbf0]/45 sm:hidden">
                              0{idx + 1} / 04
                            </span>
                          </div>
                          <div className="my-4 border-t border-dashed border-[#fffbf0]/20 sm:hidden" aria-hidden="true" />
                          <h3 className="text-[17px] font-extrabold tracking-[-0.025em] sm:mt-4">{cap.title}</h3>
                          <p className="mt-2 text-[13px] font-medium leading-6 text-[#fffbf0]/70 sm:text-[var(--ink-secondary)]">{cap.body}</p>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="flex flex-col gap-4 rounded-2xl border-[1.5px] border-[var(--ink)] !bg-[var(--yellow)] p-5 text-[var(--ink)] shadow-[4px_4px_0_var(--red)] sm:col-span-2 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-start gap-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border-[1.5px] border-[var(--ink)] bg-[var(--surface)]">
                      <FileSpreadsheet size={18} strokeWidth={2} />
                    </span>
                    <div>
                      <div className="text-[17px] font-extrabold tracking-[-0.025em]">Sheet-to-portal payout sync</div>
                      <div className="mt-1 text-[13px] font-medium leading-5 text-[var(--ink-secondary)]">
                        Dry-run diff catches duplicates, mismatches, and formula injection before anything applies.
                      </div>
                    </div>
                  </div>
                  <Store size={22} strokeWidth={2} className="hidden shrink-0 sm:block" />
                </div>
              </div>
            </div>
          </div>
        </section>

        <MarqueeBand
          items={["₹4 per verified deal", "₹0 fixed monthly", "Zero cashback custody", "Immutable billing ledger", "Anonymized collision alerts"]}
          background="var(--red)"
          color="#ffffff"
          rotate={-0.8}
        />

        {/* Pricing */}
        <section id="pricing" className="scroll-mt-24 border-b-[1.5px] border-[var(--ink)]">
          <div className="mx-auto w-full max-w-6xl px-4 py-16 sm:px-6 sm:py-24">
            <div className="mx-auto max-w-2xl text-center">
              <span className="sticker rotate-[1.5deg] !bg-[var(--green)] !text-white">Transparent pricing</span>
              <h2 className="mt-5 text-[34px] font-extrabold leading-[1.02] tracking-[-0.045em] sm:text-[48px]">
                Pay only for <span className="marker-blue">verified completed deals.</span>
              </h2>
              <p className="mt-4 text-[15px] font-medium leading-7 text-[var(--ink-secondary)]">
                No fixed monthly subscription. Start a free pilot. Mirex charges a simple per-deal SaaS fee on
                verified completed deals — buyer refunds always settle off-platform.
              </p>
            </div>

            <p className="mt-9 flex items-center justify-center gap-1.5 font-mono text-2xs font-semibold uppercase tracking-[0.14em] text-[var(--ink-muted)] md:hidden">
              Swipe the cards
              <ArrowRight size={12} strokeWidth={2.2} />
            </p>
            <div className="scrollbar-hide mx-auto mt-2 flex max-w-5xl snap-x snap-mandatory items-stretch overflow-x-auto px-7 py-6 scroll-px-7 md:mt-12 md:grid md:grid-cols-3 md:gap-5 md:overflow-visible md:px-0 md:py-0">
              <div className="relative z-10 -ml-0 flex w-[76vw] max-w-[320px] shrink-0 -rotate-3 snap-center flex-col rounded-[20px] border-[1.5px] border-[var(--ink)] bg-[var(--blue-deep)] p-6 text-white shadow-[5px_5px_0_var(--ink)] md:z-auto md:ml-0 md:w-auto md:max-w-none md:rotate-[-1deg]">
                <div className="text-[11px] font-extrabold uppercase tracking-[0.12em] text-white/75">Per verified deal</div>
                <div className="mt-4 font-mono text-[42px] font-semibold leading-none tracking-[-0.04em] tabular-nums sm:text-[48px]">₹3–₹5</div>
                <div className="mt-4 text-[13.5px] font-medium leading-6 text-white/85">
                  Configurable per mediator. Billed only after proof verification and payout clearance.
                </div>
                <div className="hand mt-5 text-[22px] leading-none text-[var(--yellow)]">only when a deal clears</div>
              </div>
              <div className="relative z-20 -ml-7 flex w-[76vw] max-w-[320px] shrink-0 rotate-2 snap-center flex-col rounded-[20px] border-[1.5px] border-[var(--ink)] bg-[var(--surface)] p-6 shadow-[5px_5px_0_var(--ink)] md:z-auto md:ml-0 md:w-auto md:max-w-none md:rotate-[0.6deg]">
                <div className="text-[11px] font-extrabold uppercase tracking-[0.12em] text-[var(--ink-muted)]">Fixed monthly</div>
                <div className="mt-4 font-mono text-[42px] font-semibold leading-none tracking-[-0.04em] tabular-nums text-[var(--ink)] sm:text-[48px]">₹0</div>
                <div className="mt-4 text-[13.5px] font-medium leading-6 text-[var(--ink-secondary)]">
                  No subscription, no seat fees, no per-buyer charges. Usage ledger is immutable and auditable.
                </div>
                <div className="hand mt-5 text-[22px] leading-none text-[var(--red)]">no surprise invoices</div>
              </div>
              <div className="relative z-30 -ml-7 flex w-[76vw] max-w-[320px] shrink-0 -rotate-2 snap-center flex-col rounded-[20px] border-[1.5px] border-[var(--ink)] bg-[var(--status-paid-bg)] p-6 shadow-[5px_5px_0_var(--ink)] md:z-auto md:ml-0 md:w-auto md:max-w-none md:rotate-[-0.6deg]">
                <div className="text-[11px] font-extrabold uppercase tracking-[0.12em] text-[var(--status-paid)]">Pilot</div>
                <div className="mt-4 font-mono text-[42px] font-semibold leading-none tracking-[-0.04em] tabular-nums text-[var(--ink)] sm:text-[48px]">Free</div>
                <div className="mt-4 text-[13.5px] font-medium leading-6 text-[var(--ink-secondary)]">
                  Spin up a workspace, invite buyers with a link, and see the full ledger before you pay.
                </div>
                <div className="hand mt-5 text-[22px] leading-none text-[var(--green-ink)]">try it with real deals</div>
              </div>
            </div>

            <div className="mx-auto mt-10 flex max-w-5xl flex-col items-center justify-between gap-4 rounded-[20px] border-[1.5px] border-[var(--ink)] !bg-[var(--yellow)] px-6 py-5 shadow-[4px_4px_0_var(--ink)] sm:flex-row">
              <div className="flex items-start gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border-[1.5px] border-[var(--ink)] bg-[var(--surface)]">
                  <ShieldCheck size={17} strokeWidth={2} className="text-[var(--green-ink)]" />
                </span>
                <p className="text-[13.5px] font-semibold leading-6 text-[var(--ink-secondary)]">
                  <span className="font-extrabold text-[var(--ink)]">Zero cashback custody.</span> Mirex never collects,
                  holds, or routes buyer refunds. Mediators settle buyers off-platform.
                </p>
              </div>
              <Link href="/login" className="btn btn-primary w-full shrink-0 sm:w-auto">
                Start Free
                <ArrowRight size={14} strokeWidth={2.2} />
              </Link>
            </div>
          </div>
        </section>
        {/* FAQ */}
        <section id="faq" className="scroll-mt-24 border-b-[1.5px] border-[var(--ink)]">
          <div className="mx-auto w-full max-w-6xl px-4 py-16 sm:px-6 sm:py-24">
            <div className="mx-auto max-w-2xl text-center">
              <span className="sticker rotate-[-1.5deg] !bg-[var(--blue-deep)] !text-white">FAQ</span>
              <h2 className="mt-5 text-[34px] font-extrabold leading-[1.02] tracking-[-0.045em] sm:text-[48px]">
                Mirex review deal management, <span className="marker-yellow">answered.</span>
              </h2>
              <p className="mt-4 text-[15px] font-medium leading-7 text-[var(--ink-secondary)]">
                Common questions about Mirex by VFinite, review deal tracking, proof verification, and payout
                reconciliation for mediators.
              </p>
            </div>

            <div className="mx-auto mt-12 flex max-w-3xl flex-col gap-3">
              {FAQS.map((item, idx) => {
                const open = openFaq === idx;
                return (
                  <article
                    key={item.q}
                    className={`overflow-hidden rounded-[20px] border-[1.5px] border-[var(--ink)] transition-colors ${
                      open ? "bg-[var(--elevated)] shadow-[5px_5px_0_var(--ink)]" : "bg-[var(--surface)] shadow-[3px_3px_0_var(--ink)]"
                    }`}
                  >
                    <h3 className="m-0">
                      <button
                        type="button"
                        id={`faq-button-${idx}`}
                        aria-expanded={open}
                        aria-controls={`faq-panel-${idx}`}
                        onClick={() => setOpenFaq(open ? null : idx)}
                        className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left sm:px-6"
                        data-testid={`faq-toggle-${idx}`}
                      >
                        <span className="text-[16px] font-extrabold leading-snug tracking-[-0.02em] text-[var(--ink)] sm:text-[18px]">
                          {item.q}
                        </span>
                        <span
                          aria-hidden="true"
                          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-[1.5px] border-[var(--ink)] text-[var(--ink)] transition-colors ${
                            open ? "bg-[var(--yellow)]" : "bg-[var(--canvas)]"
                          }`}
                        >
                          {open ? <Minus size={15} strokeWidth={2.6} /> : <Plus size={15} strokeWidth={2.6} />}
                        </span>
                      </button>
                    </h3>
                    <div
                      id={`faq-panel-${idx}`}
                      role="region"
                      aria-labelledby={`faq-button-${idx}`}
                      aria-hidden={!open}
                      className={`grid transition-[grid-template-rows] duration-300 ease-out ${
                        open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"
                      }`}
                    >
                      <div className="overflow-hidden">
                        <p className="px-5 pb-5 text-[13.5px] font-medium leading-6 text-[var(--ink-secondary)] sm:px-6">{item.a}</p>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="relative overflow-hidden bg-[var(--ink)] text-[#fffbf0]">
        <div className="rainbow-bar" />
        <div
          ref={wordmarkRef}
          className={`footer-sticker-stage relative mx-auto w-full max-w-6xl px-4 pb-10 pt-8 sm:px-6 sm:pb-12 sm:pt-10 ${wordmarkLive ? "is-live" : ""}`}
        >
          <div className="flex items-center justify-between gap-3 pb-5 sm:pb-0">
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 rotate-[-3deg] items-center justify-center rounded-xl border-[1.5px] border-[var(--ink)] !bg-[var(--yellow)] shadow-[2px_2px_0_var(--blue)]">
                <img src="/mirex-mark-ink.png" alt="" width={128} height={139} loading="lazy" decoding="async" className="h-[22px] w-auto" aria-hidden="true" />
              </span>
              <span className="flex items-center gap-2">
                <img src="/mirex-wordmark-cream.png" alt="Mirex by VFinite" width={480} height={111} loading="lazy" decoding="async" className="h-[15px] w-auto" />
                <span className="rounded-full border-[1.5px] border-[var(--ink)] bg-[var(--surface)] px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.1em] text-[var(--ink-secondary)]">
                  by VFinite
                </span>
              </span>
            </div>
            <span className="hidden items-center gap-2.5 font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-[#fffbf0]/45 sm:flex">
              <span aria-hidden="true" className="flex gap-1">
                <span className="h-1.5 w-1.5 rounded-full bg-[#1a73e8]" />
                <span className="h-1.5 w-1.5 rounded-full bg-[#ff5a1f]" />
                <span className="h-1.5 w-1.5 rounded-full bg-[#fbbc05]" />
              </span>
              Deal reconciliation OS · est. 2026
            </span>
          </div>

          <div className="relative flex flex-col items-center sm:block sm:h-[440px]">
            <div className="pointer-events-none flex w-full select-none justify-center sm:absolute sm:inset-0 sm:items-center">
              <div className="font-display text-[clamp(5.75rem,26vw,24rem)] uppercase leading-[0.78] tracking-[-0.02em] text-[#fffbf0] sm:scale-y-[1.04] sm:text-[clamp(5rem,21.8vw,22.4rem)]">
                Mirex
              </div>
            </div>

            <div className="relative z-10 mt-6 flex flex-wrap items-center justify-center gap-x-4 gap-y-5 sm:absolute sm:inset-0 sm:mt-0 sm:block">
              <div
                className="footer-sticker w-[168px] sm:absolute sm:left-[0%] sm:top-[52%] sm:w-[214px]"
                style={{ "--rot": "-9deg", "--delay": "120ms" } as CSSProperties}
              >
                <a
                  href="#for-mediators"
                  className="footer-sticker-link flex h-[130px] w-full items-center justify-center bg-[var(--blue-deep)] text-center text-[#fffbf0] no-underline hover:no-underline sm:h-[166px]"
                  style={{ clipPath: "polygon(6% 4%, 100% 54%, 12% 98%)" }}
                >
                  <span className="-rotate-[22deg] pl-1 text-[13px] font-extrabold uppercase leading-[0.95] tracking-[-0.02em] sm:text-[15px]">
                    For
                    <br />
                    Mediators
                  </span>
                </a>
              </div>

              <div
                className="footer-sticker sm:absolute sm:right-[20%] sm:top-[0%]"
                style={{ "--rot": "7deg", "--delay": "200ms" } as CSSProperties}
              >
                <a
                  href="mailto:hello@vfinite.com"
                  aria-label="Contact Mirex by email at hello@vfinite.com"
                  className="footer-sticker-link block rounded-full border-2 border-[#fffbf0] bg-[var(--red)] px-5 py-2 text-center text-[#fffbf0] no-underline hover:no-underline sm:px-6"
                >
                  <span className="block whitespace-nowrap text-[14px] font-extrabold uppercase leading-none tracking-[-0.02em] sm:text-[17px]">
                    Contact info
                  </span>
                </a>
              </div>

              <div
                className="footer-sticker sm:absolute sm:right-[15%] sm:top-[17%]"
                style={{ "--rot": "-5deg", "--delay": "260ms" } as CSSProperties}
              >
                <a
                  href="https://vfinite.com"
                  target="_blank"
                  rel="noreferrer"
                  className="footer-sticker-link block rounded-full border-2 border-[#fffbf0] bg-[var(--red)] px-4 py-1.5 text-center text-[#fffbf0] no-underline hover:no-underline sm:px-5 sm:py-2"
                >
                  <span className="block whitespace-nowrap text-[11px] font-extrabold uppercase leading-none tracking-[-0.01em] sm:text-[13px]">
                    © {new Date().getFullYear()} VFinite
                  </span>
                </a>
              </div>

              <div
                className="footer-sticker sm:absolute sm:right-[0%] sm:top-[3%]"
                style={{ "--rot": "5deg", "--delay": "160ms" } as CSSProperties}
              >
                <Link
                  href="/login"
                  aria-label="Log in to Mirex"
                  className="footer-sticker-link flex h-[112px] w-[112px] flex-col items-center justify-center border-[3px] border-[#fffbf0] bg-[var(--yellow)] text-center text-[var(--ink)] no-underline hover:no-underline sm:h-[142px] sm:w-[142px]"
                  style={{ clipPath: "circle(50% at 50% 50%)" }}
                >
                  <span aria-hidden="true" className="flex gap-2.5">
                    <span className="flex h-8 w-6 items-center justify-center rounded-full bg-white sm:h-10 sm:w-7">
                      <span className="footer-eyes block h-3.5 w-3.5 rounded-full bg-[#111] sm:h-4 sm:w-4" />
                    </span>
                    <span className="flex h-8 w-6 items-center justify-center rounded-full bg-white sm:h-10 sm:w-7">
                      <span className="footer-eyes block h-3.5 w-3.5 rounded-full bg-[#111] sm:h-4 sm:w-4" />
                    </span>
                  </span>
                  <span className="mt-2 block text-[13px] font-extrabold uppercase leading-none tracking-[-0.02em] sm:mt-2.5 sm:text-[15px]">
                    Log in
                  </span>
                </Link>
              </div>

              <div
                className="footer-sticker sm:absolute sm:right-[3%] sm:top-[38%]"
                style={{ "--rot": "8deg", "--delay": "320ms" } as CSSProperties}
              >
                <Link
                  href="/login"
                  className="footer-sticker-link flex h-[112px] w-[112px] items-center justify-center bg-[var(--green)] text-center text-[#fffbf0] no-underline hover:no-underline sm:h-[158px] sm:w-[158px]"
                  style={{
                    clipPath:
                      "polygon(50% 0%, 58.5% 18.1%, 75% 6.7%, 73.3% 26.7%, 93.3% 25%, 81.9% 41.5%, 100% 50%, 81.9% 58.5%, 93.3% 75%, 73.3% 73.3%, 75% 93.3%, 58.5% 81.9%, 50% 100%, 41.5% 81.9%, 25% 93.3%, 26.7% 73.3%, 6.7% 75%, 18.1% 58.5%, 0% 50%, 18.1% 41.5%, 6.7% 25%, 26.7% 26.7%, 25% 6.7%, 41.5% 18.1%)",
                  }}
                >
                  <span className="block max-w-[86px] text-[14px] font-extrabold uppercase leading-[0.92] tracking-[-0.02em] sm:max-w-[112px] sm:text-[17px]">
                    Start
                    <br />
                    Free
                  </span>
                </Link>
              </div>

              <div
                className="footer-sticker sm:absolute sm:right-[18%] sm:top-[73%]"
                style={{ "--rot": "-6deg", "--delay": "380ms" } as CSSProperties}
              >
                <a
                  href="#pricing"
                  className="footer-sticker-link block rounded-full border-2 border-[var(--ink)] bg-[#fffbf0] px-5 py-2 text-center text-[var(--ink)] no-underline hover:no-underline sm:px-6"
                >
                  <span className="block whitespace-nowrap text-[14px] font-extrabold uppercase leading-none tracking-[-0.02em] sm:text-[17px]">
                    Pricing
                  </span>
                </a>
              </div>

              <div
                className="footer-sticker sm:absolute sm:right-[2%] sm:top-[83%]"
                style={{ "--rot": "5deg", "--delay": "440ms" } as CSSProperties}
              >
                <a
                  href="#how-it-works"
                  className="footer-sticker-link block rounded-full border-2 border-[#fffbf0] bg-[var(--blue-deep)] px-4 py-2 text-center text-[#fffbf0] no-underline hover:no-underline sm:px-5"
                >
                  <span className="block whitespace-nowrap text-[12px] font-extrabold uppercase leading-none tracking-[-0.02em] sm:text-[14px]">
                    How it works
                  </span>
                </a>
              </div>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
