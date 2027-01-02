# MIREX — File Map

Every created/modified source file, its responsibility, key exported symbols/routes, and dependencies.
Generated/vendored directories (`.venv/`, `node_modules/`, `.next/`, `.cache/`, `.pgdata/`, `.data/`, `test-results/`, `playwright-report/`) are intentionally omitted.

Legend: **[NEW]** created for this build; **[SPEC]** path required by the build prompt; **[M]** modified/updated during verification.

---

## 1. Repository root

| File | Responsibility | Key contents / exports | Notes |
| --- | --- | --- | --- |
| `AGENTS.md` **[SPEC]** | Master constitution & sub-agent protocol | Business/legal invariants, gates, continuity protocol, security checklist | Provided; unchanged. |
| `DESIGN.md` **[SPEC][M]** | Anti-slop UI/UX specification | Warm editorial color tokens, typography, portal IA, required primitives | Updated to match the implemented festival-poster-on-paper system. |
| `README.md` **[NEW]** | Quick start, demo accounts, tests, production config | Setup/run/test commands, env notes | — |
| `.env.example` **[SPEC][M]** | Environment contract | DB, auth, OTP/SMS, S3_*/R2_* storage (Backblaze B2 example), billing, seed vars; added `API_PUBLIC_URL`, `SMS_*` | Copy to `.env`. |
| `.gitignore` **[NEW][M]** | Ignore local toolchains/data + secrets | `.venv`, `node_modules`, `.cache`, `.next`, `.next-e2e`, `.pgdata`, `.data`, test artifacts; ignores `.env`, `.env.*`, `apps/**/.env`, `apps/**/.env.*` but keeps `.env.example` | Verified `apps/api/.env` is ignored. |
| `package.json` **[NEW]** | Root Playwright/scripts manifest | scripts `e2e`, `e2e:desktop`, `e2e:mobile`, `db:serve`, `seed`, `api:dev`, `web:dev`, `test:api`; devDeps `@playwright/test`, TypeScript | Root `node_modules` holds Playwright only. |
| `playwright.config.ts` **[NEW]** | Playwright config | Projects `desktop-chrome` (1440×900) and `mobile-chrome` (390×844), `channel: "chrome"`, baseURL default `http://localhost:3100` (`E2E_WEB_PORT`), optional webServer when not managed by `run_e2e.py` | Uses system Chrome; no browser download. |
| `pytest.ini` **[NEW]** | Pytest config | `testpaths = tests apps/api/tests`, `pythonpath = . apps/api` | — |
| `conftest.py` **[NEW]** | Session/function pytest fixtures | Starts embedded Postgres (`.pgdata/pytest`) once, applies migrations, seeds fresh per test, resets limiters, provides `client`/`db`/`seeded` fixtures | Sets test env before app imports. |

---

## 2. Backend — `apps/api/`

### 2.1 Packaging & app core

| File | Responsibility | Key symbols / routes | Dependencies |
| --- | --- | --- | --- |
| `apps/api/pyproject.toml` **[SPEC][NEW]** | Backend package/deps | pinned FastAPI, uvicorn, psycopg3, pydantic-settings, PyJWT, argon2-cffi, boto3, httpx, pytest/dev + embedded-postgres | `pip install -e "apps/api[dev]"` |
| `apps/api/Dockerfile` **[NEW]** | API container image | python:3.12-slim, installs `pyproject.toml` + `app`, runs uvicorn on 8000 | Not executed locally (no Docker). |
| `apps/api/scripts/export_openapi.py` **[NEW]** | Export OpenAPI contract | imports `app.main.app`, writes `packages/contracts/openapi.json` | — |
| `apps/api/app/__init__.py` **[NEW]** | Package marker | — | — |
| `apps/api/app/main.py` **[SPEC][M]** | FastAPI application assembly | `app` (FastAPI), CORS allowlist + dev loopback/private-LAN origin regex, `GET /`, `GET /health` (alias, hidden from schema), `GET /api/health`, validation/invalid-transition handlers, router registration order (exports before orders), `/api/docs`, `/api/openapi.json` | config, db, all routers, state_machine |
| `apps/api/app/config.py` **[SPEC][M]** | Typed settings + production guards |   `Settings`, `get_settings()`, `REPO_ROOT`; storage resolution properties `storage_endpoint_url` (S3_ENDPOINT_URL > R2_ENDPOINT_URL > R2_ACCOUNT_ID URL), `storage_region` (S3_REGION > B2-derived > `auto`), `storage_access_key_id`/`storage_secret_access_key`/`storage_bucket` (S3_* > R2_*); auth provider flags (`AUTH_ENABLE_GOOGLE_OAUTH`, `AUTH_ENABLE_EMAIL_OTP`, `AUTH_ENABLE_SMS_OTP=false`), `GOOGLE_*`, `AUTH_GOOGLE_DEV_*`, `SMTP_*`, `SMS_*`; validates production secrets, OTP dev mode, cookie secure, R2, provider config presence, dev Google mode off; `web_origins` (WEB_ORIGIN comma list + always-allowed `https://mirex.vfinite.com`, `https://www.mirex.vfinite.com`), `local_storage_path` | pydantic-settings |
| `apps/api/app/db.py` **[SPEC]** | PostgreSQL helpers | `connect`, `get_db` (per-request connection), `db_connection`, `apply_migrations`, `apply_migration_file`, `reset_database`, `ALL_TABLES` | psycopg3 `dict_row` |
| `apps/api/app/security.py` **[SPEC][M]** | Auth primitives | `Principal`, `hash_password`/`verify_password` (Argon2id), `normalize_phone_e164`, `normalize_email`, `generate_otp`, `hash_otp`/`verify_otp` (HMAC-SHA256 + pepper), `create_access_token`/`decode_access_token` (HS256), `principal_from_claims`, `set_session_cookie`/`clear_session_cookie`, `SlidingWindowLimiter`, `login_limiter`, `otp_ip_limiter` | PyJWT, argon2-cffi, config |
| `apps/api/app/services/rate_limit.py` **[NEW]** | Durable auth rate limits + client IP | `client_ip`, `valid_ip`, `hit`, `reset`, `prune` (Postgres `auth_rate_limits`, trusts rightmost `X-Forwarded-For` when `TRUST_PROXY_HEADERS=true`) | psycopg, config, migration 004 |
| `apps/api/app/state_machine.py` **[SPEC]** | Order state machine | status constants, `ALLOWED_TRANSITIONS`, `PAYABLE_STATES`, `POST_ORDER_STATES`, `TERMINAL_STATES`, `InvalidTransition`, `can_transition`, `assert_transition`, `assert_payable`, `next_status_for_proof_commit`, `next_status_for_proof_approval` | — |
| `apps/api/app/csv_sanitizer.py` **[SPEC]** | Spreadsheet formula-injection defense | `FORMULA_PREFIXES`, `is_formula_injection`, `sanitize_cell`, `sanitize_row`, `rows_to_csv_bytes`, `iter_csv_bytes`, `safe_download_filename` | stdlib csv |
| `apps/api/app/storage_r2.py` **[SPEC][M]** | Proof object storage adapters (S3-compatible: Backblaze B2 / Cloudflare R2) | `ALLOWED_MIME_TYPES`, `StorageError`, `sniff_image_mime`, `validate_object_key`, `proof_object_key`, `StorageBackend`, `LocalDevStorage` (guarded dev double), `R2Storage` (boto3 S3v4 presign/head/range/sha; honours `S3_ENDPOINT_URL`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_BUCKET` with R2 fallbacks), `get_storage` | boto3, config |
| `apps/api/app/errors.py` **[NEW]** | Consistent API errors | `api_error(status, code, message, **extra)`, `not_found(entity)` (generic 404) | FastAPI HTTPException |
| `apps/api/app/idempotency.py` **[NEW]** | Idempotency + optimistic lock helper | `run_idempotent`, `require_version_or_idempotency`, `validate_idempotency_key`, `MAX_KEY_LEN`; stores/replays `idempotency_keys` in same transaction | psycopg, FastAPI JSONResponse |

### 2.2 Routers (`apps/api/app/routers/`)

| File | Responsibility | Routes (prefix as noted) | Key helpers |
| --- | --- | --- | --- |
| `auth.py` **[SPEC][M]** | Buyer auth (Google OAuth, Email OTP, dormant SMS OTP) + staff auth + profile + me/logout | `/api/auth`: `GET config`, `POST buyer/email-otp/request`, `POST buyer/email-otp/verify`, `GET google/start`, `GET buyer/google/callback`, `POST buyer/google`, `POST buyer/otp/request` (dormant, 503 `SMS_OTP_DISABLED`), `POST buyer/otp/verify` (dormant), `PATCH buyer/profile`, `POST mediator/login`, `POST admin/login`, `POST logout`, `GET me` | sets HttpOnly cookie; rate limits; `dev_otp` in non-prod dev mode; `_upsert_buyer_by_email` advisory-locked match/create by verified email/google_sub; `_buyer_payload` returns string `id` |
| `mediators.py` **[SPEC]** | Invite preview, buyer join, memberships, seller list | `GET /api/invites/{invite_code}`, `POST /api/buyer/join`, `GET /api/buyer/memberships`, `GET /api/mediator/sellers` | audit `BUYER_JOINED` |
| `campaigns.py` **[SPEC]** | Buyer catalog, mediator campaigns, slot requests & decisions | `GET /api/campaigns`, `GET/POST /api/mediator/campaigns`, `PATCH /api/mediator/campaigns/{id}`, `POST /api/slot-requests`, `GET /api/buyer/slot-requests`, `GET /api/mediator/slot-requests`, `POST /api/slot-requests/{id}/decide` | atomic `remaining_slots > 0` decrement; RBAC/locks |
| `orders.py` **[SPEC][M]** | Buyer/mediator order views, submit-order (requires order proof), mark-delivered, transition | `GET /api/buyer/orders`, `GET /api/buyer/orders/{id}`, `POST /api/orders/{id}/submit-order` (`ORDER_PROOF_REQUIRED` gate), `POST /api/orders/{id}/mark-delivered`, `POST /api/orders/{id}/transition`, `GET /api/mediator/orders`, `GET /api/mediator/orders/{id}` | `_order_snapshot`, `_proof_public`, `get_mediator_order_detail` (reused by queue, includes `is_delivered`); ledger insert on PAID |
| `proofs.py` **[SPEC][M]** | Presign/commit/review proofs, local storage PUT/GET, verification queue | `POST /api/proofs/presign`, `PUT/GET /api/storage/local/{object_key}`, `POST /api/proofs/commit`, `POST /api/proofs/{proof_id}/review`, `GET /api/mediator/queue`, `GET /api/mediator/proofs/{proof_id}/url` | SHA-256/magic/size/prefix checks; dedup flags; `review`/`seller_feedback` blocked pre-delivery with `ORDER_NOT_DELIVERED` |
| `appeals.py` **[SPEC]** | Buyer appeals + mediator resolution | `POST/GET /api/orders/{id}/appeals`, `GET /api/mediator/appeals`, `POST /api/mediator/appeals/{id}/resolve` | restores `prior_order_status` on reject |
| `sheet_imports.py` **[SPEC]** | Multipart/JSON dry-run, apply, history | `POST /api/mediator/imports/dry-run`, `POST /api/mediator/imports/{id}/apply`, `GET /api/mediator/imports`, `GET /api/mediator/imports/{id}` | content-type dispatch, 1 MB cap, idempotency |
| `exports.py` **[SPEC]** | Streaming CSV exports | `GET /api/buyer/orders/export.csv`, `GET /api/mediator/exports/seller.csv`, `GET /api/mediator/exports/order-forms.csv`, `GET /api/mediator/exports/reviews.csv` | sanitizer, safe headers, filters (`seller_id`, `campaign_id`, `status`, `order_id`, `date_from`, `date_to`), soft-lock |
| `billing.py` **[SPEC]** | Mediator billing summary | `GET /api/mediator/billing/summary` | owner/payout_ops |
| `followups.py` **[NEW]** | Due-Today follow-up queue | `GET /api/mediator/followups?bucket=` | delegates to `followup_service.list_followups` |
| `admin.py` **[SPEC]** | Platform admin control plane | `GET /api/admin/overview`, `GET/POST /api/admin/mediators`, `PATCH /api/admin/mediators/{id}`, `POST /api/admin/billing/generate-invoice`, `GET /api/admin/billing`, `POST /api/admin/billing/periods/{id}/mark-paid`, `POST /api/admin/mediators/{id}/lock-state`, `GET /api/admin/alerts`, `GET /api/admin/audit-logs` | audit all mutations |

### 2.3 Services (`apps/api/app/services/`)

| File | Responsibility | Key exports | Dependencies |
| --- | --- | --- | --- |
| `tenant_guard.py` **[SPEC]** | Auth dependencies, RBAC, lock enforcement, audit writer | `MEDIATOR_PERMISSIONS`, `extract_token`, `get_principal`, `require_buyer/mediator/admin`, `mediator_permission`, `get_mediator_lock_state`, `assert_mediator_unlocked`, `write_audit` | security, db, psycopg Jsonb |
| `dedup_service.py` **[SPEC]** | Normalization + anonymized collision flags | `normalize_order_id`, `order_dedup_flags`, `proof_dedup_flags`, `order_bundle_dedup_flags`, `anonymized_collision_alerts`; flag keys fixed to 3 | — |
| `followup_service.py` **[SPEC]** | Due-Today SQL + WhatsApp deep links | `today_ist`, `build_followup_message`, `build_wa_url`, `list_followups`, `format_inr` | — |
| `sheet_sync_service.py` **[SPEC]** | Payout sheet parsing, dry-run diff, transactional apply | `parse_payout_text`, `parse_paid_date`, `parse_amount_paise`, `dry_run_import`, `apply_import`, `get_import`, `list_imports`; `import_id` alias in responses | billing_service, dedup_service, sanitizer |
| `billing_service.py` **[SPEC]** | Ledger, unbilled counter, invoice generation, lock states, auto-advance | `LOCK_STATES`, `record_billing_entry`, `unbilled_totals`, `get_billing_summary`, `generate_invoice`, `mark_invoice_paid`, `set_lock_state`, `auto_advance_lock_state` | tenant_guard.write_audit |
| `sms_service.py` **[NEW]** | OTP SMS adapter (dormant legacy engine) | `OtpSender` protocol, `DevOtpSender`, `WebhookOtpSender`, `get_otp_sender` | httpx, config |
| `google_oauth.py` **[NEW]** | Google ID token / authorization-code verification + OAuth state | `GoogleAuthError`, `GoogleIdentity`, `verify_google_id_token`, `exchange_google_code`, `resolve_google_identity`, `create_oauth_state`, `verify_oauth_state`, `build_google_auth_url`, `OAUTH_STATE_COOKIE`, `DEV_GOOGLE_CREDENTIAL` | google-auth, httpx, PyJWT; dev double guarded to non-production |
| `email_service.py` **[NEW]** | Email OTP delivery via SMTP | `EmailOtpSender`, `DevEmailOtpSender`, `SmtpOtpSender` (clean HTML+plain message), `EmailDeliveryError`, `get_email_otp_sender` | smtplib/ssl; Hostinger `smtp.hostinger.com:465` |

### 2.4 Workers & tests

| File | Responsibility | Key exports / tests | Notes |
| --- | --- | --- | --- |
| `apps/api/app/workers/due_queue_job.py` **[SPEC]** | Daily worker CLI | `run_once(advance_locks)`, `main()`; `python -m app.workers.due_queue_job [--advance-locks] [--json]` | builds follow-up queues per active mediator + lock progression |
| `apps/api/tests/test_units.py` **[NEW][M]** | Unit tests | state machine, sanitizer, filename safety, order id normalization, phone normalization, OTP/password hashing, sheet parsing, wa URL, production config guards, S3 endpoint/B2 storage resolution | 26 tests (incl. parametrized prefix/value cases) |
| `apps/api/tests/test_workflows.py` **[NEW]** | Integration/workflow tests against live embedded PG + TestClient | health, OTP rate/attempts/session, staff login failures, full order lifecycle, slot atomic decrement, idempotency, sheet sync/force override, followups, appeals, queue/dedup, deal-audit exports (order forms + reviews, tenant isolation, buyer 403), billing/invoice/immutability/locks/unlock, RBAC, worker auto-advance | 14 tests |
| `apps/api/tests/test_auth_modes.py` **[NEW]** | Auth launch mode tests | config flags/secrets leak, SMS dormant 503, Email OTP phone-less buyer + contract/single-use/match, attempts/rate limit/flags, Google match/create/ignore client fields/conflict, disabled/invalid credentials, OAuth state + redirect callback, WhatsApp profile → order, SMTP HTML/plain message | 11 tests |

---

## 3. Frontend — `apps/web/`

### 3.1 Config & core

| File | Responsibility | Key contents | Dependencies |
| --- | --- | --- | --- |
| `apps/web/package.json` **[SPEC][M]** | Web manifest/scripts | Next 15.5.31, React 19.2.9, Tailwind 3.4, lucide-react 0.468, fontsource Plus Jakarta Sans/Archivo Black/Caveat/JetBrains Mono; `start` accepts `-p` | — |
| `apps/web/tsconfig.json` **[NEW]** | TS strict config | paths `@/*`, `@contracts/*` → `../../packages/contracts/src/*`; externalDir included | — |
| `apps/web/next.config.ts` **[SPEC][M]** | Next config | `distDir` from `NEXT_DIST_DIR` (default `.next`; E2E uses `.next-e2e`), `reactStrictMode`, `poweredByHeader:false`, `experimental.externalDir`, `headers()` sending `X-Robots-Tag: noindex, nofollow, noarchive` on `/admin`, `/mediator`, `/orders`, `/deals`, `/login`, `/join`, `/auth` | Requires Next 15+. |
| `apps/web/postcss.config.js` **[NEW]** | PostCSS | tailwindcss + autoprefixer | — |
| `apps/web/tailwind.config.ts` **[NEW][M]** | Tailwind theme | token-mapped warm editorial colors, ink borders, hard offset shadows, Plus Jakarta Sans/Archivo Black display/Caveat/JetBrains Mono, radii | — |
| `apps/web/Dockerfile` **[NEW]** | Multi-stage web image | builds from repo root context (needs `packages/contracts`), runs `next start -p 3000` | Not executed locally. |
| `apps/web/public/.gitkeep` **[NEW]** | Public dir placeholder | — | Dockerfile copies `public`. |
| `apps/web/src/styles/tokens.css` **[SPEC][M]** | DESIGN.md tokens + base styles | Warm editorial tokens (`--canvas #fffbf0`, `--canvas-soft #fff4dc`, `--surface #ffffff`, `--ink #111111`, `--ink-secondary #3f3d38`), `--font-display: Archivo Black`, cobalt `#1a73e8` / red `#ea4335` / yellow `#fbbc05` / green `#34a853`, hard offset shadows, `.hairline-card`/`.hairline-panel`, `.btn` variants, `.sticker`, `.marker-yellow`, `.page-title`, `.section-heading`, `.rainbow-bar`, marquee/float, `.footer-sticker` pop-in/hover + `.footer-eyes` glance animations, skeleton, dot-grid, scrollbars; no backdrop blur | Imported after Tailwind in `layout.tsx`. |
| `apps/web/src/app/globals.css` **[NEW]** | Tailwind directives | `@tailwind base/components/utilities` | — |
| `apps/web/src/app/layout.tsx` **[SPEC][M]** | Root layout | SEO metadata (metadataBase `https://mirex.vfinite.com`, title template, description, keywords, `robots: index, follow` + googleBot, canonical `/`, OpenGraph/Twitter cards using `/mirex-full-cream.png`), viewport theme `#FFFBF0`, local fontsource imports, globals + tokens | `index: true` — previous global `noindex` removed. |
| `apps/web/src/app/robots.ts` **[NEW]** | `/robots.txt` | `MetadataRoute.Robots`: allow `/`, disallow `/api/`, sitemap + host `https://mirex.vfinite.com` | — |
| `apps/web/src/app/sitemap.ts` **[NEW]** | `/sitemap.xml` | `MetadataRoute.Sitemap`: homepage only (public route) | — |
| `apps/web/src/app/{deals,orders,login,join,auth}/layout.tsx` **[NEW]** | Private route metadata | `robots: { index: false, follow: false }` per segment | Admin/Mediator are client layouts, covered by `next.config.ts` X-Robots-Tag headers. |
| `apps/web/src/app/icon.png` **[NEW][M]** | Favicon | Brand M mark in yellow on ink rounded square (256px) | Replaces old `icon.svg`; avoids favicon 404 console errors. |
| `apps/web/public/mirex-mark-{ink,cream,yellow}.png` **[NEW]** | Brand mark assets | Trimmed logo M mark (128×139) in ink/cream/yellow with alpha | Header, footer, sidebar, login and auth brand badges. |
| `apps/web/public/mirex-wordmark-{ink,cream}.png` **[NEW]** | Brand wordmark assets | Trimmed MIREX wordmark (480×111) in ink/cream with alpha | Paired beside the mark in brand rows. |
| `apps/web/public/mirex-full-{ink,cream}.png` **[NEW]** | Full lockup assets | Trimmed mark + MIREX lockup (600×515) in ink/cream with alpha | Available for larger brand placements / metadata. |

### 3.2 Lib (`apps/web/src/lib/`)

| File | Responsibility | Key exports |
| --- | --- | --- |
| `api.ts` **[SPEC][M]** | Typed API client (hostname-aware `API_BASE` for loopback/LAN hosts) + error parsing + mutation idempotency + proof upload orchestration | `API_BASE`, `ApiError`, `errorMessage`, `apiFetch`, `authApi` (`config`, `requestEmailOtp`, `verifyEmailOtp`, `googleLogin`, `requestOtp`, `verifyOtp`, staff login), `buyerApi`, `uploadProof`, `mediatorApi`, `adminApi`, `QueueItem` types |
| `imageCompress.ts` **[SPEC]** | Client-side image compression | `PROOF_MAX_BYTES`, `PROOF_MAX_DIMENSION`, `ALLOWED_INPUT_MIME`, `compressImage` (WebP → JPEG fallback, ≤1280px, ≤3 MiB), `formatBytes` |
| `csvDownload.ts` **[SPEC]** | Authenticated CSV download | `downloadCsv(path, fallback)` parses `Content-Disposition`, blob anchor download |
| `format.ts` **[NEW]** | Display formatting | `formatPaise`, `paiseToInput`, `rupeesToPaise`, `formatDate`, `formatDateTime`, `isoDate`, `daysAgoIso`, `shortId`, status/label maps, `statusTone`, `lockTone` |
| `hooks.ts` **[NEW]** | Async helpers | `useAsync`, `useDebounced` |

### 3.3 Components (`apps/web/src/components/`)

| File | Responsibility | Key props / behavior |
| --- | --- | --- |
| `ui/LedgerTable.tsx` **[SPEC]** | Generic ledger table | `LedgerTable`, `LedgerColumn`; skeleton rows matching `rowHeight`, empty state, inline error, search with `/` shortcut, sortable columns, keyboard-activatable rows |
| `ui/StatusPill.tsx` **[SPEC]** | Status badge | `StatusPill({status,label,tone,dot})` mapped through DESIGN tokens |
| `ui/SlideDrawer.tsx` **[SPEC]** | Right slide-over drawer | `SlideDrawer({open,onClose,title,subtitle,children,footer,width})`; Escape close, scroll lock, focus |
| `ui/MetricStrip.tsx` **[SPEC]** | Hairline metric cells | `MetricStrip({items,dense})`, `MetricItem` |
| `ui/ProofRail.tsx` **[SPEC]** | 4-stage proof timeline | `ProofRail({proofs,status,onUpload,uploadingStage,disabled,paidAt,payoutRef})`; Order → Review → Day-35 No-Return → Paid; thumbnails, upload/re-upload buttons |
| `ui/DiffTable.tsx` **[SPEC]** | Import diff preview | `DiffTable({rows,selectedForceIds,onToggleForce,loading,error,applied})`; pinned formula/conflict banners, status counts, force-override checkbox only for `amount_mismatch` |
| `ui/CsvAction.tsx` **[SPEC]** | CSV export button | `CsvAction({path,label,filename,disabled,className,testId})`; loading + inline error |
| `BuyerHeader.tsx` **[NEW]** | Buyer portal top bar | nav Deals/Orders, principal name, sign out |
| `MediatorContext.tsx` **[NEW]** | Mediator layout context | `MediatorContext`, `useMediator()` ({me,summary,loading,error,refresh}) |

### 3.4 Pages (`apps/web/src/app/`)

| Route file | Route | Responsibility | Key test hooks |
| --- | --- | --- | --- |
| `page.tsx` **[NEW][M]** | `/` | Warm editorial public Mirex by VFinite landing page with SEO content: JSON-LD (Organization VFinite, WebSite, SoftwareApplication, FAQPage), FAQ section `#faq` (review deal site / review deal management / pricing) as a single-open +/− accordion, keyword-rich hero copy, mobile horizontal swipe rows for pricing (tilted overlapping cards) and capability cards (dark ticket style); `scrollbar-hide` utility in `styles/tokens.css`, logo alt "Mirex by VFinite"; pill nav (`How it works`, `For Mediators`, `Pricing`, `FAQ`), poster hero with sticker + marker highlight, code-rendered order ledger preview, marquee bands, 3-step colored cards, dark "Built for scale" capability cards, pricing ticket cards, site-blended poster footer: giant flex-centered Archivo Black `MIREX` aligned to the `max-w-6xl` content grid + 7 clickable site-palette stickers (blue triangle, coral pills, sunflower googly-eye circle, leaf starburst, cream pricing, blue how-it-works) with cream die-cut borders and Plus Jakarta Sans 800 labels; brand row mirrors the header logo; IntersectionObserver-gated pop-in/eye glance; role-aware `Go to Dashboard`/`Open Workspace` CTA without forced redirect | `landing-dashboard` |
| `login/page.tsx` **[SPEC][M]** | `/login` | Warm editorial split-screen auth (cobalt festival panel + cream card): tabs Buyer / Mediator / Admin; buyer: Continue with Google primary + Email OTP fallback with 6-digit monospace slot input + 30s resend countdown, phone/SMS OTP rendered only when `/api/auth/config` reports `sms_otp_enabled: true`; back-to-home links; redirects by role + safe `next` param | `login-tab-*`, `google-login-button`, `google-dev-note`, `login-email`, `login-send-email-otp`, `login-email-otp`, `login-resend-email-otp`, `login-email-name`, `login-verify-email`, `dev-otp`, dormant `login-phone`/`login-send-otp`/`login-otp`/`login-verify`, `otp-method-toggle`, `mediator-*`, `admin-*` |
| `auth/google/callback/page.tsx` **[NEW]** | `/auth/google/callback` | Google OAuth callback handling page (exchange code/state via API, redirect to safe `next`) | Complements `/api/auth/google/start` redirect flow |
| `join/[inviteCode]/page.tsx` **[SPEC]** | `/join/[inviteCode]` | Invite preview, OTP sign-in redirect, join workspace action, campaign summary | `join-submit`, `join-login-link` |
| `deals/page.tsx` **[SPEC]** | `/deals` | Buyer catalog from joined mediators, invite join form, Request Slot drawer | `deal-row`, `request-slot-button`, `slot-reviewer`, `slot-note`, `slot-submit`, `slot-requested-open-order`, `join-invite-*` |
| `orders/page.tsx` **[SPEC]** | `/orders` | MetricStrip (Total Paid/Pending Refund/Received), LedgerTable, buyer CSV | `metric-*`, `buyer-export-csv` |
| `orders/[id]/page.tsx` **[SPEC]** | `/orders/[id]` | Pricing/settlement, timeline, ProofRail + compressed uploader, submit-order form (SLOT_APPROVED), appeal drawer + appeal proof, paid readout | `order-status`, `proof-file-input`, `submit-*`, `open-appeal-button`, `appeal-reason`, `appeal-submit`, `appeal-proof-upload`, `paid-readout` |
| `mediator/layout.tsx` **[SPEC]** | `/mediator/*` shell | Auth guard, 220px desktop rail + mobile horizontal nav, pinned unbilled counter + INR estimate, lock banner, logout | `unbilled-counter`, `unbilled-counter-mobile`, `lock-banner`, `nav-*` |
| `mediator/page.tsx` **[SPEC]** | `/mediator` | Overview metrics, pending slot requests table, billing snapshot, shortcuts | `overview-unbilled` |
| `mediator/campaigns/page.tsx` **[SPEC]** | `/mediator/campaigns` | Slot approve/reject, campaigns table, pause/activate, create-campaign drawer | `new-campaign-button`, `slot-approve-button`, `slot-reject-button`, `campaign-*` |
| `mediator/queue/page.tsx` **[SPEC]** | `/mediator/queue` | Deal-based verification audit: counters (live / needs action / completed / all deals), tabs Needs action / Live deals / Completed deals / All deals with counts, campaign filter, deal rows with per-stage status chips (Order form, Review, Day-35, Seller feedback, Refund paid/pending); deal audit panel shows order form data + custom fields, per-stage proof sections with approve/reject, refund/payout section, appeals, mark-paid drawer; top + per-deal CSV export buttons for order forms and review & rating | `queue-stat-*`, `queue-tab-<bucket>`, `queue-result-count`, `queue-campaign-filter`, `queue-item`, `queue-search`, `export-order-forms`, `export-reviews`, `deal-export-order-form`, `deal-export-reviews`, `deal-section-<stage>`, `deal-section-refund`, `pending-proofs`, `proof-history-<stage>`, `proof-card-<stage>`, `proof-approve-button`, `proof-reject-button`, `appeal-resolve-button`, `appeal-reject-button`, `mark-paid-*` |
| `mediator/followups/page.tsx` **[SPEC]** | `/mediator/followups` | Buckets, overdue display, copyable message, `wa.me` deep link | `followup-bucket-*`, `wa-link`, `copy-message-button` |
| `mediator/import/page.tsx` **[SPEC]** | `/mediator/import` | File/paste upload, dry-run diff, force override, explicit apply, result, history | `import-mode-*`, `import-file-input`, `import-paste-text`, `import-dry-run-button`, `import-history-load`, `import-apply-button`, `import-apply-success` |
| `mediator/exports/page.tsx` **[SPEC]** | `/mediator/exports` | Filters (seller/campaign/status/dates), preview, sanitized CSV download (disabled on soft/hard lock) | `export-seller`, `export-campaign`, `export-status`, `export-date-*`, `export-download` |
| `mediator/billing/page.tsx` **[SPEC]** | `/mediator/billing` | Unbilled/estimate/rate/grace/lock metrics, open invoice banner, unbilled ledger table, invoice history | `billing-unbilled`, `billing-estimate`, `billing-refresh` |
| `admin/layout.tsx` **[SPEC]** | `/admin/*` shell | Admin auth guard, 220px rail + mobile nav, sign out | nav links |
| `admin/page.tsx` **[SPEC]** | `/admin` | Platform overview metrics + recent audit table | `overview-unbilled` |
| `admin/mediators/page.tsx` **[SPEC]** | `/admin/mediators` | Provision mediator, edit rate/grace/status, grace/soft/hard lock + unlock controls, success/error banners | `admin-create-mediator-button`, `new-mediator-*`, `lock-{state}-{slug}`, `edit-mediator-{slug}`, `edit-*` |
| `admin/billing/page.tsx` **[SPEC]** | `/admin/billing` | Invoice generator (prior-month default or explicit dates), periods table, mark-paid drawer | `invoice-mediator`, `invoice-period-start/end`, `invoice-generate`, `mark-invoice-paid-button`, `mark-invoice-ref`, `mark-invoice-submit` |
| `admin/alerts/page.tsx` **[SPEC]** | `/admin/alerts` | Anonymized collision alerts table, audit filters, audit table + before/after drawer | `audit-filter-*`, `audit-filter-apply` |

---

## 4. Contracts — `packages/contracts/`

| File | Responsibility | Key exports / coverage | Notes |
| --- | --- | --- | --- |
| `packages/contracts/openapi.json` **[SPEC][NEW][M]** | Machine-readable API contract | OpenAPI 3.1, 58 paths / 62 operations (incl. auth config, email-otp, Google OAuth, buyer profile) | Generated via `apps/api/scripts/export_openapi.py`. |
| `packages/contracts/src/types.ts` **[SPEC][M]** | Shared TS types | `AuthConfig` (provider flags + public Google client info), `Role`, `OrderStatus`, `ProofStage`, `DedupFlags`, `Principal`, `AuthResponse`, `Campaign`, `BuyerCampaign`, `MediatorCampaign`, `SlotRequest`, `MediatorSlotRequest`, `Order`, `OrderSummary`, `BuyerOrdersResponse`, `Proof`, `Appeal`, `FollowupItem`, `SheetImportRow`, `SheetImport`, `ApplyImportResponse`, `BillingPeriod`, `BillingEntry`, `BillingSummary`, `AdminMediator`, `AuditLog`, `AdminOverview`, `CollisionAlert`, `AdminBillingResponse`, `InvitePreview` | Imported as `@contracts/types` (type-only; requires `externalDir`). |

---

## 5. Infrastructure — `infra/`

| File | Responsibility | Key contents | Notes |
| --- | --- | --- | --- |
| `infra/migrations/001_init_mirex.sql` **[SPEC]** | Canonical schema migration | 18 tables, FKs, CHECKs, indexes, `audit_logs` + `billing_ledger_entries` triggers | Verified clean up/down/re-up on PG18.6. |
| `infra/migrations/001_init_mirex.down.sql` **[NEW]** | Rollback migration | drops triggers, functions, tables in dependency order | Verified `DOWN tables: 0`. |
| `infra/migrations/002_auth_email_oauth.sql` **[NEW]** | Auth launch migration | buyers `phone_e164` nullable, `whatsapp_number`, `google_sub`, unique lower(email)/google_sub indexes; otp_challenges `channel` (`email`|`sms`), `email`, target check constraint, email index | Verified up/down/re-up on fresh PG18. |
| `infra/migrations/002_auth_email_oauth.down.sql` **[NEW]** | Rollback for 002 | drops 002 indexes/columns/constraints and re-enforces NOT NULL (destructive for email-only buyers) | Verified columns removed. |
| `infra/schema.sql` **[NEW][M]** | Schema copy referenced by Gate 0 | `001_init_mirex.sql` + mirrored `002_auth_email_oauth` changes | Verified fresh apply → 18 tables. |
| `infra/docker-compose.yml` **[SPEC][M]** | Local prod-shaped stack | postgres:16-alpine, api, web (repo-root build context for contracts); volumes + healthcheck | Not executed locally (Docker unavailable). |
| `infra/seed/seed_demo.py` **[SPEC]** | Deterministic seed + CLI (`--reset`, `--dsn`, `--no-migrate`) | `seed(conn, reset)`, `main()`; 2 mediators, 3 sellers, 6 campaigns, 3 buyers (one cross-mediator), 8 orders, 5 proofs (shared hash collision), 3 ledger entries, 1 pending CSV import with all 7 statuses, demo staff accounts | Also writes local demo proof PNGs when `STORAGE_BACKEND=local`. |
| `infra/dev/db_server.py` **[NEW]** | Embedded Postgres dev helper | `serve [--migrate] [--seed] [--dsn-file]`, `dsn`; writes `.data/dev_database_url.txt` | — |
| `infra/dev/run_e2e.py` **[NEW][M]** | One-command E2E orchestrator | starts embedded PG (`.pgdata/e2e`), migrates/seeds, optional web build into isolated `NEXT_DIST_DIR` (`.next-e2e`), starts API :8000 + web :`E2E_WEB_PORT` (3100), runs Playwright CLI, cleans up | Verified 5+5 passed (desktop + mobile). |
| `infra/__init__.py`, `infra/seed/__init__.py` **[NEW]** | Package markers | — | Allow `from infra.seed.seed_demo import seed`. |

---

## 6. Tests — `tests/`

| File | Responsibility | Key contents | Notes |
| --- | --- | --- | --- |
| `tests/__init__.py` | Package marker | — | — |
| `tests/helpers.py` **[NEW][M]** | Shared API test helpers | `tiny_png`, `buyer_login` (legacy phone/SMS), `buyer_login_email`, `buyer_login_google`, `mediator_login`, `admin_login`, `logout`, `idem_headers`, `upload_proof` (presign → local PUT → commit), `get_order` | Email/Google helpers used by auth + E2E tests. |
| `tests/security/__init__.py` | Package marker | — | — |
| `tests/security/test_idor_isolation.py` **[SPEC]** | Cross-tenant/buyer/admin IDOR PoCs | 7 tests: buyer order IDOR + export scope, catalog invite isolation, buyer→mediator/admin 403 matrix, mediator cross-tenant matrix + identical 404 body + untouched tenant B, client-supplied `mediator_id` ignored, anonymized dedup/admin alerts, suspension/deactivation immediate effect | 7 tests. |
| `tests/security/test_csv_formula_injection.py` **[SPEC]** | Formula-injection PoCs | 5 tests: all 6 prefixes + leading-space, buyer export malicious cells, mediator export malicious cells, import flags + never applies formula rows (even force override), safe content-disposition/headers | 5 tests. |
| `tests/security/test_upload_validation.py` **[SPEC]** | Upload/storage PoCs | 7 tests: presign allowlist/limits/state/tenant, local PUT signature/expiry/MIME/magic/size/empty, preview signing + safe headers, commit storage/format/checksum/size/prefix/traversal/magic/valid, dedup 3-key contract, no raw bytes in Postgres, cross-tenant 404 | 7 tests. |
| `tests/e2e/mirex_flows.spec.ts` **[SPEC][M]** | Playwright E2E at both viewports | 5 tests (adds ₹0 auth launch: Google primary button, Email OTP fallback, dormant SMS hidden): full lifecycle (OTP → invite join → slot → order/review/final proofs → mark paid → unbilled increment → sheet dry-run/apply → seller + buyer CSV), appeal + admin soft/hard lock/unlock + audit, follow-ups/import wizard/queue/billing, admin invoice generator/anonymized alerts/buyer isolation/anti-slop computed styles (body bg now `rgb(255, 251, 240)`). Per-test DB reset + console error + overflow assertions. | 10 total runs across projects. |

---

## 7. Documentation — `docs/`

| File | Responsibility | Key contents |
| --- | --- | --- |
| `docs/ARCHITECTURE.md` **[NEW]** | System architecture & runbook | invariants, topology diagram, data model, auth/RBAC, storage, dedup, sheet sync, billing/locks, frontend, toolchain, deployment. |
| `docs/STATE_MACHINE.md` **[NEW]** | Order lifecycle & concurrency | state diagram, transition table, proof stage rules, appeal resolution, PAID/billing paths, optimistic locking/idempotency, edge cases. |
| `docs/API_CONTRACT.md` **[NEW]** | API contract narrative | conventions, endpoint tables for all routers, error code index, dedup response contract. |
| `docs/AUDIT_REPORT.md` **[NEW]** | Requirement-by-requirement audit | real command outputs, gate summary, invariant & prompt traceability, red-team coverage, deviations/untested external integrations. |
| `docs/HANDOFF.md` **[NEW]** | Continuity & resume guide | current state, missing secrets, decisions & why, next steps/runbook, demo data, copy-paste resume prompt. |
| `docs/STATE.json` **[NEW]** | Machine-readable state | phase, gates, completed/pending tasks, known_bugs, env_requirements, test_results, demo_data, timestamps, harness. |
| `docs/FILE_MAP.md` **[NEW]** | This file | every file's responsibility and exports. |
| `docs/CHANGELOG_AGENTS.md` **[NEW]** | Append-only chronological log | Gate 0 → Gate 5 entries with timestamp, subagent, harness/model, summary, files_touched, tests_run. |

---

## 8. Dependency notes

- **API → DB:** psycopg3 synchronous connections per request (`db.get_db`); transactions are explicit for multi-step flows (`with conn.transaction():`) and committed by the connection context on success.
- **API → storage:** `get_storage()` selects `LocalDevStorage` or `R2Storage`; routers only use the `StorageBackend` interface. Production config rejects local.
- **Frontend → API:** all calls go through `lib/api.ts` with `credentials: "include"`; types come from `packages/contracts/src/types.ts` (type-only imports), so no runtime package coupling.
- **TypeScript path aliases:** `@/*` → `apps/web/src/*`; `@contracts/*` → `packages/contracts/src/*`; requires Next `experimental.externalDir`.
- **Tests:** root `conftest.py` starts embedded Postgres once per pytest session and reseeds per test; `tests/e2e` relies on `run_e2e.py` (or a manually supplied `DATABASE_URL` + running servers) and resets via the seed CLI.

---

## 9. 2026-12-31 additions

- `apps/api/app/services/xlsx_reader.py` **[NEW]** — dependency-free `.xlsx` reader (`xlsx_bytes_to_rows`) used by the sheet import dry-run upload path; handles shared strings, inline strings, and Excel date serials in `paid_date` columns.
- `infra/dev/make_demo_sheet.py` **[NEW]** — regenerates `apps/web/public/demo-payout-sheet.csv` and `.xlsx` (2 matched rows + 6 conflicts for demo order IDs).
- `apps/web/public/demo-payout-sheet.{csv,xlsx}` **[NEW]** — downloadable demo payout sheets linked from `/mediator/import`.
- `infra/seed/seed_demo.py` — `seed(conn, reset=True, extras=False)`; `--extras` adds pending slot requests/orders, open appeal, and a Northstar paid invoice + unbilled deal for local demos (tests/E2E keep base seed).
- `apps/web/src/components/ui/SlideDrawer.tsx` — focus is set once on open (first field) and no longer re-runs on re-render, fixing cursor loss in drawer forms.
- `apps/api/app/services/email_service.py` — `email_otp_dev_mode()` falls back to on-screen OTP in non-production when SMTP password is not configured.
- `apps/api/app/services/campaign_config.py` **[NEW]** — default proof requirements, `normalize_proof_requirements`, `validate_custom_fields`, `validate_custom_values` for mediator-defined deal fields.
- `infra/migrations/003_campaign_fields_and_proofs.sql` + `.down.sql` **[NEW]** — `campaigns.custom_fields`, `campaigns.proof_requirements`, `orders.custom_field_values`, `order_proofs.stage` allows `seller_feedback`.
- `infra/dev/apply_migrations.py` **[NEW]** — applies all idempotent migrations to the configured `DATABASE_URL`.
- `apps/api/tests/test_custom_fields.py` **[NEW]** — custom field validation, review link storage, seller feedback stage + required gate, disabled proof stage.
- `apps/web/src/components/ui/ProofRail.tsx` — adds seller_feedback stage, required/optional badges, review-link input and saved-link display.
- `apps/web/src/app/orders/[id]/page.tsx` — renders campaign custom fields on the submit-order form, shows filled deal fields, sends review_url with proof upload.
- `apps/web/src/app/mediator/campaigns/page.tsx` — "Deal fields" drawer for proof-stage collect/required toggles and custom field definitions.

---

## 10. 2027-01-02 additions — Campaign terms

- `infra/migrations/005_campaign_terms.sql` + `.down.sql` **[NEW]** — drops `campaigns_platform_check`, expands `campaigns_review_type_check` to add `order_only`, `negative_review`, `one_star`; adds `product_link`, `review_min_days`, `review_max_days`, `refund_timeline` and timeline check constraint.
- `infra/schema.sql` — campaigns table mirrors the new columns/constraints.
- `apps/api/app/routers/campaigns.py` — `CampaignCreate` accepts `seller_name` (find-or-create seller by name, case-insensitive) or legacy `seller_id`; free-text `platform`; new review types; `product_link`, `review_min_days`, `review_max_days`, `refund_timeline`; validation `INVALID_REVIEW_TIMELINE`; buyer catalog selects the new columns; audit snapshot includes them.
- `apps/api/app/routers/orders.py` — buyer and mediator order selects include `product_link`, `review_min_days`, `review_max_days`, `refund_timeline`.
- `apps/api/tests/test_workflows.py` — new test `test_campaign_terms_seller_autocreate_and_new_fields`.
- `packages/contracts/src/types.ts` — `Campaign`/`Order` add `product_link`, `review_min_days`, `review_max_days`, `refund_timeline`.
- `apps/web/src/lib/format.ts` — added `snapdeal`; new `REVIEW_TYPE_LABELS`; helper `reviewTimelineText(min, max)`.
- `apps/web/src/lib/api.ts` — `createCampaign` payload supports `seller_name`, `product_link`, review/refund timelines; `seller_id`/`return_window_days` optional.
- `apps/web/src/app/mediator/campaigns/page.tsx` — refund is read-only auto (MRP − user net cost); return window input removed; seller is a text input with datalist suggestions; platform select + custom input when Other; new review type options; product link (required), review timeline min/max days, optional refund timeline fields.
- `apps/web/src/app/deals/page.tsx` — buyer deal rows and request drawer show product link and review/refund timelines instead of return window.
- `apps/web/src/app/orders/[id]/page.tsx` — buyer order detail shows review timeline, refund timeline, and product link.

## 11. 2027-01-02 — Root tsconfig for Playwright config/E2E

- `tsconfig.json` **[NEW]** — covers `playwright.config.ts` and `tests/e2e/**/*.ts` with Node types, bundler module resolution, strict, noEmit. Fixes editor TypeScript red lines at repo root (there was no root tsconfig; only `apps/web` had one).

## 12. 2027-01-02 — Mediator invite code + details visibility

- `apps/api/app/routers/admin.py` — `GET /api/admin/mediators` now includes `owner_email` (first owner/staff email per mediator).
- `packages/contracts/src/types.ts` — `AdminMediator.owner_email`.
- `apps/web/src/app/admin/mediators/page.tsx` — shows owner email under mediator name; search includes it.
- `apps/web/src/app/mediator/page.tsx` — new "Workspace & invite" card with workspace name, signed-in staff email, role, buyer invite code and copy-invite-link button (`workspace-invite-code`, `workspace-email`, `copy-invite-code`).
- `apps/api/tests/test_workflows.py` — asserts `/api/auth/me` returns staff email + mediator invite code and admin mediator list returns `owner_email`.

## 13. 2027-01-02 — Mediator Submissions browser (campaign → seller → orders)

- `apps/web/src/app/mediator/submissions/page.tsx` **[NEW]** — campaign cards first; inside a campaign, orders are grouped into seller cards. Order rows show marketplace ID, buyer, status, paid/refund amounts, ordered date and pending proof count. Clicking an order opens a drawer with full order details, uploaded proofs (stage, status, preview, note), and a "Review in queue" link. Supports order/buyer search inside a campaign.
- `apps/web/src/app/mediator/layout.tsx` — added "Submissions" nav item.
- `apps/web/src/app/mediator/page.tsx` — overview shortcuts include Submissions.
- `apps/web/src/app/mediator/queue/page.tsx` — added "Browse by campaign & seller" link and `?order=` / `?campaign=` deep-link support to preselect a deal/campaign.
- `apps/web/src/app/mediator/submissions/page.tsx` (update 2027-01-02) — campaign header now has `CsvAction` "Export orders (CSV)" hitting `/api/mediator/exports/order-forms.csv?campaign_id=<id>`; disabled when workspace lock state is soft_locked or hard_locked.
