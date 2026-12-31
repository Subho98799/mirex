# MIREX — System Architecture

Product: **Mirex** (`mirex.vfinite.com`) · Parent: **VFinite** (`vfinite.com`)
Status: Gate 5 complete (all gates passed) · Last updated: 2026-12-29

---

## 1. Business boundaries & non-negotiable invariants

| Invariant | How it is enforced |
| --- | --- |
| **Zero cashback custody / zero escrow** | No Mirex table or endpoint receives, holds, routes, or settles buyer refunds. Orders record off-platform payout metadata (`payout_method`, `payout_ref`, `paid_at`). Mirex's only money movement is the SaaS usage invoice to the mediator (`billing_periods`, `billing_ledger_entries`, default 400 paise/deal). |
| **Strict multi-mediator anti-poaching** | Every tenant-owned table carries `mediator_id`. JWT claims are issued server-side; `tenant_guard.py` derives `Principal` from the verified session + live DB lookups. Client-supplied `mediator_id` is never used for authorization. Cross-tenant reads/writes return the same generic `404 NOT_FOUND` as missing rows. Cross-mediator order-id / proof-hash signals are reduced to `{duplicate_in_tenant, cross_mediator_collision_detected, match_count_bucket}`. |
| **Storage separation** | Proof images are compressed in the browser (`imageCompress.ts` → WebP/JPEG, ≤ 1280px, ≤ 3 MiB), uploaded directly via short-lived presigned URL (R2 in production; guarded local double in dev/test), and verified server-side at commit (size, magic bytes, SHA-256). PostgreSQL stores only `object_key`, `mime_type`, `size_bytes`, `sha256_hex`. |
| **Two-step payout sync** | `POST /api/mediator/imports/dry-run` persists a diff with 7 match/conflict statuses; `POST /api/mediator/imports/{id}/apply` applies matched rows (and explicitly force-selected `amount_mismatch` rows only) in one DB transaction with audit logs + billing ledger entries. |
| **Immutable usage billing** | `billing_ledger_entries` are inserted in the same transaction as an order's `PAID` transition (`UNIQUE(mediator_id, order_id)`). A DB trigger blocks UPDATE/DELETE once `billing_period_id` is set and blocks core-field mutation even before attachment. `audit_logs` are append-only via trigger. |
| **Lock enforcement** | `mediators.lock_state` ∈ `none | grace_warning | soft_locked | hard_locked`. Soft-lock (423 `BILLING_SOFT_LOCKED`) blocks campaign creation, slot decisions, and seller CSV exports. Hard-lock (423 `BILLING_HARD_LOCKED`) blocks all mediator write/import/export mutations. Reads (billing summary, queue, follow-ups, receipts) remain available. Admin changes are audited. |
| **No fake completeness** | No TODO stubs in business paths; auth never bypassed; production config guard rejects dev OTP mode, local storage, insecure cookies, weak secrets, and missing SMS. Verification results are recorded from real command runs in `docs/AUDIT_REPORT.md`. |

---

## 2. Runtime topology

```text
                        ┌─────────────────────────────────────────────┐
                        │  Browser (desktop 1440×900 / mobile 390×844)│
                        │  Next.js 15 App Router (apps/web)           │
                        │  Buyer Portal · Mediator Desk · Admin       │
                        └───────────────┬─────────────────────────────┘
                                        │ HTTPS JSON + HttpOnly cookie
                                        │ (credentials: include)
                                        ▼
                        ┌─────────────────────────────────────────────┐
                        │  FastAPI (apps/api, Python 3.11+)           │
                        │  auth.py · tenant_guard.py · services/      │
                        │  state_machine.py · csv_sanitizer.py        │
                        └───────┬───────────────────────┬─────────────┘
                                │ psycopg3 (parameterized SQL) │ presigned PUT/GET
                                ▼                       ▼
                ┌───────────────────────────┐   ┌──────────────────────────────┐
                │ PostgreSQL (Neon in prod; │   │ Cloudflare R2 / S3-compat.   │
                │ embedded PG18 locally)    │   │ proofs/{mediator}/{order}/…  │
                │ 18 tables + 2 triggers    │   │ (LocalDevStorage in dev/test)│
                └───────────────────────────┘   └──────────────────────────────┘

  Off-platform: Mediator ──(UPI / bank rail)──▶ Buyer refund. Mirex never touches these funds.
```

- **Auth transport:** API sets `mirex_session` HttpOnly cookie (`SameSite=Lax`, `Secure` in production) and returns the same JWT for Bearer clients. Every authenticated request resolves the principal from the cookie or `Authorization: Bearer` header.
- **CORS:** explicit allowlist from `WEB_ORIGIN` (comma-separated). Local dev additionally allows `http://localhost:3000` / `http://127.0.0.1:3000`.
- **No server-side sessions table:** tokens are stateless JWTs, but every request revalidates the mediator user (`is_active`), mediator (`status='active'`), buyer, or admin against PostgreSQL so suspension/deactivation takes effect immediately.

---

## 3. Monorepo components

| Path | Responsibility |
| --- | --- |
| `apps/api/app/` | FastAPI app, config, DB helpers, security primitives, storage adapters, state machine, sanitizer, routers, services, worker. |
| `apps/web/src/` | App Router pages, design tokens, API client, client-side image compression, CSV download, shared UI primitives. |
| `packages/contracts/` | `src/types.ts` (shared TS types mirroring API payloads) + `openapi.json` (exported from FastAPI). |
| `infra/migrations/` | Canonical up/down DDL. `infra/schema.sql` mirrors the up migration. |
| `infra/seed/seed_demo.py` | Deterministic demo dataset used by local dev and E2E. |
| `infra/dev/` | Embedded Postgres helper (`db_server.py`) and Playwright orchestrator (`run_e2e.py`). |
| `tests/security/` | Runtime red-team PoCs (IDOR, CSV injection, upload validation). |
| `tests/e2e/` | Playwright suite run against live API + web at both viewports. |

---

## 4. Data model

18 tables (`infra/migrations/001_init_mirex.sql`):

1. `mediators` — tenant root; `invite_code`, `rate_paise_per_deal` (default 400), `billing_grace_days` (default 7), `lock_state`.
2. `mediator_users` — staff accounts (`owner | verifier | payout_ops`), Argon2id `password_hash`.
3. `platform_admins` — VFinite platform operators.
4. `buyers` — OTP-authenticated buyers (`phone_e164 UNIQUE`).
5. `buyer_mediator_memberships` — invite-gated buyer↔mediator join table.
6. `sellers` — tenant-owned sellers (`UNIQUE(mediator_id, code)`).
7. `campaigns` — slot inventory with `CHECK (remaining_slots >= 0 AND remaining_slots <= total_slots)`.
8. `slot_requests` — buyer requests + mediator decision fields.
9. `orders` — lifecycle, pricing, payout fields, `version` optimistic lock, `UNIQUE(mediator_id, normalized_order_id)`, `CHECK (status <> 'PAID' OR paid_at IS NOT NULL)`.
10. `order_proofs` — metadata + `sha256_hex` (64 hex check) + MIME allowlist + 3 MiB size check. No binary/base64 columns.
11. `appeals` — `open | under_review | resolved | rejected`, plus `prior_order_status` (restores the pre-appeal state when rejected).
12. `sheet_imports` — dry-run/import header + counts.
13. `sheet_import_rows` — per-row normalized match key, parsed values, 7-value `match_status`, conflict reason, applied order, force-override flag.
14. `billing_periods` — immutable invoice snapshots (`UNIQUE(mediator_id, period_start, period_end)`).
15. `billing_ledger_entries` — per-deal usage ledger, `UNIQUE(mediator_id, order_id)`.
16. `audit_logs` — append-only, `source` ∈ `portal | sheet_sync | SHEET_SYNC | billing_job | admin`; `SHEET_SYNC` is used for sheet actions to match the invariant wording.
17. `otp_challenges` — hashed OTP (HMAC-SHA256 + pepper), expiry, attempts, consumed timestamp.
18. `idempotency_keys` — `(actor_key, endpoint, idempotency_key)` → request hash + stored status/response JSON.

**Triggers / immutability**
- `trg_audit_logs_immutable`: any UPDATE/DELETE on `audit_logs` raises.
- `trg_billing_ledger_immutable`: DELETE always raises; UPDATE raises once `billing_period_id IS NOT NULL`; before attachment only `billing_period_id` may be set from NULL (core fields immutable).

**Concurrency**
- Order mutations accept `expected_version` (optimistic lock, `409 VERSION_CONFLICT`) or an `Idempotency-Key` header (replay-safe). `require_version_or_idempotency()` returns `428 PRECONDITION_REQUIRED` when both are missing.
- Slot approval atomically decrements `campaigns.remaining_slots` only when `remaining_slots > 0` inside the same transaction as the status transition.
- Sheet apply and billing entries run in one transaction per request; `idempotency_keys` is written in that same transaction so a retry can never double-apply.

---

## 5. Auth, OTP, RBAC & tenancy

- **Buyer OTP:** `POST /api/auth/buyer/otp/request` normalizes to E.164, enforces phone-level limit (5 per 15 min from DB) and IP sliding-window limit, stores HMAC-SHA256 `code_hash` with expiry and max attempts. In dev/test (`OTP_DEV_MODE=true`, never allowed in production) the response includes `dev_otp` and `DevOtpSender` is a no-op. In production `WebhookOtpSender` POSTs to `SMS_WEBHOOK_URL`.
- **Staff:** Argon2id (`argon2-cffi`) password hashes; login attempts rate-limited in-memory per IP+email, reset on success.
- **JWT:** HS256, `typ=access`, `iat/exp/jti`, role-specific claims. Cookie helper sets `HttpOnly`, `SameSite=Lax`, `Secure` in production.
- **Mediator permissions** (`services/tenant_guard.py`):
  - `owner`: all.
  - `verifier`: campaigns.read, slots.decide, proofs.review, orders.write, exports.read, followups.read.
  - `payout_ops`: campaigns.read, orders.write, imports.write, exports.read, billing.read, followups.read.
- **Tenant scoping:** every mediator query filters by `principal.mediator_id`; buyer queries filter by `principal.buyer_id`; buyer catalog additionally requires membership or an existing slot request with that mediator. Cross-tenant and missing IDs both return identical `404 {"detail":{"code":"NOT_FOUND","message":"<Entity> not found"}}`.

---

## 6. Proof upload & storage adapter

1. Browser validates MIME (`image/jpeg|png|webp`) and compresses via Canvas (`imageCompress.ts`): max dimension 1280px, tries WebP qualities then JPEG fallback, enforces 3 MiB cap.
2. `POST /api/proofs/presign` validates order ownership, workflow state, stage, declared MIME/size, generates a server-side key `proofs/{mediator_id}/{order_id}/{stage}/{uuid}.{ext}`, and returns a short-lived presigned PUT URL + required headers.
3. Client PUTs bytes directly. Local dev double (`PUT /api/storage/local/{key}`) verifies HMAC signature, expiry, bound MIME, Content-Type, size cap, and magic bytes; R2 receives the PUT directly.
4. `POST /api/proofs/commit` re-checks order ownership/version/state, `object_key` prefix ownership, stored object existence, exact size, magic bytes, and full SHA-256 against the stored object. It then inserts `order_proofs` (pending), advances the order status if required, writes an audit entry, and returns aggregated dedup flags.
5. Preview URLs are short-lived signed GETs (`GET /api/storage/local/...` in dev; R2 presigned GET in prod). Downloads use `Content-Disposition: inline` and `X-Content-Type-Options: nosniff`.

**Adapter selection (`storage_r2.py`)**
- `STORAGE_BACKEND=local` → `LocalDevStorage` (refuses to instantiate if `APP_ENV=production`).
- `STORAGE_BACKEND=r2` → `R2Storage` via boto3 S3v4 presigning; fails fast with a clear error if credentials/bucket/endpoint are missing.

---

## 7. Deduplication & anti-poaching signals

`services/dedup_service.py` exposes only:
```json
{ "duplicate_in_tenant": false, "cross_mediator_collision_detected": true, "match_count_bucket": "0" }
```
- Order ID normalization: trim, drop leading spreadsheet apostrophe, remove whitespace, uppercase, max 128 chars, allow `A-Z0-9._/#:+-`.
- `order_dedup_flags` / `proof_dedup_flags` aggregate with SQL `COUNT FILTER` + `BOOL_OR(mediator_id <> current)` — no competitor names, IDs, buyer PII, or raw hashes leak.
- Mediator queue computes an aggregated bundle flag (order-id collision OR any proof-hash collision).
- Admin `/api/admin/alerts` returns only anonymized aggregate alerts (`alert_ref`, `alert_type`, `tenant_count_bucket`, `match_count_bucket`, `first_seen`).

---

## 8. Sheet-to-portal payout sync

`services/sheet_sync_service.py`:

- **Inputs:** multipart CSV/TSV upload or JSON pasted rows; UTF-8; ≤ 1 MB / 2000 rows.
- **Parser:** delimiter detection (tab/comma/semicolon/pipe), header aliases (`order_id`, `paid_date`/`date`, `amount` INR or `amount_paise`, `upi_ref`/`utr`/`payout_ref`). Dates accept ISO, `DD/MM/YYYY`, `DD-MM-YYYY`, `DD.MM.YYYY`, `YYYY/MM/DD`; future dates (Asia/Kolkata today) are invalid.
- **Evaluation priority:** `formula_injection` (any cell starting with `= + - @ \t \r`, also leading-space variants) → missing/invalid order ID (`unknown_order`) → `duplicate_in_file` → `invalid_date` → invalid/missing amount (`amount_mismatch`) → `unknown_order` → `already_paid` → amount ≠ expected refund (`amount_mismatch`) → `matched`.
- **Dry-run** persists `sheet_imports` + `sheet_import_rows` and returns row-level diff data (never mutates orders).
- **Apply** (transactional, `FOR UPDATE`):
  - applies `matched` rows; also applies `amount_mismatch` rows explicitly listed in `force_override_row_ids`; never applies `formula_injection`, `invalid_date`, `unknown_order`, `already_paid`, or `duplicate_in_file`.
  - requires a parsed `paid_date` (DB `CHECK` also enforces `PAID ⇒ paid_at`).
  - sets `status='PAID'`, `paid_at`, `payout_method='SHEET_SYNC'`, `payout_ref` (or `SHEET-{import}-{row}` fallback), increments `version`, inserts an immutable billing ledger entry (idempotent on conflict), writes per-order + import-level audit logs with `source='SHEET_SYNC'` and before/after JSON, updates row `applied_order_id`/`force_override`, and marks the import `applied`.
  - Re-applying the same idempotency key replays the stored response; a new key against an applied import returns `409 IMPORT_ALREADY_APPLIED`.
  - Sheet sync is the authoritative payout reconciliation path, so it may complete any matched non-PAID order that already has a `normalized_order_id`; the generic portal transition endpoint still enforces the strict linear state machine.

---

## 9. Billing & lock enforcement

- `billing_ledger_entries` insert happens atomically with every `PAID` transition (portal manual payout, sheet apply, transition endpoint).
- **Live counter:** `GET /api/mediator/billing/summary` computes `COUNT/SUM` of ledger rows with `billing_period_id IS NULL`; the mediator layout pins this counter in the left rail (and mobile topbar) and refreshes on navigation + mutations.
- **Invoice generation:** admin picks explicit dates or defaults to prior calendar month (IST); locks mediator row, selects unbilled entries in window `FOR UPDATE`, refuses if none (`409 NO_UNBILLED_DEALS`) or duplicate period (`409 PERIOD_ALREADY_INVOICED`), creates `billing_periods` (`invoiced`, `due_at = period_end + 7 days`), attaches entries, writes audit (`source='billing_job'`).
- **Grace → lock:** summary returns `grace_until = due_at + grace_days`, `days_overdue`, `in_grace`. Admin can set any lock state (`none`, `grace_warning`, `soft_locked`, `hard_locked`) with a reason, audited. The worker (`python -m app.workers.due_queue_job --advance-locks`) auto-advances `invoiced → grace_warning → soft_locked → hard_locked` (hard = grace end + 14 days) and logs `actor_type='system'`, `source='billing_job'`.
- **Enforcement matrix:**

| Action | grace_warning | soft_locked | hard_locked |
| --- | --- | --- | --- |
| Create/patch campaign | allowed | `423 BILLING_SOFT_LOCKED` | `423 BILLING_HARD_LOCKED` |
| Decide slot request | allowed | `423 BILLING_SOFT_LOCKED` | `423 BILLING_HARD_LOCKED` |
| Seller CSV export | allowed | `423 BILLING_SOFT_LOCKED` | `423 BILLING_HARD_LOCKED` |
| Sheet import dry-run/apply | allowed | allowed | `423 BILLING_HARD_LOCKED` |
| Proof review / order transition / appeal resolve | allowed | allowed | `423 BILLING_HARD_LOCKED` |
| Billing summary / queue / follow-ups / receipts | allowed | allowed | allowed |

---

## 10. Frontend architecture

- **Next.js 15 App Router** + React 19 + Tailwind CSS 3.4 + local `@fontsource` Plus Jakarta Sans / Caveat / JetBrains Mono (no runtime font fetch).
- **Design tokens** in `apps/web/src/styles/tokens.css`: warm editorial "festival poster meets ledger" system — `#FFFBF0` cream paper canvas, `#FFFFFF` surface, `#111111` ink borders + hard offset shadows, cobalt `#1A73E8` / coral `#EA4335` / sunflower `#FBBC05` / leaf `#34A853` accents, sticker status pills. No purple gradients, no backdrop blur/glassmorphism, no 24px+ large-surface radii, no emoji UI icons; all money/count/IDs use tabular monospace numerals. E2E test 4 asserts computed body color `rgb(255, 251, 240)`, zero `backdrop-filter`, and zero large-radius cards.
- **Shared primitives:** `LedgerTable` (keyboard-accessible `/` search shortcut, sortable columns, skeleton rows matching row height, empty state, inline error banner), `StatusPill`, `SlideDrawer`, `MetricStrip`, `ProofRail`, `DiffTable`, `CsvAction`.
- **Portals:**
  - Buyer: `/login`, `/join/[inviteCode]`, `/deals` (catalog + request-slot drawer + invite join), `/orders` (hairline metric strip + ledger + CSV), `/orders/[id]` (pricing breakdown, `ProofRail`, compressed uploader, submit-order form, appeal drawer + appeal proof, PAID readout).
  - Mediator: `/mediator` layout (236px fixed rail on desktop, horizontal nav on mobile, pinned unbilled counter + lock banner) + `/mediator` overview, `/campaigns` (slot decisions + create campaign), `/queue` (split-pane inspector, dedup badges, proof review, appeal resolution, mark-paid drawer), `/followups` (bucket filters, copy message, `wa.me` deep link), `/import` (file/paste → diff-first preview → force-override selection → explicit apply → history), `/exports` (filters + CSV), `/billing` (unbilled entries + invoices + lock state).
  - Admin: `/admin` layout + `/admin` overview, `/admin/mediators` (provision, rate/grace/status editor, lock controls), `/admin/billing` (invoice generator + mark paid), `/admin/alerts` (anonymized collision alerts + audit viewer).
- **Client API:** `lib/api.ts` wraps fetch with `credentials: 'include'`, automatic `Idempotency-Key` on mutations, typed responses from `packages/contracts`, and consistent `ApiError` parsing.

---

## 11. Local & E2E toolchain

- **Embedded PostgreSQL:** `embedded-postgres==18.6.3` wheels bundle PostgreSQL 18.6 inside `.venv`; data dirs are project-local (`.pgdata/pytest`, `.pgdata/e2e`, `.pgdata/dev`). No C: drive downloads. Docker/`psql` are not required.
- **One-command E2E (`infra/dev/run_e2e.py`):** starts embedded PG, applies migrations, seeds, builds web if needed, starts API on 8000 and `next start` on `E2E_WEB_PORT` (default **3100**), runs Playwright with system Chrome (`channel: "chrome"`, no browser download), tears everything down.
- **Why 3100:** the dev machine had an unrelated Next.js app already listening on 3000 during verification; the harness is port-configurable so it never kills another project's process. Production/dev defaults remain 3000.
- **Reset safety:** Playwright `beforeEach` runs `seed_demo.py --reset --no-migrate` against `DATABASE_URL`, so every test and both viewport projects start from identical seeded state.

---

## 12. Production deployment & runbook

1. Provision Neon Postgres; run `infra/migrations/001_init_mirex.sql` (or use your migration runner with `001_init_mirex.down.sql` for rollback).
2. Create R2 bucket (private) + API token scoped to it; configure CORS on the bucket to allow `PUT`/`GET` from `https://mirex.vfinite.com` with `Content-Type` header.
3. Configure SMS gateway webhook adapter that accepts `POST {phone, message, sender_id}` and optional `Authorization: Bearer <SMS_API_KEY>`.
4. Set all production env vars (see `.env.example` / `docs/HANDOFF.md`); start API (`uvicorn app.main:app --host 0.0.0.0 --port 8000`) and web (`npm run build && npm run start`).
5. Create the first platform admin directly in Postgres with an Argon2id hash generated by `app.security.hash_password` (do not run the demo seed in production).
6. Schedule:
   - `python -m app.workers.due_queue_job --advance-locks --json` (daily; prints follow-up queues + advances locks).
   - Invoice generation monthly via admin console or `POST /api/admin/billing/generate-invoice`.
7. Health: `GET /api/health` returns DB/storage status; logs go to stdout (uvicorn).
