# MIREX — Agent Changelog (append-only)

Chronological log of sub-agent passes. Newest entries at the bottom. `harness_model` = Claude Code · `deepseek-v4.1-flash:free`.

---

## 2026-12-29T05:35:00Z — SUBAGENT-ARCH + SUBAGENT-OPS — Gate 0: Contracts & Continuity
- **Summary:** Initialized monorepo directory tree; wrote canonical PostgreSQL schema (18 tables, CHECK/FK/indexes, audit + billing immutability triggers), rollback migration, `.env.example`, `.gitignore`, `docker-compose.yml`, `README.md`, initial continuity files, `docs/STATE_MACHINE.md`, `docs/API_CONTRACT.md`, TypeScript contracts.
- **Files touched:** `infra/migrations/001_init_mirex.sql`, `infra/migrations/001_init_mirex.down.sql`, `infra/schema.sql`, `infra/docker-compose.yml`, `.env.example`, `.gitignore`, `packages/contracts/src/types.ts`, `packages/contracts/openapi.json`, `docs/ARCHITECTURE.md`, `docs/STATE_MACHINE.md`, `docs/API_CONTRACT.md`, `docs/HANDOFF.md`, `docs/STATE.json`, `docs/FILE_MAP.md`, `docs/CHANGELOG_AGENTS.md`.
- **Tests run:** schema smoke on project-local embedded PostgreSQL 18.6 (fixed `pgcrypto` unavailable by relying on core `gen_random_uuid()`); migration up OK.

## 2026-12-29T05:55:00Z — SUBAGENT-DATA + SUBAGENT-BE — Gate 1: Data & Auth Spine
- **Summary:** Implemented config with production fail-fast guards, psycopg3 DB helpers, Argon2id passwords, HMAC OTP, JWT cookie/Bearer auth, RBAC + tenant guard + audit writer, dedup service, SMS adapter (`DevOtpSender` / `WebhookOtpSender`), deterministic demo seed (2 mediators, 3 sellers, 6 campaigns, 3 buyers incl. cross-mediator, 8 orders, 5 proofs with cross-tenant hash collision, pending import covering all 7 conflict statuses).
- **Files touched:** `apps/api/pyproject.toml`, `apps/api/app/config.py`, `db.py`, `security.py`, `errors.py`, `idempotency.py`, `services/tenant_guard.py`, `services/dedup_service.py`, `services/sms_service.py`, `routers/auth.py`, `routers/mediators.py`, `infra/seed/seed_demo.py`.
- **Tests run:** initial pytest units/workflows run: 35 passed, 2 failed (billing test fixture UUID serialization + worker invoice period fixture); both fixed and re-run green; security suites added next.

## 2026-12-29T06:20:00Z — SUBAGENT-BE + SUBAGENT-FE — Gate 2: Core Workflows
- **Summary:** Implemented atomic slot decisions, order submit + strict state machine + optimistic/idempotency locks, presigned proof upload with R2 adapter + guarded local double, SHA-256/magic-byte/size verification, proof review, appeals, wa.me follow-up queue, streaming CSV exports with formula-injection sanitizer, queue dedup bundles. Built all shared UI primitives + Buyer Portal + Mediator Desk + Admin Console pages; local fontsource fonts; tokens.css per DESIGN.md.
- **Files touched:** `apps/api/app/state_machine.py`, `csv_sanitizer.py`, `storage_r2.py`, `routers/{campaigns,orders,proofs,appeals,exports,followups,billing}.py`, `services/{followup_service,billing_service,sheet_sync_service}.py`, `workers/due_queue_job.py`, `main.py`; `apps/web/src/lib/{api,format,hooks,imageCompress,csvDownload}.ts`, `apps/web/src/components/ui/{LedgerTable,StatusPill,SlideDrawer,MetricStrip,ProofRail,DiffTable,CsvAction}.tsx`, `BuyerHeader.tsx`, `MediatorContext.tsx`, `apps/web/src/app/**`.
- **Tests run:** `apps/api/tests/test_units.py`, `test_workflows.py`; fixed route ordering so `/api/buyer/orders/export.csv` is not shadowed by `/api/buyer/orders/{order_id}`; fixed seed proof object writes.

## 2026-12-29T06:45:00Z — SUBAGENT-BE + SUBAGENT-SEC — Gate 3: Sheet Sync, Billing & Locks
- **Summary:** Implemented/validated sheet dry-run/apply with force override only on amount_mismatch, idempotent replay, immutable ledger trigger, invoice snapshot generation, grace/soft/hard lock enforcement with 423 codes, admin lock/rate/grace controls, auto-advance worker. Added admin router endpoints and UI pages for mediators/billing/alerts.
- **Files touched:** `apps/api/app/services/sheet_sync_service.py`, `billing_service.py`, `routers/{sheet_imports,admin}.py`, `apps/web/src/app/admin/**`, `apps/web/src/app/mediator/{queue,import,exports,billing,followups}/page.tsx`.
- **Tests run:** `pytest tests/security -q` → **19 passed**; `pytest -q` → **56 passed** (before production-config guard test). Fixed `list_imports`/`get_import` to expose `import_id` alias after frontend E2E exposed a client crash.

## 2026-12-29T07:05:00Z — SUBAGENT-FE + SUBAGENT-QA — Gate 4: UI/UX, Build & Playwright E2E
- **Summary:** Upgraded web to Next 15.5.31 + React 19.2.9 to support required `next.config.ts`; built production bundle (18 routes); created Playwright config + one-command E2E harness with project-local embedded PG18 and system Chrome; wrote 4 E2E flows run at 1440×900 and 390×844. Fixed campaign create drawer seller default race (effect + placeholder option); configured E2E web port 3100 after port 3000 was found occupied by an unrelated local project.
- **Files touched:** `apps/web/package.json`, `apps/web/src/app/mediator/campaigns/page.tsx`, `apps/web/src/app/icon.svg`, `apps/web/public/.gitkeep`, `playwright.config.ts`, `package.json`, `infra/dev/run_e2e.py`, `tests/e2e/mirex_flows.spec.ts`.
- **Tests run:**
  - `npx tsc --noEmit` → exit 0.
  - `npm run build` → Next 15.5.31 compiled successfully, 18 routes.
  - `run_e2e.py --project=desktop-chrome` → initial run: 1 failed, 3 passed (import history `import_id` alias crash, campaign drawer seller-default race, currency expectation); after fixes: 4 passed on desktop.
  - `run_e2e.py` (both projects) → **8 passed (4.6m)**, zero console/page errors.

## 2026-12-29T07:12:00Z — SUBAGENT-SEC + SUBAGENT-QA + SUBAGENT-OPS — Gate 5: Red-Team, Contracts & Final Audit
- **Summary:** Re-ran full security and backend suites after adding production config guard test and migration-runner fix; verified clean migration → rollback → re-apply → seed; exported OpenAPI contract (51 paths / 55 operations); authored `docs/AUDIT_REPORT.md`, `docs/ARCHITECTURE.md`, `docs/HANDOFF.md`, `docs/STATE.json`, `docs/FILE_MAP.md`, `README.md`, Dockerfiles; synchronized continuity files.
- **Files touched:** `apps/api/app/db.py`, `apps/api/tests/test_units.py`, `apps/api/scripts/export_openapi.py`, `apps/api/pyproject.toml`, `apps/api/Dockerfile`, `apps/web/Dockerfile`, `infra/docker-compose.yml`, `packages/contracts/openapi.json`, `README.md`, `docs/*.md`, `docs/STATE.json`.
- **Tests run:**
  - `.venv\Scripts\python.exe -m pytest -q` → **57 passed, 1 warning in 114.33s**.
  - `.venv\Scripts\python.exe -m pytest tests/security -q` → **19 passed, 1 warning in 60.18s**.
  - Clean migration/rollback/seed verification → `UP tables: 18 | DOWN tables: 0`, seed counts OK.
  - `npx tsc --noEmit` → exit 0.
  - Playwright E2E (latest full run) → **8 passed (4.6m)**.
  - Static grep for `TODO|FIXME|NotImplemented` in app code → no matches.

## 2026-12-29T07:15:00Z — Final continuity sync
- **Summary:** Updated all four continuity files with final test outputs, missing external secrets, deviations, and copy-paste resume prompt. No code changes after last green runs.
- **Files touched:** `docs/HANDOFF.md`, `docs/STATE.json`, `docs/FILE_MAP.md`, `docs/CHANGELOG_AGENTS.md`.
- **Tests run:** none (documentation-only sync after the green runs above).

## 2026-12-29T09:30:00Z — SUBAGENT-ARCH + SUBAGENT-DATA + SUBAGENT-BE + SUBAGENT-FE + SUBAGENT-SEC + SUBAGENT-QA + SUBAGENT-OPS — ₹0 Launch Auth (Google OAuth + Email OTP; SMS dormant)
- **Summary:** Verified and completed the ₹0 auth launch work started in the prior session: Google OAuth (primary; server-side ID-token/code verification, match-or-create buyer by verified email, optional phone/whatsapp, same JWT/HttpOnly cookie and tenant isolation), Email OTP via Hostinger SMTP (`AUTH_ENABLE_EMAIL_OTP=true`, 6-digit HMAC code with `OTP_PEPPER`, 10-min expiry, max attempts, rate limits, HTML+plain email from `hello@vfinite.com`), and legacy SMS/WhatsApp OTP kept dormant behind `AUTH_ENABLE_SMS_OTP=false` with 503 `SMS_OTP_DISABLED`. Added migration `002_auth_email_oauth.sql` + down, updated `infra/schema.sql` mirror, updated `/login` UI (Google primary, Email OTP fallback, phone/SMS only when `sms_otp_enabled: true`), added buyer profile WhatsApp endpoint, regenerated OpenAPI contract (58 paths / 62 operations).
- **Fixes during verification:** `_buyer_payload` now returns buyer `id` as a string (was UUID object); two assertions in `test_auth_modes.py` compare against `str(existing["id"])`.
- **Files touched (this session):** `apps/api/app/routers/auth.py`, `apps/api/tests/test_auth_modes.py`, `infra/schema.sql`, `packages/contracts/openapi.json`, `docs/HANDOFF.md`, `docs/STATE.json`, `docs/FILE_MAP.md`, `docs/CHANGELOG_AGENTS.md`.
- **Files from prior session verified:** `apps/api/app/config.py`, `apps/api/app/security.py`, `apps/api/app/services/{google_oauth,email_service}.py`, `apps/api/app/routers/auth.py`, `infra/migrations/002_auth_email_oauth{,.down}.sql`, `apps/web/src/app/login/page.tsx`, `apps/web/src/app/auth/google/callback/page.tsx`, `apps/web/src/lib/api.ts`, `packages/contracts/src/types.ts`, `tests/helpers.py`, `tests/e2e/mirex_flows.spec.ts`, `infra/dev/run_e2e.py`, `.env.example`, `.gitignore`, `apps/api/pyproject.toml`.
- **Tests run:**
  - `.venv\Scripts\python.exe -m pytest -q apps/api/tests/test_auth_modes.py` → **11 passed**.
  - `.venv\Scripts\python.exe -m pytest -q` → **68 passed, 1 warning in 49.64s**.
  - `.venv\Scripts\python.exe -m pytest tests/security -q` → **19 passed, 1 warning in 57.72s**.
  - Migrations on fresh embedded PG: `UP 001 → 18 tables`, `UP 002 → OK`, `DOWN 002 → OK (google_sub/whatsapp_number removed)`, `RE-UP 002 → OK`, seed 3 buyers OK, `schema.sql` fresh apply → 18 tables.
  - `npx tsc --noEmit` → exit 0.
  - `npm run build` → compiled successfully, **19 routes** (includes `/auth/google/callback`).
  - `run_e2e.py --no-build` → **10 passed (4.6m)** (5 flows × desktop 1440×900 + mobile 390×844, incl. new ₹0 auth launch test).

## 2026-12-29T10:00:00Z — SUBAGENT-DATA + SUBAGENT-OPS — S3-compatible storage override (Backblaze B2)
- **Summary:** Added optional `S3_ENDPOINT_URL` support to `R2Storage`. Precedence: `S3_ENDPOINT_URL` → `R2_ENDPOINT_URL` → Cloudflare R2 URL from `R2_ACCOUNT_ID`. Added optional `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_BUCKET`, and `S3_REGION` aliases (S3_* takes precedence over R2_*), with region auto-derived from `s3.<region>.backblazeb2.com` hosts and default `auto` otherwise. Production guard now accepts either S3_* or R2_* credentials/bucket. Updated `.env.example` with a Backblaze B2 section.
- **Files touched:** `apps/api/app/config.py`, `apps/api/app/storage_r2.py`, `apps/api/tests/test_units.py`, `.env.example`, `docs/HANDOFF.md`, `docs/STATE.json`, `docs/FILE_MAP.md`, `docs/CHANGELOG_AGENTS.md`.
- **Tests run:** `.venv\Scripts\python.exe -m pytest -q apps/api/tests/test_units.py` → **26 passed** (new test covers R2 fallback, B2 endpoint/keyID/applicationKey resolution, region derivation/override, and B2 client construction).
