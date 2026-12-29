# MIREX — `mirex.vfinite.com` (by VFinite)

Multi-mediator deal tracking, proof verification, sheet-to-portal payout reconciliation and unit-billed SaaS.

- **Zero cashback custody:** Mirex never collects, holds, escrows, or routes buyer refunds. Mediators pay buyers off-platform (UPI / existing rail). Mirex only bills mediators a SaaS usage fee per verified completed deal (default 400 paise = ₹4, configurable per mediator).
- **Strict tenant isolation:** every tenant-owned row carries `mediator_id`; actor identity is derived from server-verified JWT claims (HttpOnly cookie + Bearer), never from request bodies.
- **Storage separation:** proof images are compressed in the browser (`WebP/JPEG`, max 1280px, ≤ 3 MiB), uploaded via presigned URLs to Cloudflare R2 (or a guarded local dev double), and only metadata + SHA-256 are stored in PostgreSQL.
- **Two-step payout sync:** dry-run diff + conflict inspection, then explicit transactional apply with audit logs and immutable unit-billing ledger entries.

Read the full specification in [AGENTS.md](AGENTS.md) and [DESIGN.md](DESIGN.md). Architecture, state machine, API contract and the requirement-by-requirement audit live in [docs/](docs/).

---

## Monorepo layout

```text
.
├── apps/
│   ├── api/        FastAPI + psycopg3 backend (Python 3.11+)
│   └── web/        Next.js 15 App Router + Tailwind + DESIGN.md tokens
├── packages/contracts/   Shared TypeScript types + exported openapi.json
├── infra/
│   ├── migrations/ 001_init_mirex.sql / .down.sql (Neon-compatible DDL)
│   ├── schema.sql  canonical schema copy
│   ├── seed/       seed_demo.py (2 mediators, 3 sellers, 6 campaigns, 3 buyers, 8 orders, 1 pending import)
│   ├── dev/        embedded Postgres helper + one-command E2E harness
│   └── docker-compose.yml
├── tests/          security PoCs (pytest) + Playwright E2E at 1440×900 and 390×844
├── docs/           architecture, state machine, API contract, audit report, continuity files
└── conftest.py, pytest.ini, playwright.config.ts, package.json
```

## Local toolchain (everything stays inside this folder)

This repository is designed to run with **no global installs** and no Docker/Postgres required:

| Resource | Location |
| --- | --- |
| Python virtualenv | `.venv/` (Python 3.13 here; 3.11+ supported) |
| Embedded PostgreSQL binaries | inside `.venv` via `embedded-postgres` (PostgreSQL 18.6) |
| Postgres data dirs | `.pgdata/` |
| npm dependencies | `apps/web/node_modules`, root `node_modules` |
| npm/pip caches | `.cache/` |
| Local proof objects (dev double) | `.data/objects` / `.data/test-objects` / `.data/e2e-objects` |
| Playwright | uses system Chrome via `channel: "chrome"` — no browser download |

### Fresh machine setup

```powershell
# Python
python -m venv .venv
.venv\Scripts\python.exe -m pip install -e "apps/api[dev]"

# Node
npm install --no-audit --no-fund
Push-Location apps/web; npm install --no-audit --no-fund; npm run build; Pop-Location
```

## Run it locally

```powershell
# 1. Start project-local Postgres, apply migrations, seed demo data
.venv\Scripts\python.exe infra\dev\db_server.py serve --migrate --seed
#    -> prints the DSN and writes .data/dev_database_url.txt

# 2. In another terminal, point the API at that DSN and start it
$env:DATABASE_URL = Get-Content .data\dev_database_url.txt
.venv\Scripts\python.exe -m uvicorn app.main:app --app-dir apps/api --host 127.0.0.1 --port 8000

# 3. Start the web app (port 3000; README default)
npm run dev --prefix apps/web
```

Open `http://localhost:3000/login`. API docs: `http://localhost:8000/api/docs`.

### Demo accounts / data

| Role | Credentials |
| --- | --- |
| Buyer (cross-mediator, Arclight + Northstar) | phone `+919800000001` — OTP shown in dev response |
| Buyer (Arclight only) | `+919800000002` |
| Buyer (Northstar only) | `+919800000003` |
| Mediator owner (Arclight, ₹4/deal) | `owner@arclight.test` / `Mediator#12345` |
| Mediator verifier (Arclight) | `verifier@arclight.test` / `Mediator#12345` |
| Mediator payout ops (Arclight) | `payout@arclight.test` / `Mediator#12345` |
| Mediator owner (Northstar, ₹5/deal) | `owner@northstar.test` / `Mediator#12345` |
| Platform admin | `admin@mirex.test` / `Admin#12345` |

Invite codes: `ARCLIGHT25`, `NORTHSTAR25`. Seed includes a pending payout import `seller_payout_pending.csv` (8 rows) covering matched, already-paid, amount mismatch, unknown order, duplicate-in-file, invalid future date, and formula injection.

## Tests & verification

```powershell
# Backend unit + integration + security PoCs (57 tests, includes 19 security tests)
.venv\Scripts\python.exe -m pytest -q
.venv\Scripts\python.exe -m pytest tests/security -q

# Frontend typecheck + production build
Push-Location apps/web; npx tsc --noEmit; npm run build; Pop-Location

# Full Playwright E2E (embedded Postgres + API + web + system Chrome)
# Runs desktop-chrome (1440x900) and mobile-chrome (390x844).
.venv\Scripts\python.exe infra\dev\run_e2e.py
# Useful subsets:
.venv\Scripts\python.exe infra\dev\run_e2e.py --project=desktop-chrome
.venv\Scripts\python.exe infra\dev\run_e2e.py --build -g "full lifecycle"

# Regenerate shared OpenAPI contract
.venv\Scripts\python.exe apps\api\scripts\export_openapi.py
```

Notes:
- The E2E harness uses web port **3100** by default (`E2E_WEB_PORT`) to avoid colliding with another local app on 3000; API stays on 8000. Override with `E2E_WEB_PORT`.
- Playwright resets + reseeds the database before each test via `infra/seed/seed_demo.py --reset`, so tests are deterministic and can run in any order/project.
- `run_e2e.py` starts `next start` using the existing production build; pass `--build` after frontend changes.

## Production configuration (mirex.vfinite.com)

Copy `.env.example` and fill real secrets. `APP_ENV=production` enforces fail-fast guards in `apps/api/app/config.py`:

- `DATABASE_URL` — Neon PostgreSQL connection string (with `sslmode=require`).
- `JWT_SECRET` (≥ 32 random chars) and `OTP_PEPPER` (≥ 16 random chars).
- `OTP_DEV_MODE=false`, `COOKIE_SECURE=true`, `STORAGE_BACKEND=r2`.
- `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` (Cloudflare R2).
- `SMS_WEBHOOK_URL` (+ optional `SMS_API_KEY`, `SMS_SENDER_ID`) — the production OTP SMS adapter POSTs `{phone, message, sender_id}` with `Authorization: Bearer <SMS_API_KEY>`.
- `WEB_ORIGIN=https://mirex.vfinite.com`, `API_PUBLIC_URL=https://mirex.vfinite.com` (or your API subdomain), `NEXT_PUBLIC_API_URL`.

Apply `infra/migrations/001_init_mirex.sql` to Neon, then create the first platform admin (the seed script is for local/demo only; never run demo credentials in production).

See [docs/HANDOFF.md](docs/HANDOFF.md) for exact missing secrets, runbook, and the resume prompt.
