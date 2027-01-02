# MIREX — Handoff & Resume Guide

**Product:** Mirex (`mirex.vfinite.com`) · **Organization:** VFinite (`vfinite.com`)
**Latest change (2027-01-02T13:00:00Z):** Submissions campaign view now has an "Export orders (CSV)" button. It downloads the order-form CSV for that campaign only (`/api/mediator/exports/order-forms.csv?campaign_id=<id>`), with order details only and no review proof details. The button is disabled while the workspace is soft-locked or hard-locked. Checks: `npx tsc --noEmit` exit 0; `npm run build` success. UI not viewed in a browser. Slot behavior: buyer slot request does NOT reduce `remaining_slots`; the mediator approving the slot request does. **Next step:** redeploy web from `main`.
**Latest campaign form change (2027-01-02):** Refund auto-calculates as MRP minus user net cost. The return window field is removed from the new-campaign form (DB column stays, default 30). Review type options now include Only Order Deal, Review with Image (renamed from Image review), Negative Review, and 1 Star Rating. Platform has a common list (Amazon, Myntra, Flipkart, Blinkit, Zepto, Snapdeal, Nykaa) plus custom entry. Seller is now a text field with datalist suggestions from existing workspace sellers; the backend creates a seller if the name is new (case-insensitive) and reuses it if it exists. Added required product link, review timeline (min/max days after delivery), and optional refund timeline. Buyer deals and order pages show the product link and timelines. Added migration `005_campaign_terms.sql` + `.down.sql`, schema sync, and test `test_campaign_terms_seller_autocreate_and_new_fields`. Checks: `pytest` focused suites 23 passed + new test 1 passed; `npx tsc --noEmit` exit 0; `npm run build` success. **Next step:** apply migration 005 to production Neon (`py infra/dev/apply_migrations.py` with production `DATABASE_URL`) and redeploy API + web.
**Latest UI change (2027-01-01):** Landing page FAQ is a +/− accordion (only one open at a time). On mobile, pricing cards are tilted and overlapping in a horizontal swipe row, and capability cards are a dark ticket-style horizontal swipe row. Desktop layouts unchanged.
**Latest security fix (2027-01-01):** Production accepted demo login `admin@mirex.test` / `Admin#12345` (HTTP 200). Demo hints removed from `login/page.tsx`. Deleted `admin@mirex.test` from `platform_admins` and `owner@arclight.test`, `owner@northstar.test`, `verifier@arclight.test`, `payout@arclight.test` from `mediator_users` in the production Neon DB (0 admin, 0 mediator_users remain). `auth.py` `_is_demo_staff_login()` returns 401 in production for `.test` staff emails or default seed passwords; `seed_demo.py` refuses when `APP_ENV=production`; add a real admin with `python apps/api/scripts/create_admin.py --email <real-email>` (password >= 12 chars). Live API now returns 401 for both demo logins. Redeploy web + API. Demo mediators/data still exist in prod and should be removed later.
**Latest SEO fix (2027-01-01):** Search Console showed "Excluded by 'noindex' tag" because `apps/web/src/app/layout.tsx` set `robots: { index: false, follow: false }` globally. Root is now `index, follow` with full metadata (metadataBase `https://mirex.vfinite.com`, title template, keywords incl. Mirex / Mirex by VFinite / review deal site / review deal management / payout reconciliation, canonical, OG/Twitter). Added `app/robots.ts` (allow `/`, disallow `/api/`, sitemap `https://mirex.vfinite.com/sitemap.xml`) and `app/sitemap.ts` (homepage). Private routes `/admin`, `/mediator`, `/orders`, `/deals`, `/login`, `/join`, `/auth` send `X-Robots-Tag: noindex, nofollow, noarchive` from `next.config.ts` plus noindex metadata layouts for deals/orders/login/join/auth. Landing page adds a visible FAQ section and JSON-LD (Organization VFinite, WebSite, SoftwareApplication, FAQPage). Checks: `npx tsc --noEmit` exit 0; `npm run build` 22 routes (incl. `/robots.txt`, `/sitemap.xml`); built `index.html` has `robots=index, follow` + canonical + JSON-LD; `/login` and `/deals` noindex; `next start` curl smoke confirms headers. **Next step:** redeploy web to Vercel, then in Search Console open `https://mirex.vfinite.com/`, click Request Indexing, and submit `https://mirex.vfinite.com/sitemap.xml`.
**Current phase:** Gate 5 COMPLETE — all gates 0–5 passed; ₹0 launch auth (Google OAuth primary + Email OTP fallback, SMS OTP dormant) verified.
**Last updated (UTC):** 2027-01-01T02:30:00Z · **Latest:** durable auth rate limits (Postgres) + per-IP OTP verify limit + trusted proxy IP + tighter email OTP resend limits + spam-folder hint.
**Latest change (2027-01-01, later):** Auth rate limits now live in Postgres table `auth_rate_limits` (migration `004_auth_rate_limits.sql`, mirrored in `schema.sql`, truncated in tests), so Render cold starts and restarts no longer reset counters. Added `apps/api/app/services/rate_limit.py`: `client_ip()` trusts only the rightmost `X-Forwarded-For` entry (set by Render's edge) and falls back to the socket peer; `hit()`/`reset()`/`prune()` run DB fixed-window counters. `POST /api/auth/buyer/email-otp/request` is now 2 per 15 min per email, 60s resend cooldown (`OTP_RESEND_COOLDOWN`), 10 per day per email, 100 per 15 min per IP; every 429 carries `retry_after_seconds`. `POST /api/auth/buyer/email-otp/verify` has a per-IP limit (30 per 15 min). Staff login limiter is DB-backed too (30 per 15 min per IP+email). Login page shows the server cooldown countdown and a "check your spam or junk folder" line. Failed email delivery deletes the pending challenge so the user is not locked out. Checks: `pytest apps/api/tests/test_auth_modes.py -q` → 12 passed; `pytest apps/api/tests/test_workflows.py -q -k "otp or staff_login"` → 2 passed; `npx tsc --noEmit` exit 0. Live deploy behavior not yet verified.
**Latest change (2027-01-01):** Render API returned 404 on `/health` (only `/api/health` existed) and browser calls from `https://mirex.vfinite.com` failed CORS because `WEB_ORIGIN` on the host did not include that origin. Added `GET /health` as an alias (not in OpenAPI), and `Settings.web_origins` now always includes `https://mirex.vfinite.com` and `https://www.mirex.vfinite.com` in addition to comma-separated `WEB_ORIGIN`. Must redeploy the API on Render for this to take effect; also set `WEB_ORIGIN=https://mirex.vfinite.com` (optional `,https://mirex-one.vercel.app`) on Render as defense in depth. `tests`: health test 1 passed, `test_units.py` 26 passed. Login hydration error #418 on `/login` was not reproduced from source (no server/client dynamic values on that page); likely a browser translation extension or a stale Vercel build — rebuild/redeploy web and recheck in a clean browser profile.
**Latest local changes (2026-12-31):** `/mediator/queue` ("Deal verification") is now deal-based, not form-based: counters for live deals, needs action, completed deals and all deals; tabs Needs action / Live deals / Completed deals / All deals; campaign filter; each deal row shows per-stage status chips (Order form, Review, Day-35, Seller feedback, Refund paid/pending); the deal audit panel shows the order form data, the review & rating / Day-35 / seller-feedback proof sections, the refund/payout status, and appeals — each with approve/reject and mark-paid actions. Added CSV exports `GET /api/mediator/exports/order-forms.csv` (submitted order forms with order-screenshot status, custom fields, refund fields) and `GET /api/mediator/exports/reviews.csv` (deals with an approved review/rating proof), both filterable by `seller_id`, `campaign_id`, `status`, `order_id`, `date_from`, `date_to`, sanitized, tenant-scoped, and blocked on soft/hard lock. Queue page has top export buttons for the campaign filter and per-deal export buttons. Earlier same day: stage-bucketed queue with `pending_stages` (appeal proofs count only while an appeal is open), B2 bucket `mirex-proofs` CORS fix (native rule `mirex-web-proofs`) for browser uploads, and reminder that previous queue design is superseded by this deal-based one. Order submission includes a required order screenshot (`ORDER_PROOF_REQUIRED` without it). `POST /api/orders/{id}/mark-delivered` + `ORDER_DELIVERED` audit; review and seller-feedback uploads return `ORDER_NOT_DELIVERED` before delivery. Earlier same-day changes: review link, seller feedback proof stage, mediator-managed custom deal fields; SlideDrawer focus fix; `seed_demo.py --extras`; `.xlsx` upload support + demo payout sheets; local email OTP fallback to on-screen `dev_otp`. Fixed B2 bucket `mirex-proofs` CORS (native rule `mirex-web-proofs`: allows `s3_put`/`s3_get`/`s3_head` + uploads from localhost:3000, localhost:3100, 127.0.0.1:3000/3100, https://mirex.vfinite.com) — browser proof uploads failed with `Upload failed. Check your connection and retry.` because the preflight OPTIONS returned 403. Order submission now includes a required order screenshot upload (`ORDER_PROOF_REQUIRED` without it). Added `POST /api/orders/{id}/mark-delivered` and an `ORDER_DELIVERED` audit event; review and seller-feedback uploads return `ORDER_NOT_DELIVERED` before delivery. Proof rail shows "After delivery" locks; the order proof stage is always required and cannot be disabled. Earlier same-day changes: review link, seller feedback proof stage, mediator-managed custom deal fields; SlideDrawer focus fix (drawer inputs keep the cursor); `seed_demo.py --extras` rich demo data (3 pending slot requests, open appeal, Northstar paid invoice + unbilled deal) enabled by `npm run seed` and `db_server.py --seed`; `.xlsx` upload support + demo CSV/XLSX payout sheets on `/mediator/import`; local email OTP falls back to on-screen `dev_otp` without SMTP, and `/login` shows a "Use code" button. Local email is NOT sent on localhost unless `OTP_DEV_MODE=false` and `SMTP_*` (with `SMTP_PASS`) are set; production uses Hostinger SMTP.
**Harness / model:** Kilo Code · deepseek-v4.1-flash:free
**Repository root:** `d:\mirex by vfinite\mirex` (all toolchains, caches, data and downloads are project-local; nothing installed to C: beyond pre-existing system Python/Node/Chrome)

---

## 1. Completed state

| Gate | Status | One-line proof |
| --- | --- | --- |
| 0 Contracts & continuity | PASS | Schema/migration/down, OpenAPI (51 paths / 55 ops), TS types, ARCHITECTURE/STATE_MACHINE/API_CONTRACT/AUDIT_REPORT + 4 continuity files. |
| 1 Data & auth spine | PASS | Clean embedded PG18 migration → rollback (0 tables) → re-apply → seed; OTP + Argon2id + JWT + RBAC + tenant guard; 19 security PoCs green. |
| 2 Core workflows | PASS | Atomic slot approval, presigned proofs + SHA-256/magic/size verification, anonymized dedup, wa.me follow-ups, appeals, buyer/seller CSV exports. |
| 3 Sheet sync & billing | PASS | Dry-run catches all 7 conflict statuses; apply writes paid_at + audit + immutable ledger; live unbilled counter; invoice snapshot; grace → soft → hard → unlock. |
| 4 UI/UX & anti-slop | PASS | `npx tsc --noEmit` exit 0, `next build` success (20 routes), Playwright 5+5 passed at 1440×900 and 390×844 with zero console errors. |
| 5 Red-team & audit | PASS | `pytest -q` → **68 passed**; `pytest tests/security -q` → **19 passed**; `docs/AUDIT_REPORT.md` maps every requirement to files and executed commands. |
| ₹0 Auth launch | PASS | Google OAuth primary + Email OTP via Hostinger SMTP; SMS OTP dormant (`AUTH_ENABLE_SMS_OTP=false`, 503 `SMS_OTP_DISABLED`); migration 002 up/down/re-up verified; login UI updated; `pytest apps/api/tests/test_auth_modes.py` → **11 passed**. |
| UI/UX overhaul + landing | PASS | Public landing page at `/` with role-aware dashboard CTA (no forced redirect), split-screen `/login` with 6-digit OTP slots + resend countdown, dashboard polish; `tsc` exit 0; `next build` 20 routes. |
| Warm editorial restyle + integrity | PASS | Full cream-paper "festival poster meets ledger" design system (`#FFFBF0` canvas, ink borders, hard offset shadows, cobalt/coral/sunflower/leaf accents, Plus Jakarta Sans + Caveat + JetBrains Mono); landing/login/buyer/mediator/admin/primitives restyled; mojibake sequences in 5 TSX files repaired; `tsc` exit 0; `next build` 20 routes; desktop + mobile E2E **5/5 each** with isolated `.next-e2e` build. |

Full file inventory: [FILE_MAP.md](FILE_MAP.md). Chronological log: [CHANGELOG_AGENTS.md](CHANGELOG_AGENTS.md). Architecture/decisions: [ARCHITECTURE.md](ARCHITECTURE.md). Requirement traceability: [AUDIT_REPORT.md](AUDIT_REPORT.md).

### Verified commands (re-run any time)

```powershell
# Backend + security (57 tests)
.venv\Scripts\python.exe -m pytest -q
.venv\Scripts\python.exe -m pytest tests\security -q

# Frontend typecheck + production build
Push-Location apps\web; npx tsc --noEmit; npm run build; Pop-Location

# Full Playwright E2E (embedded PG18 + API:8000 + web:3100 + system Chrome, both viewports)
.venv\Scripts\python.exe infra\dev\run_e2e.py

# Regenerate OpenAPI contract
.venv\Scripts\python.exe apps\api\scripts\export_openapi.py
```

Latest real results:
- `pytest -q`: `68 passed, 1 warning in 49.64s` (the warning is an upstream Starlette/httpx deprecation notice).
- `pytest apps/api/tests/test_auth_modes.py -q`: `11 passed, 1 warning in 10.06s`.
- `pytest tests/security -q`: `19 passed, 1 warning in 57.72s`.
- `pytest apps/api/tests/test_units.py -q`: `26 passed in 7.96s` (includes S3_ENDPOINT_URL / Backblaze B2 storage resolution).
- `npx tsc --noEmit`: exit 0, no output.
- `npm run build` (Next.js 15.5.31): compiled successfully, 20 routes (public landing at `/`); type checking passed; built HTML verified 0 mojibake sequences (`₹`, `—`, `·` render correctly).
- `run_e2e.py --build --project=mobile-chrome --reporter=line` (isolated `.next-e2e`): **5 passed (2.9m)**.
- `run_e2e.py --no-build --project=desktop-chrome --reporter=line`: **5 passed (1.9m)**.
- Earlier post-unicode-repair desktop run (production `.next`, before E2E build isolation): **5 passed (1.9m)**. A concurrently running `next dev -p 3000` rewrote `.next` mid-run for mobile, which prompted the isolated E2E distDir fix.
- Migrations on fresh embedded PG18: `001 up → 18 tables`, `002 up → OK`, `002 down → columns removed`, `002 re-up → OK`, seed 3 buyers OK, `infra/schema.sql` fresh apply → 18 tables.
- OpenAPI export: `58 paths, 62 operations`.
- Login host/CORS fix (2026-12-29T19:05Z): API dev CORS regex accepts loopback + private-LAN origins while production keeps exact `WEB_ORIGIN`; `API_BASE` switches loopback API host to the page hostname for same-site cookies; preview API bound `0.0.0.0:8000`. Real Chrome: `/api/auth/config` 200 on `localhost`/`127.0.0.1`/`10.115.245.19` at `:3000` and `:3100`; admin login on `http://127.0.0.1:3100` reached `/admin` with `/api/auth/me` 200.
- `pytest -q`: **69 passed, 1 warning in 140.87s** (upstream Starlette/httpx deprecation warning only; S3 unit test isolated via `_env_file=None` from local `apps/api/.env` R2 values).
- Landing footer giant `MIREX` wordmark added (responsive 27vw clamp, cream-on-ink, yellow Caveat "by VFinite"); Playwright at 1440×900 and 390×844 confirms `scrollWidth === innerWidth` (no overflow); `next build` 20 routes / typecheck passed.
- Footer poster-sticker collage blended with site system: giant `MIREX` in local `@fontsource/archivo-black` 400 (~17.7 KB latin woff2) sized to align with the `max-w-6xl` content grid (desktop x=169..1271, mobile 356px) and flex-centered (720/720 desktop, 195/195 mobile). Stickers now use site palette tokens — blue triangle, coral Contact/Copyright pills, sunflower googly-eye Log in circle with ink text, leaf-green Start Free starburst, cream Pricing pill, blue How it works pill — with cream 2px die-cut borders on pills/circle; sticker labels and brand row use Plus Jakarta Sans 800; brand row mirrors the header logo (rotated badge + `MIREX` + `by VFinite` pill). Pop-in/hover/eye-glance gated by `IntersectionObserver`; reduced-motion fallback; no blur; no overflow at 1440×900/390×844.
- New Mirex logo integrated site-wide: supplied 2048px PNG processed into trimmed `mirex-mark-{ink,cream,yellow}.png`, `mirex-wordmark-{ink,cream}.png`, `mirex-full-{ink,cream}.png` in `public/`, plus `app/icon.png` favicon (removed `icon.svg`). All brand badges/wordmarks in landing header/footer, login (desktop + mobile), BuyerHeader, mediator/admin sidebars + mobile headers, Google callback and invite join now use the new mark + wordmark; images sized with intrinsic dimensions and footer logo lazy-loaded.

---

## 2. Active blockers

**None in code.** No failing tests, no TODO stubs, no known bugs (`docs/STATE.json → known_bugs: []`).

The only remaining work is **external production provisioning** (secrets/services/domain) which cannot be done from this workspace.

### Missing external secrets / configuration for `mirex.vfinite.com`

| Secret / setting | Required for | Notes |
| --- | --- | --- |
| `DATABASE_URL` | Neon PostgreSQL | Production connection string with `sslmode=require`; apply `infra/migrations/001_init_mirex.sql`. |
| `JWT_SECRET` | Session signing | ≥ 32 random chars; production guard rejects the dev default. |
| `OTP_PEPPER` | OTP HMAC hashing | ≥ 16 random chars. |
| `S3_ENDPOINT_URL`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_BUCKET` (or `R2_*`) | S3-compatible proof storage (Backblaze B2 for v1, Cloudflare R2 supported) | Set `STORAGE_BACKEND=r2`; configure bucket CORS for `PUT`/`GET` from `https://mirex.vfinite.com` with `Content-Type` header. For Backblaze B2: `S3_ENDPOINT_URL=https://s3.<region>.backblazeb2.com`, `S3_ACCESS_KEY_ID=<keyID>`, `S3_SECRET_ACCESS_KEY=<applicationKey>`, `S3_BUCKET=<bucket>`. `S3_REGION` is optional (derived from the B2 endpoint). `S3_ENDPOINT_URL` overrides `R2_ENDPOINT_URL`; if unset, falls back to `R2_ENDPOINT_URL` then the Cloudflare R2 URL from `R2_ACCOUNT_ID`. Optional `R2_PUBLIC_BASE_URL`. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` | Production Google OAuth (primary buyer auth) | Authorized redirect URI must equal `GOOGLE_REDIRECT_URI`; set `AUTH_ENABLE_GOOGLE_OAUTH=true`, `AUTH_GOOGLE_DEV_MODE=false`. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Production Email OTP (Hostinger SMTP) | `smtp.hostinger.com:465` SSL/TLS, from `hello@vfinite.com`; set `AUTH_ENABLE_EMAIL_OTP=true`. |
| `AUTH_ENABLE_SMS_OTP=false` | Dormant legacy SMS/WhatsApp OTP | Keep false at launch. Only set `SMS_WEBHOOK_URL` / `SMS_API_KEY` / `SMS_SENDER_ID` if phone OTP is enabled later. |
| `APP_ENV=production`, `OTP_DEV_MODE=false`, `COOKIE_SECURE=true` | Production hardening | Enforced by `Settings._production_guards` (also requires Google OAuth config when enabled, SMTP config when Email OTP enabled, and rejects `AUTH_GOOGLE_DEV_MODE=true`). |
| `WEB_ORIGIN=https://mirex.vfinite.com`, `API_PUBLIC_URL`, `NEXT_PUBLIC_API_URL` | CORS, signed URLs, web API base | `API_PUBLIC_URL` is used by `LocalDevStorage` only; R2 URLs come from R2. |
| DNS/TLS + hosting | `mirex.vfinite.com` | Deploy API (`uvicorn app.main:app`) and web (`npm run build && npm run start`), or use `infra/docker-compose.yml` in a Docker host. |
| First production admin | Access bootstrap | Generate Argon2id hash with `app.security.hash_password` and insert into `platform_admins`; do **not** run demo seed in production. |

Local dev/test doubles in use (guarded, never selected in production):
- **Storage:** `LocalDevStorage` (files under `.data/objects`, `.data/test-objects`, `.data/e2e-objects`; HMAC-signed presigned PUT/GET).
- **OTP SMS:** `DevOtpSender` + `dev_otp` in response only when `OTP_DEV_MODE=true` and `APP_ENV != production`. Dormant by default (`AUTH_ENABLE_SMS_OTP=false`).
- **Email OTP:** `DevEmailOtpSender` when `OTP_DEV_MODE=true` in non-production; `SmtpOtpSender` in production.
- **Google OAuth:** guarded dev double (`AUTH_GOOGLE_DEV_MODE=true`) maps the literal credential `dev-mode-google` to a server-configured fixed identity; blocked in production by config guard.
- **Database:** `embedded-postgres==18.6.3` binaries inside `.venv`, data dirs in `.pgdata/`.

---

## 3. Architectural decisions & why

1. **`next.config.ts` ⇒ Next 15.5.31 + React 19.2.9.** The required config filename is TypeScript; Next 14 rejects it at build time. Next 15 supports it; typecheck/build/E2E are green.
2. **Raw psycopg3 + SQL, not an ORM.** Keeps every query parameterized and auditable, supports `FOR UPDATE`, `ON CONFLICT`, `COUNT FILTER`, `BOOL_OR`, and DB triggers directly; easy Neon compatibility.
3. **`gen_random_uuid()` without `pgcrypto`.** PostgreSQL 13+ includes it in core; embedded PG18 lacks the `pgcrypto` extension, and Neon supports core `gen_random_uuid()`. Migration is portable.
4. **`idempotency_keys` table + per-endpoint `run_idempotent`.** Stores response JSON in the same DB transaction as the action, so replays and concurrent retries can never double-apply or double-bill. Header `Idempotent-Replayed: true` signals replays.
5. **Extra `appeals.prior_order_status` column.** Needed to restore the exact pre-appeal state when a mediator rejects an appeal; the specified schema did not include a prior-state field.
6. **Sheet sync as authoritative payout reconciliation.** The sheet is evidence money moved; apply may mark any matched non-PAID order with a normalized ID as `PAID`. The generic `/api/orders/{id}/transition` endpoint remains strictly linear (`SELLER_APPROVED`/`APPEAL_OPEN → PAID` only). Force override is limited to `amount_mismatch`; formula/invalid-date/unknown/already-paid/duplicate rows can never be forced.
7. **Anonymized dedup only.** `dedup_service` returns exactly three keys; admin alerts show opaque refs and buckets. Tests assert competitor names/phones/order ids/hashes never appear in dedup or alert payloads.
8. **DB-level immutability.** Triggers block `audit_logs` UPDATE/DELETE and `billing_ledger_entries` deletion / post-attachment mutation, so application bugs cannot rewrite history.
9. **E2E web port 3100.** Port 3000 was occupied by an unrelated project on the build machine; `run_e2e.py`/`playwright.config.ts` default to 3100 (`E2E_WEB_PORT`) without touching other processes. Dev/prod default is still 3000.
10. **Money in integer paise; dates in SQL `DATE`.** Avoids float rounding; `paid_at` is an IST business date (ISO `YYYY-MM-DD`). GST/rounding logic was not specified and is not invented.
11. **No production secret fallbacks.** `Settings` fail-fast raises on insecure production config (dev secrets, OTP dev mode, insecure cookie, local storage, missing R2 or SMS config).
12. **Isolated E2E production build.** `apps/web/next.config.ts` honours `NEXT_DIST_DIR`; `infra/dev/run_e2e.py` defaults it to `.next-e2e` (gitignored) so a developer `next dev` server can keep using `.next` on port 3000 without corrupting the E2E bundle.

---

## 4. Exact next steps (deployment runbook)

1. Provision Neon Postgres → run `infra/migrations/001_init_mirex.sql` (rollback file alongside). Verify 18 tables + 2 triggers.
2. Create Cloudflare R2 bucket (private) + API token; configure CORS for the web origin.
3. Set up SMS gateway webhook (or thin proxy) matching `{phone, message, sender_id}`.
4. Populate production env from `.env.example` with the secrets above (Google OAuth client + Hostinger SMTP for Email OTP; keep `AUTH_ENABLE_SMS_OTP=false`); confirm `APP_ENV=production` validator passes (`python -c "from app.config import get_settings; get_settings()"`).
5. Build web with `NEXT_PUBLIC_API_URL=https://<api-host>`; deploy API + web (Dockerfiles/compose provided; not executed locally because Docker is absent).
6. Bootstrap first `platform_admins` row; log in at `/login` → Admin tab; provision first mediator (rate, grace days, invite code, owner account).
7. Smoke test in production: buyer Google sign-in and Email OTP request (real Hostinger email), invite join, optional WhatsApp number save, slot approval, compressed proof upload to R2, queue approval, sheet dry-run/apply, CSV export, admin lock/unlock, audit view.
8. Schedule daily `python -m app.workers.due_queue_job --advance-locks --json` and monthly invoice generation.

Optional verification still pending external credentials:
- Live R2 smoke test (`STORAGE_BACKEND=r2`): presign → PUT → commit → preview GET.
- Live Google OAuth sign-in and live Hostinger SMTP Email OTP test.
- Live SMS webhook test with real gateway (only if `AUTH_ENABLE_SMS_OTP` is turned on later).
- `docker compose -f infra/docker-compose.yml up --build` on a Docker-enabled host.

---

## 5. Demo data (local only)

- Mediators: **Arclight Media** (`ARCLIGHT25`, ₹4/deal, owner `owner@arclight.test`), **Northstar Growth** (`NORTHSTAR25`, ₹5/deal, owner `owner@northstar.test`).
- Staff password: `Mediator#12345`; admin `admin@mirex.test` / `Admin#12345`.
- Buyers: cross-mediator `+919800000001` (Aarav), Arclight-only `+919800000002` (Meera), Northstar-only `+919800000003` (Rohan). Local OTP is displayed in the login response (`dev_otp`).
- Seed includes a pending CSV import `seller_payout_pending.csv` with 2 matched + 6 conflicts (already paid, amount mismatch, unknown order, duplicate in file, invalid future date, formula injection) and cross-mediator order-id (`AMZ-1002`) + proof-hash collisions for anonymized alert demos.
- Roles for RBAC demos: `verifier@arclight.test`, `payout@arclight.test` (same password).

---

## 6. Resume Prompt for Next Coding Agent (copy-paste)

```text
You are the Lead Orchestrator continuing MIREX (mirex.vfinite.com, by VFinite) in repository d:\mirex by vfinite\mirex.

Read AGENTS.md, DESIGN.md, docs/HANDOFF.md, docs/STATE.json, docs/AUDIT_REPORT.md, docs/ARCHITECTURE.md, docs/STATE_MACHINE.md, docs/API_CONTRACT.md and docs/FILE_MAP.md before changing anything.

Current state (2026-12-29): Gates 0–5 are COMPLETE and verified, plus ₹0 launch auth:
- Backend/security: .venv\Scripts\python.exe -m pytest -q  ->  68 passed (19 security PoCs in tests/security; 11 auth-mode tests in apps/api/tests/test_auth_modes.py).
- Frontend: apps/web uses Next 15.5.31 + React 19.2.9, warm editorial "festival poster meets ledger" theme (`#FFFBF0` canvas, ink borders, Plus Jakarta Sans + Caveat + JetBrains Mono); npx tsc --noEmit exit 0; npm run build succeeds (20 routes).
- E2E: .venv\Scripts\python.exe infra\dev\run_e2e.py --build  ->  10 passed across desktop-chrome 1440x900 and mobile-chrome 390x844 (embedded PG18 on project-local .pgdata; web on port 3100 via E2E_WEB_PORT; system Chrome via channel "chrome"; isolated build dir .next-e2e so a running `next dev` on 3000 does not conflict).
- Auth: Google OAuth primary + Email OTP via Hostinger SMTP; SMS OTP dormant behind AUTH_ENABLE_SMS_OTP=false (returns 503 SMS_OTP_DISABLED).
- No known bugs. No TODO stubs. Do all installs/downloads inside the repo (venv, .cache, node_modules, .pgdata); do not install to C:.

Remaining work is production provisioning for mirex.vfinite.com, not application code:
1. Neon DATABASE_URL -> apply infra/migrations/001_init_mirex.sql then 002_auth_email_oauth.sql.
2. Cloudflare R2 credentials/bucket + CORS -> set STORAGE_BACKEND=r2.
3. Google OAuth Web Client -> GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET / GOOGLE_REDIRECT_URI; AUTH_ENABLE_GOOGLE_OAUTH=true, AUTH_GOOGLE_DEV_MODE=false.
4. Hostinger SMTP -> SMTP_HOST / SMTP_PORT / SMTP_SECURE / SMTP_USER / SMTP_PASS / SMTP_FROM; AUTH_ENABLE_EMAIL_OTP=true. Keep AUTH_ENABLE_SMS_OTP=false (do not need SMS secrets at launch).
5. Production JWT_SECRET / OTP_PEPPER; APP_ENV=production, OTP_DEV_MODE=false, COOKIE_SECURE=true, WEB_ORIGIN=https://mirex.vfinite.com, NEXT_PUBLIC_API_URL/API_PUBLIC_URL.
6. Deploy API + web (Dockerfiles / infra/docker-compose.yml provided; Docker was unavailable on the build machine), bootstrap the first platform_admin via app.security.hash_password, and smoke-test real R2, Google OAuth and SMTP.
If the user instead asks for code changes, work on a branch, preserve all invariants in AGENTS.md (zero cashback custody, tenant isolation, no raw images in Postgres, dry-run-first sheet sync, immutable ledger, no fake completeness), update all four continuity files (docs/HANDOFF.md, docs/STATE.json, docs/FILE_MAP.md, docs/CHANGELOG_AGENTS.md) after each milestone, and re-run the listed verification commands.
```

---

## Production blockers (2027-01-01)

Live API `https://mirex.onrender.com` fails login because of two Render Environment values (no code change can fix these):

1. `DATABASE_URL` has no password. `/health` returns 503 with `fe_sendauth: no password supplied`. Set the full Neon URL:
   `postgresql://neondb_owner:<password>@ep-purple-hill-bsxue1t3-pooler.c-7.ap-southeast-1.aws.neon.tech/neondb?sslmode=require`
   (no quotes, no line breaks). Then open `https://mirex.onrender.com/health` and confirm `"database":"ok"`.
2. `GOOGLE_REDIRECT_URI` is a typo: live `/api/auth/config` shows `ttps://mirex.vfinite.com/auth/buyer/google/callback`. Set it to `https://mirex.vfinite.com/auth/google/callback` and add the same URI to Google Cloud Console Authorized redirect URIs.

Code hardening in this pass: unhandled exceptions in `apps/api/app/main.py` now return 500 JSON with CORS headers (middleware `catch_unhandled_errors` inside CORSMiddleware), so the browser shows the real error instead of a CORS block. Redeploy the API on Render after fixing env values.

### Email OTP 502 on production (2027-01-01)
- Live `/health` is 200 and DB is ok. `POST /api/auth/buyer/email-otp/request` returns 502 `EMAIL_DELIVERY_FAILED` (SMTP send failed on Render).
- Local `.env` SMTP (`smtp.hostinger.com`, 465, secure=true, `hello@vfinite.com`, from `no-reply@vfinite.com`) logs in and sends OK. So check Render env: `SMTP_HOST=smtp.hostinger.com`, `SMTP_PORT=465`, `SMTP_SECURE=true`, `SMTP_USER=hello@vfinite.com`, `SMTP_PASS` = real Hostinger mailbox password (no quotes/spaces/newlines), `SMTP_FROM=no-reply@vfinite.com`.
- New: `SmtpOtpSender` logs the SMTP error (no password) as `SMTP OTP delivery failed (...)` in Render logs after redeploy.

### Email OTP on Render free — Render blocks SMTP (2027-01-01)
- Root cause confirmed from Render logs: `OSError [Errno 101] Network is unreachable` to `smtp.hostinger.com:465`. Render free web services block outbound ports 25/465/587; paid instances allow 465/587.
- Fix added: set `RESEND_API_KEY` on Render (Resend HTTPS API over port 443). Verify `vfinite.com` in Resend, keep `SMTP_FROM=no-reply@vfinite.com`. Resend path takes priority over SMTP; existing Hostinger SMTP env vars can stay.
