# DESIGN.md — MIREX (`mirex.vfinite.com`) ANTI-SLOP UI/UX SPECIFICATION

## 1. Visual Philosophy
Mirex must look like a **high-precision financial reconciliation desk & editorial hardware spec sheet**, NOT generic AI SaaS slop.
- **Explicitly Banned:** Purple/violet gradients, neon glow cards, glassmorphism (`backdrop-filter: blur` on cards/nav), rounded 24px+ "bento" marketing blocks inside authenticated workspaces, floating AI chat widgets, decorative stock illustrations, raw emojis used as navigation/status icons.
- **Required Craft:** Matte obsidian/charcoal surfaces, crisp `1px` hairline borders, disciplined electric cyan/steel-blue focus & active-step accents, compact row density, and `tabular-nums` alignment across every currency, slot count, Order ID, and timer.

## 2. Color Tokens (`apps/web/src/styles/tokens.css`)
- Canvas background: `#090A0D`
- Primary surface: `#0E1117`
- Elevated surface / hover / drawer: `#141923`
- Hairline border (default): `rgba(255, 255, 255, 0.08)`
- Hairline border (strong): `rgba(255, 255, 255, 0.16)`
- Primary ink: `#F1F5F9`
- Secondary ink: `#94A3B8`
- Muted ink: `#64748B`
- Accent primary (focus rings, active tab indicator, primary action): `#22D3EE`
- Accent secondary (links, secondary badges): `#38BDF8`
- Status — Paid / Verified: text `#34D399`, border `rgba(52, 211, 153, 0.35)`, bg `rgba(16, 185, 129, 0.10)`
- Status — Pending / Return Window: text `#FBBF24`, border `rgba(251, 191, 36, 0.35)`, bg `rgba(245, 158, 11, 0.10)`
- Status — Appeal / Conflict / Lock: text `#F87171`, border `rgba(248, 113, 113, 0.35)`, bg `rgba(239, 68, 68, 0.10)`
- Status — Neutral / Draft: text `#94A3B8`, border `rgba(148, 163, 184, 0.25)`, bg `rgba(148, 163, 184, 0.08)`

## 3. Typography
- Sans: `Inter` / `Geist Sans` (tight display tracking, crisp `13px–14px` body/table copy).
- Mono: `JetBrains Mono` / `Geist Mono` with `font-variant-numeric: tabular-nums` for Order IDs, UPI references, MRP, user less, refund amounts, dates, slot counters, and unbilled deal totals.

## 4. Portal Layouts & Information Architecture
1. **Buyer Portal (`/login`, `/deals`, `/orders`, `/orders/[id]`)**
   - Mobile-first (`max-w-3xl` centered ledger on desktop, full-bleed hairline rows on mobile).
   - Frictionless OTP sign-in + invite-code join.
   - Compact summary strip (`Total Paid`, `Pending Refund`, `Received`) using hairline cells—no nested cards.
   - Deal catalog: platform, review type (rating/text/image/video/exchange), MRP, user less, refund, remaining slots, single `Request Slot` action.
   - Order detail: pricing/less/refund breakdown, 4-stage proof timeline (`Order -> Review -> Day-35 No-Return -> Paid`), client-side compressed uploader, `paid_at` & UPI ref readout, Appeal drawer, CSV download.
2. **Mediator Dashboard (`/mediator`, `/mediator/campaigns`, `/mediator/queue`, `/mediator/followups`, `/mediator/import`, `/mediator/exports`, `/mediator/billing`)**
   - Sticky topbar (`48px–52px`) + fixed left rail (`220px`) with **pinned live Unbilled Completed Deals counter** (count + INR estimate) and billing lock banner when in grace/soft/hard lock.
   - Verification Queue: split workspace—order list with duplicate/hash badges on left, proof inspector + approve/reject/reupload actions on right.
   - Due-Today Follow-Up Queue: filterable by `return_due_at`, one-click `wa.me` deep link + copyable message template.
   - Sheet Import Wizard: upload CSV/TSV -> **Diff-First Dry-Run Table** (unknown IDs, duplicates, amount/date mismatches, formula-injection warnings pinned at top) -> explicit Apply.
   - Seller Exports: filter by seller, campaign, status, date range -> 1-click CSV.
3. **Admin Console (`/admin`, `/admin/mediators`, `/admin/billing`, `/admin/alerts`)**
   - Tenant provisioning, per-deal INR rate editor, invoice generation, 7-day grace -> soft-lock -> hard-lock controls, anonymized duplicate/hash alerts, and audit log viewer.

## 5. Required UI Primitives & States
- `LedgerTable`, `StatusPill`, `SlideDrawer`, `MetricStrip`, `ProofRail`, `DiffTable`, `CsvAction`.
- Every view MUST implement loading skeletons (matching row heights), empty states, inline error banners, and keyboard-accessible filters.