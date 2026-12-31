# MIREX — Requirements Audit Report (Gate 5)

Product: **Mirex** (`mirex.vfinite.com`) · Organization: **VFinite** (`vfinite.com`)
Audit date: **2026-12-29** · Environment: Windows 11, Python 3.13.0 (`.venv`), Node v22.14.0, npm 11.3.0, system Chrome, embedded PostgreSQL 18.6 (project-local via `embedded-postgres==18.6.3`).
Harness: Claude Code (model `deepseek-v4.1-flash:free`), acting through the AGENTS.md sub-agent tracks.

> Every command and output below was executed in this repository on the audit date. No test result is fabricated. Known deviations and untested external integrations are listed in §7.

---

## 1. Gate summary

| Gate | Status | Evidence |
| --- | --- | --- |
| **Gate 0 — Contracts & Continuity** | **PASS** | `AGENTS.md`, `DESIGN.md`, `infra/migrations/001_init_mirex.sql`, `infra/schema.sql`, `docs/STATE_MACHINE.md`, `docs/API_CONTRACT.md`, `packages/contracts/openapi.json` (51 paths / 55 ops), `packages/contracts/src/types.ts`, all 4 continuity files + `ARCHITECTURE.md` present. |
| **Gate 1 — Data & Auth Spine** | **PASS** | Clean migration + rollback + re-apply + seed verified on embedded Postgres (`UP 18 tables | DOWN 0`); OTP + Argon2id + JWT + RBAC + tenant guard tests pass; 19 security PoCs pass. |
| **Gate 2 — Core Workflows** | **PASS** | Slot approval with atomic decrement, presigned proof upload + SHA-256/magic/size verification, dedup flags, Due-Today `wa.me` follow-ups, appeals, buyer/seller CSV exports verified by API tests and Playwright. |
| **Gate 3 — Sheet Sync & Billing** | **PASS** | Dry-run catches all 7 statuses incl. formula injection; apply updates `paid_at`, audit logs, ledger; unbilled counter updates; grace → soft → hard → unlock verified via API + E2E + UI. |
| **Gate 4 — UI/UX & Anti-Slop** | **PASS** | `tsc --noEmit` exit 0; `next build` compiled all routes; Playwright **8 passed** across `desktop-chrome` (1440×900) and `mobile-chrome` (390×844) with zero console/page errors, no horizontal overflow, computed-style anti-slop assertions. |
| **Gate 5 — Red-Team & Final Audit** | **PASS** | `pytest tests/security -q` → **19 passed**; full suite → **57 passed**; this report maps requirements to files and commands. |

---

## 2. Executed verification commands & real outputs

### 2.1 Full backend + security suite
```text
$ .venv\Scripts\python.exe -m pytest -q
.........................................................                [100%]
=============================== warnings summary ===============================
tests/security/test_csv_formula_injection.py::test_buyer_export_sanitizes_malicious_order_and_campaign_cells
  ... StarletteDeprecationWarning: Using `httpx` with `starlette.testclient` is deprecated; install `httpx2` instead.
=========================== 57 passed, 1 warning in 114.33s (0:01:54) ===========================
```
- 38 unit/integration tests in `apps/api/tests/` (`test_units.py`, `test_workflows.py`) + 19 security tests in `tests/security/`.
- The single warning is an upstream Starlette/httpx deprecation notice; no failures.

### 2.2 Security PoC suite (dedicated)
```text
$ .venv\Scripts\python.exe -m pytest tests/security -q
...................                                                      [100%]
19 passed, 1 warning in 60.18s (0:01:00)
```

### 2.3 Migration, rollback, re-apply & seed on clean embedded PostgreSQL
Script executed against `.pgdata/verify` (fresh cluster):
```text
UP tables: 18 | DOWN tables: 0
SEED: {'mediators': {'arclight': '917d16d2-...', 'northstar': 'd991ff21-...'},
       'invite_codes': {'arclight': 'ARCLIGHT25', 'northstar': 'NORTHSTAR25'},
       'pending_import_summary': {'matched': 2, 'already_paid': 1, 'amount_mismatch': 1,
                                  'unknown_order': 1, 'duplicate_in_file': 1,
                                  'invalid_date': 1, 'formula_injection': 1}}
  mediators: 2
  sellers: 3
  campaigns: 6
  buyers: 3
  orders: 8
  order_proofs: 5
  sheet_imports: 1
  sheet_import_rows: 8
  billing_ledger_entries: 3
  audit_logs: 2
```
`001_init_mirex.sql` creates 18 tables (the 17 specified + `idempotency_keys`); `001_init_mirex.down.sql` drops everything cleanly (0 tables); re-applying the up migration and seeding succeeds.

### 2.4 OpenAPI contract export
```text
$ .venv\Scripts\python.exe apps\api\scripts\export_openapi.py
Wrote D:\mirex by vfinite\mirex\packages\contracts\openapi.json (51 paths, 55 operations)
```

### 2.5 Frontend typecheck & production build
```text
$ cd apps/web && npx tsc --noEmit
(no output; exit 0)

$ npm run build
   ▲ Next.js 15.5.31
 ✓ Compiled successfully
 ✓ Generating static pages (18/18)
Route (app)                                 Size  First Load JS
┌ ○ /_not-found                            993 B         104 kB
├ ○ /admin                                 2.21 kB         117 kB
├ ○ /admin/alerts                          3.82 kB         115 kB
├ ○ /admin/billing                         4.82 kB         115 kB
├ ○ /admin/mediators                       6.97 kB         115 kB
├ ○ /deals                                 5.37 kB         117 kB
├ ○ /icon.png                                0 B            0 B
├ ƒ /join/[inviteCode]                     2.38 kB         114 kB
├ ○ /login                                 6.92 kB         110 kB
├ ○ /mediator                              3.55 kB         118 kB
├ ○ /mediator/billing                      3.66 kB         114 kB
├ ○ /mediator/campaigns                    7.41 kB         115 kB
├ ○ /mediator/exports                      3.88 kB         115 kB
├ ○ /mediator/followups                   5.5 kB         113 kB
├ ○ /mediator/import                       6.37 kB         117 kB
├ ○ /mediator/queue                        7.63 kB         115 kB
├ ○ /orders                                4.32 kB         119 kB
└ ƒ /orders/[id]                           9.26 kB         121 kB
```

### 2.6 Playwright E2E — both viewports
```text
$ .venv\Scripts\python.exe infra\dev\run_e2e.py
Running 8 tests using 1 worker

  ok 1 [desktop-chrome] › full lifecycle: OTP login → invite join → slot → proofs → paid → unbilled → sheet sync → CSV exports (54.2s)
  ok 2 [desktop-chrome] › appeal flow + admin soft/hard lock → unlock with audit trail (51.4s)
  ok 3 [desktop-chrome] › follow-ups wa.me queue, import wizard, queue verification, and billing breakdown (17.2s)
  ok 4 [desktop-chrome] › admin invoice generator, anonymized alerts, buyer tenant isolation, anti-slop visual contract (18.2s)
  ok 5 [mobile-chrome] › full lifecycle: OTP login → invite join → slot → proofs → paid → unbilled → sheet sync → CSV exports (47.4s)
  ok 6 [mobile-chrome] › appeal flow + admin soft/hard lock → unlock with audit trail (48.9s)
  ok 7 [mobile-chrome] › follow-ups wa.me queue, import wizard, queue verification, and billing breakdown (17.2s)
  ok 8 [mobile-chrome] › admin invoice generator, anonymized alerts, buyer tenant isolation, anti-slop visual contract (17.5s)

  8 passed (4.6m)
[e2e] embedded Postgres ready at postgresql://postgres:@127.0.0.1:53034/postgres
[e2e] API healthy on http://127.0.0.1:8000
[e2e] Web healthy on http://127.0.0.1:3100
[e2e] running: D:\nodejs\node.EXE D:\mirex by vfinite\mirex\node_modules\@playwright\test\cli.js test
[e2e] Playwright exited with code 0
```
Projects: `desktop-chrome` uses system Chrome (`channel: "chrome"`) at **1440×900**; `mobile-chrome` at **390×844**. Each test resets the database via `seed_demo.py --reset` and asserts zero console errors / page errors, plus horizontal-overflow checks on key pages.

---

## 3. Requirement traceability — AGENTS.md invariants

| Requirement | Implementation | Verification |
| --- | --- | --- |
| Zero cashback custody / zero escrow | No refund-money tables/routes; `ARCHITECTURE.md §1`; `apps/api/app/routers/orders.py` (`payout_ref`, `payout_method`); `billing_service.py` bills only `rate_paise_per_deal` per completed deal; UI copy in `orders/[id]/page.tsx` and `mediator/billing/page.tsx`. | `test_full_order_lifecycle` asserts ledger amount = 400 paise; E2E confirms refund readout is mediator-marked, not Mirex-custodied. |
| Strict multi-mediator tenant isolation | `mediator_id` on every owned table; `services/tenant_guard.py` derives `Principal` from JWT + live DB; all queries parameterized + scoped; cross-tenant reads/writes return generic `404 NOT_FOUND`; buyer catalog membership gate in `routers/campaigns.py`. | `tests/security/test_idor_isolation.py` — **7 tests** (10+ scenarios), including full cross-tenant matrix, identical 404 body for foreign vs missing IDs, client-supplied `mediator_id` ignored, buyer-only endpoints 403. |
| Buyers see only joined mediators / own orders; no seller lists, less formulas, private notes | Buyer order select excludes `seller_id`/`notes` (`routers/orders.py BUYER_ORDER_SELECT`); catalog query excludes sellers; buyer detail proof URLs signed; invite preview hides sellers. | `test_buyer_order_idor_and_export_scope`, `test_buyer_catalog_invite_membership_isolation`, E2E test 4 (Northstar-only buyer cannot see Arclight campaigns). |
| Cross-mediator dedup anonymized/aggregated | `services/dedup_service.py` returns only `{duplicate_in_tenant, cross_mediator_collision_detected, match_count_bucket}`; admin alerts omit names/IDs/PII/hashes. | `test_cross_mediator_dedup_and_admin_alerts_are_anonymized`, `test_commit_dedup_response_is_aggregated_only`, `test_mediator_queue_and_anonymized_dedup`. |
| Storage separation (no raw images/PDF/base64 in Postgres) | `order_proofs` has only metadata + `sha256_hex`; no bytea columns; client compression `lib/imageCompress.ts` (WebP/JPEG, ≤1280px, ≤3 MiB); presigned upload + verification in `routers/proofs.py`, `storage_r2.py`. | `test_storage_separation_no_raw_image_bytes_in_postgres` (schema type check, no data:image, file sha matches DB); `test_presign_allowlist_and_limits`, `test_local_upload_endpoint_hardening`, `test_commit_verifies_object_hash_size_magic_and_prefix`. |
| Sheet sync two-step, match key `(mediator_id, normalized_order_id)`, all conflicts + formula injection, `paid_date` required, immutable audit | `services/sheet_sync_service.py`; DB `UNIQUE(mediator_id, normalized_order_id)`, `CHECK (status <> 'PAID' OR paid_at IS NOT NULL)`; `sheet_import_rows.match_status` CHECK for all 7 statuses; audit `source='SHEET_SYNC'`, before/after JSON; trigger blocks audit mutation. | `test_sheet_sync_apply_replay_and_force_override` (all 7 statuses, idempotent replay, 409 re-apply, force override only amount mismatch, formula never applied); `test_import_flags_formula_injection_and_never_applies`; E2E test 1. |
| Immutable unit billing & enforcement (unbilled counter, snapshot invoice, grace, soft/hard lock, admin audit) | `services/billing_service.py`; triggers on `billing_ledger_entries`; `tenant_guard.assert_mediator_unlocked`; layout pinned counter; admin controls. | `test_billing_invoice_immutability_locks_and_unlock` (invoice snapshot, duplicate period 409, DB trigger raises on update/delete ledger + audit, grace → soft → hard → unlock, 423 codes, audit count=4); `test_worker_auto_advances_lock_state`; E2E test 2. |
| No fake completeness | No TODO/FIXME in app code (grep below); no auth bypass; production config guard; all tests real. | `grep -rn "TODO\|FIXME\|NotImplemented" apps/api/app apps/web/src` → no matches (see §6). |

---

## 4. Requirement traceability — build prompt sections

### 4.1 Repository tree
All required paths exist. Additions (documented in `FILE_MAP.md`):
- `apps/api/app/errors.py`, `idempotency.py`, `services/sms_service.py`, `routers/followups.py`, `scripts/export_openapi.py`, `Dockerfile`, `tests/` (unit/workflows).
- `infra/migrations/001_init_mirex.down.sql`, `infra/schema.sql`, `infra/dev/db_server.py`, `run_e2e.py`, `Dockerfile`s, `apps/web/src/components/BuyerHeader.tsx`, `MediatorContext.tsx`, `lib/format.ts`, `hooks.ts`, `src/app/icon.png`, `public/mirex-{mark,wordmark,full}-*.png`, `public/.gitkeep`.
- `docs/` includes all required docs + continuity files.
- `next.config.ts` kept (required); Next was upgraded to 15.5.31 because Next 14 rejects TS config files (see §7).

### 4.2 Database schema
`infra/migrations/001_init_mirex.sql` (mirrored at `infra/schema.sql`):
- All 17 required tables with specified columns, FKs, CHECK constraints, indexes.
- `campaigns` CHECK `remaining_slots >= 0 AND remaining_slots <= total_slots`; `orders UNIQUE(mediator_id, normalized_order_id)` + `CHECK (status <> 'PAID' OR paid_at IS NOT NULL)`; `order_proofs` MIME allowlist + size ≤ 3,145,728 + 64-hex `sha256_hex`; `billing_ledger_entries UNIQUE(mediator_id, order_id)`; `audit_logs` CHECK sources.
- Added `idempotency_keys` (18th table) for replay-safe mutations; `appeals.prior_order_status` to restore pre-appeal status on rejection.
- Immutability triggers: `trg_audit_logs_immutable`, `trg_billing_ledger_immutable`.
- Neon compatibility: no `pgcrypto` extension needed (`gen_random_uuid()` is core in PG 13+; verified on PG 18.6).
- Rollback: `001_init_mirex.down.sql` verified (`DOWN tables: 0`).

### 4.3 Order state machine & idempotency
- `apps/api/app/state_machine.py` implements all states/transitions, `PAYABLE_STATES`, proof commit/approval helpers, `InvalidTransition`.
- `apps/api/app/idempotency.py`: `run_idempotent`, `require_version_or_idempotency`, request hashing, replay header.
- Every order mutation uses `expected_version` and/or `Idempotency-Key`; ledger insert is in the same transaction as `PAID`. Tests: `test_units.py` state machine tests, `test_full_order_lifecycle` (428, 409 VERSION_CONFLICT, 422 PAID_AT_REQUIRED, terminal PAID), `test_idempotency_replay_and_key_reuse`.

### 4.4 Backend API & security contracts
| Area | Endpoints / files | Tests |
| --- | --- | --- |
| Buyer OTP + staff login | `routers/auth.py`, `security.py`, `services/sms_service.py` | `test_otp_rate_limit_attempts_and_session` (attempts, single-use, HttpOnly cookie + Bearer, 429 phone limit, 401 replay), `test_staff_login_failures_and_invalid_tokens`, `test_production_config_guards_reject_dev_bypasses` |
| Anti-poaching tenant guard | `services/tenant_guard.py` | `test_idor_isolation.py` (7 tests) |
| Slot reservation atomicity | `routers/campaigns.py` | `test_slot_atomic_decrement_prevents_oversell` (1-slot campaign, second approval 409, rollback verified) |
| Presign + commit + dedup | `routers/proofs.py`, `storage_r2.py`, `dedup_service.py` | `test_upload_validation.py` (7 tests), `test_mediator_queue_and_anonymized_dedup` |
| Follow-up `wa.me` queue | `services/followup_service.py`, `routers/followups.py` | `test_followup_queue_and_wa_links` (due date filter, missing proof/UPI, wa.me URL, buckets, no private notes), E2E test 3 |
| Dry-run/apply sheet sync | `services/sheet_sync_service.py`, `routers/sheet_imports.py` | `test_sheet_sync_apply_replay_and_force_override`, CSV injection tests, E2E tests 1/3 |
| Buyer/seller CSV exports + sanitizer | `csv_sanitizer.py`, `routers/exports.py` | `test_csv_formula_injection.py` (5 tests incl. all 6 prefixes in buyer + mediator exports), `test_buyer_order_idor_and_export_scope`, E2E download assertions |
| Billing summary/invoice/locks | `services/billing_service.py`, `routers/billing.py`, `routers/admin.py`, `workers/due_queue_job.py` | `test_billing_invoice_immutability_locks_and_unlock`, `test_worker_auto_advances_lock_state`, `test_rbac_roles`, E2E test 2/4 |
| RBAC | `tenant_guard.MEDIATOR_PERMISSIONS` | `test_rbac_roles` (verifier/payout_ops restrictions) |

### 4.5 Frontend requirements (DESIGN.md enforced)
- Tokens: `apps/web/src/styles/tokens.css` (warm editorial: `#FFFBF0` canvas, `#FFFFFF` surface, `#111111` ink borders/hard shadows, cobalt/coral/sunflower/leaf accents, semantic sticker pills, Plus Jakarta Sans + Caveat + JetBrains Mono, `--rail-width: 236px`, `--topbar-height: 64px`).
- Primitives implemented: `LedgerTable.tsx` (loading skeleton matching row height, empty state, error banner, `/` search shortcut, sortable, keyboard rows), `StatusPill.tsx`, `SlideDrawer.tsx` (Escape close, focus management), `MetricStrip.tsx`, `ProofRail.tsx` (4-stage Order → Review → Day-35 No-Return → Paid, upload/re-upload), `DiffTable.tsx` (pinned formula/conflict warnings, force-override checkboxes), `CsvAction.tsx`.
- Buyer pages: `/login`, `/join/[inviteCode]`, `/deals`, `/orders`, `/orders/[id]` with OTP, invite join, catalog + Request Slot drawer, metric strip + ledger, pricing breakdown, ProofRail, client-side compression, appeal drawer, CSV export.
- Mediator pages: layout with 236px rail, pinned unbilled counter + lock banner; `/mediator`, `/campaigns`, `/queue` (split-pane inspector + dedup badges + review + appeal resolution + mark paid), `/followups` (bucket filters, copy, wa.me), `/import` (diff-first wizard, history), `/exports` (filters + disabled on lock), `/billing` (breakdown + invoices).
- Admin pages: `/admin`, `/admin/mediators` (provision, rate/grace/status editor, lock controls), `/admin/billing` (invoice generator, mark paid), `/admin/alerts` (anonymized alerts + audit viewer drawer).
- Anti-slop checks: E2E test 4 asserts computed body background `rgb(255, 251, 240)`, `backdrop-filter` count 0, no element with radius ≥ 24px and size > 120×80. No emoji icons; `lucide-react` strokeWidth 1.5 throughout. Local fonts via `@fontsource`; tabular numerals via `.tabular` / `font-mono` + `tabular-nums`.

### 4.6 Verification & audit deliverables
- Migrations + seed on clean Postgres: verified (§2.3).
- Security tests: verified (§2.2).
- Playwright E2E at 390×844 and 1440×900: verified (§2.6), covering OTP login → invite join → slot request/approval → order/review/final proofs → sheet dry-run & apply → PAID + paid_at → unbilled counter increment → buyer/seller CSV export → appeal → soft/hard lock → admin unlock.
- `docs/AUDIT_REPORT.md` (this file) + 4 continuity files updated.

---

## 5. Security red-team coverage detail

| PoC file | Tests | Key assertions |
| --- | --- | --- |
| `tests/security/test_idor_isolation.py` | 7 test functions (10+ scenarios) | Cross-buyer reads/writes 404; catalog membership gate; buyer cannot call mediator/admin APIs (403); mediator cross-tenant matrix (orders, transitions, proofs, URL, slot decisions, campaign patch, appeals, imports, exports, queue lists); client-supplied `mediator_id` ignored; dedup/admin alerts anonymized (no names/PII/IDs/hashes); identical 404 body for existing-other-tenant vs missing; suspension/deactivation invalidates sessions immediately. |
| `tests/security/test_csv_formula_injection.py` | 5 | All six prefixes `= + - @ \t \r` + leading-space variant neutralized; buyer export malicious campaign/reviewer/payout cells; mediator export malicious seller/buyer/notes/UPI cells; import dry-run flags and apply never pays formula rows even with force override; valid row still applies with safe ref; safe `Content-Disposition`/headers. |
| `tests/security/test_upload_validation.py` | 7 | Presign allowlist (rejects pdf/svg/html/gif/octet-stream), size cap 3,145,728 exact, invalid stage/state, cross-tenant 404; local PUT signature/expiry/MIME/Content-Type/magic/empty/oversize/traversal hardening; preview URL signing + inline safe headers; commit checks object-not-uploaded, bad SHA format, checksum mismatch, size mismatch, key prefix/traversal, magic mismatch, valid commit; dedup response exactly 3 keys; DB has no bytea/raw/base64 columns and stored file sha matches; cross-tenant commit 404. |

Additional replay/double-billing coverage: `test_idempotency_replay_and_key_reuse`, `test_sheet_sync_apply_replay_and_force_override` (replay does not duplicate ledger; fresh apply 409; formula override no-op), DB trigger tests in `test_billing_invoice_immutability_locks_and_unlock`.

---

## 6. Static hygiene checks

- `grep -rn "TODO\|FIXME\|NotImplemented" apps/api/app apps/web/src` → **no matches**.
- No raw image/base64 columns in schema; no `backdrop-filter` usage in source CSS/components.
- All SQL uses psycopg parameter placeholders (`%s`) except fixed clause assembly in exports (no user values interpolated). Verified in `routers/exports.py`, services, and tests.

---

## 7. Deviations, environment notes & untested external integrations

1. **PostgreSQL runtime:** No `psql`/Docker on this machine. Clean migrations/seed were executed on project-local **embedded PostgreSQL 18.6** (`embedded-postgres` wheel inside `.venv`, data in `.pgdata/`), not Neon. DDL is standard PostgreSQL and Neon-compatible (no extensions required). `infra/docker-compose.yml` + Dockerfiles are provided but were **not executed** here because Docker is unavailable.
2. **Next.js version:** `next.config.ts` (required by the spec) is only supported by Next 15+, so the web app uses **Next 15.5.31 + React 19.2.9** instead of Next 14/React 18. TypeScript strict typecheck and production build pass; all E2E flows pass.
3. **E2E web port:** Port 3000 was occupied by an unrelated local project during verification; `run_e2e.py` and `playwright.config.ts` default the E2E web server to **3100** (`E2E_WEB_PORT`, overridable). Dev/prod default remains 3000. No other process was terminated.
4. **R2 integration:** `R2Storage` is fully implemented with boto3 S3v4 presigned PUT/GET, HEAD, ranged/streaming SHA-256 and fail-fast credential validation, but live R2 was **not exercised** because no Cloudflare R2 credentials exist in this environment. All upload/commit/security tests ran against the guarded `LocalDevStorage` double; production rejects `STORAGE_BACKEND=local`.
5. **SMS adapter:** `WebhookOtpSender` POSTs `{phone, message, sender_id}` with optional bearer key; live gateway not tested (no secret). `DevOtpSender` + `dev_otp` response are active only in non-production dev/test and blocked by the production config guard.
6. **Billing timing:** `billing_periods.due_at = period_end + 7 days`; grace window = `due_at + billing_grace_days`; automatic hard-lock after grace end + 14 days (worker pass). Admin can override any state manually with audit.
7. **Sheet apply & state machine:** Sheet sync is treated as authoritative payout reconciliation and can mark any matched non-PAID order with a normalized order ID as `PAID`; the generic portal transition endpoint still enforces the strict linear state machine.
8. **Audit source casing:** Sheet actions write `audit_logs.source = 'SHEET_SYNC'` (matching AGENTS.md invariant wording); the CHECK also permits lowercase `sheet_sync`.
9. **Date type:** `orders.paid_at`, `ordered_at`, `delivered_at`, `return_due_at` are SQL `DATE` (IST business dates), matching "ISO/IST date" semantics.
10. **In-memory rate limiter:** Staff login rate limiting and the OTP IP window are per-process in-memory; OTP phone-level limits (5 / 15 min) and attempts are durable in PostgreSQL. For multi-worker production, put a shared gateway rate limit in front or swap the limiter for Redis (not required for single-instance correctness).
11. **No production secrets present:** see `docs/HANDOFF.md §Missing external secrets`. Nothing was deployed to `mirex.vfinite.com`.

---

## 8. Conclusion

All gates 0–5 are satisfied in this workspace. The application is functionally complete, tested against real PostgreSQL and a real browser at both required viewports, and guarded against dev shortcuts in production configuration. Remaining work is purely external provisioning (Neon, R2, SMS gateway, secrets, domain/TLS) and deployment, not application code.
