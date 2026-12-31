# DESIGN.md — MIREX (`mirex.vfinite.com`) ANTI-SLOP UI/UX SPECIFICATION

## 1. Visual Philosophy
Mirex uses a **warm editorial "festival poster meets ledger"** aesthetic — high-precision financial reconciliation on cream paper with poster color blocking, NOT dark generic AI SaaS slop.
- **Explicitly Banned:** Purple/violet gradients, dark obsidian skins, neon glow cards, glassmorphism (`backdrop-filter: blur` on cards/nav), rounded 24px+ "bento" marketing blocks, floating AI chat widgets, decorative stock illustrations, raw emojis used as navigation/status icons.
- **Required Craft:** Cream paper canvas with subtle ink dot grid, crisp ink borders, hard zero-blur offset shadows, pill controls, sticker-like status badges, cobalt/coral/sunflower/leaf color blocking, sparing `Caveat` handwritten annotations, compact row density, and `tabular-nums` alignment across every currency, slot count, Order ID, and timer.

## 2. Color Tokens (`apps/web/src/styles/tokens.css`)
- Canvas background: `#FFFBF0` (`--canvas`), soft `#FFF4DC`, surface `#FFFFFF`, elevated/hover `#FFF7E6`
- Ink: primary `#111111`, secondary `#3F3D38`, muted `#77736A`
- Borders: hairline `rgba(17, 17, 17, 0.14)`, strong `#111111`; hard offset shadows `2px` / `4px` / `7px` in ink
- Accent primary (links, focus, primary action): `#1A73E8` (deep `#1557BF`)
- Poster accents: cobalt `#4285F4`, coral `#EA4335`, sunflower `#FBBC05`, leaf `#34A853` (ink `#147A43`)
- Status — Paid / Verified: text `#147A43`, border `#111111`, bg `#E6F6EA`
- Status — Pending / Return Window: text `#8A5A00`, border `#111111`, bg `#FFF1C2`
- Status — Appeal / Conflict / Lock: text `#B8231E`, border `#111111`, bg `#FDE9E7`
- Status — Neutral / Draft: text `#4B4A45`, border `#111111`, bg `#F2EDE0`
- Radii: cards `18px`, controls `12px`, login card `22px`; large surfaces must stay below `24px`.

## 3. Typography
- Display / Sans: `Plus Jakarta Sans` (400–800) for editorial headlines, nav, body, and table copy; `Archivo Black` 400 (local `@fontsource/archivo-black`, ~17.7 KB latin woff2) for the landing footer `MIREX` wordmark and poster sticker badges.
- Handwritten accent: `Caveat` (600–700) for sparing annotations and underlines.
- Mono: `JetBrains Mono` with `font-variant-numeric: tabular-nums` for Order IDs, UPI references, MRP, user less, refund amounts, dates, slot counters, and unbilled deal totals.
- Brand logo: trimmed M mark + wordmark assets from the supplied logo PNG (`public/mirex-mark-{ink,cream,yellow}.png`, `public/mirex-wordmark-{ink,cream}.png`, `public/mirex-full-{ink,cream}.png`); use ink on lemon/cream badges, cream on ink/red/blue surfaces, yellow on ink badges; `app/icon.png` is the favicon.

## 4. Portal Layouts & Information Architecture
1. **Buyer Portal (`/login`, `/deals`, `/orders`, `/orders/[id]`)**
   - Mobile-first (`max-w-3xl` centered ledger on desktop, full-bleed hairline rows on mobile).
   - Frictionless OTP sign-in + invite-code join.
   - Compact summary strip (`Total Paid`, `Pending Refund`, `Received`) using hairline cells—no nested cards.
   - Deal catalog: platform, review type (rating/text/image/video/exchange), MRP, user less, refund, remaining slots, single `Request Slot` action.
   - Order detail: pricing/less/refund breakdown, 4-stage proof timeline (`Order -> Review -> Day-35 No-Return -> Paid`), client-side compressed uploader, `paid_at` & UPI ref readout, Appeal drawer, CSV download.
2. **Mediator Dashboard (`/mediator`, `/mediator/campaigns`, `/mediator/queue`, `/mediator/followups`, `/mediator/import`, `/mediator/exports`, `/mediator/billing`)**
   - Sticky topbar (`64px`) + fixed left rail (`236px`) with **pinned live Unbilled Completed Deals counter** (count + INR estimate) and billing lock banner when in grace/soft/hard lock.
   - Verification Queue: split workspace—order list with duplicate/hash badges on left, proof inspector + approve/reject/reupload actions on right.
   - Due-Today Follow-Up Queue: filterable by `return_due_at`, one-click `wa.me` deep link + copyable message template.
   - Sheet Import Wizard: upload CSV/TSV -> **Diff-First Dry-Run Table** (unknown IDs, duplicates, amount/date mismatches, formula-injection warnings pinned at top) -> explicit Apply.
   - Seller Exports: filter by seller, campaign, status, date range -> 1-click CSV.
3. **Admin Console (`/admin`, `/admin/mediators`, `/admin/billing`, `/admin/alerts`)**
   - Tenant provisioning, per-deal INR rate editor, invoice generation, 7-day grace -> soft-lock -> hard-lock controls, anonymized duplicate/hash alerts, and audit log viewer.

## 5. Required UI Primitives & States
- `LedgerTable`, `StatusPill`, `SlideDrawer`, `MetricStrip`, `ProofRail`, `DiffTable`, `CsvAction`.
- Every view MUST implement loading skeletons (matching row heights), empty states, inline error banners, and keyboard-accessible filters.