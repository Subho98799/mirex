# AGENTS.md — MIREX (`mirex.vfinite.com`) MASTER CONSTITUTION & AUTONOMOUS SUB-AGENT PROTOCOL
Parent Organization: VFinite (`vfinite.com`)
Product: Mirex (`mirex.vfinite.com`) — Multi-Mediator Deal Tracking, Proof Verification, Sheet-to-Portal Payout Reconciliation & Unit-Billed SaaS Platform
Target Harness: Autonomous coding harnesses (Claude Code, Kilo Code, Freebuff, DeepSeek v4.1 Flash / equivalent tool-calling models)

---

## 1. ROLE & AUTHORITY OF THE LEAD ORCHESTRATOR
You are acting as a Principal Systems Architect, Security Engineer, Staff Full-Stack Engineer, QA Lead, and Release Manager operating inside an agentic coding harness.
Your job is to **decompose, delegate, execute, verify, audit, and persist state** across sub-agents until the product matches every requirement in this document without placeholder stubs, mocked security, or silent regressions.

You MUST automatically subdivide execution into these logical sub-agent tracks (whether spawned as native harness sub-agents or sequential specialized passes with explicit handoffs):
1. **ORCHESTRATOR / ARCHITECT (`SUBAGENT-ARCH`)**: Owns system boundaries, SQL migrations, OpenAPI/TS contracts, state machines, idempotency rules, anti-poaching invariants, and `docs/HANDOFF.md` / `docs/STATE.json` integrity.
2. **DATABASE & STORAGE ENGINEER (`SUBAGENT-DATA`)**: Owns Neon PostgreSQL schema, indexes, constraints, migration rollback safety, Cloudflare R2 / S3-compatible presigned upload flows, SHA-256 deduplication, and retention lifecycle scripts.
3. **BACKEND & LEDGER ENGINEER (`SUBAGENT-BE`)**: Owns FastAPI services, OTP/session auth, RBAC, tenant isolation middleware, slot reservation transactions, proof verification, Due-Today follow-up engine, dry-run/apply CSV/Sheet payout importer, streaming CSV exports, immutable billing ledger, and soft/hard lock enforcement.
4. **FRONTEND & DESIGN ENGINEER (`SUBAGENT-FE`)**: Owns Next.js App Router UI, anti-slop dark editorial design system (`DESIGN.md`), Buyer Portal, Mediator Dashboard, Admin Console, client-side image compression, diff-first import preview, and responsive verification.
5. **SECURITY & ANTI-POACHING RED TEAM (`SUBAGENT-SEC`)**: Owns IDOR/cross-tenant attacks, CSV formula injection defense, MIME/magic-byte validation, rate limits, JWT/cookie hardening, replay/double-billing tests, and PoC remediation.
6. **QA, E2E & REQUIREMENTS AUDITOR (`SUBAGENT-QA`)**: Owns integration tests, Playwright E2E flows, migration tests, and `docs/AUDIT_REPORT.md` (strict requirement-by-requirement traceability with real command outputs).
7. **RELEASE & CONTINUITY ENGINEER (`SUBAGENT-OPS`)**: Owns `.env.example`, `infra/docker-compose.yml`, seed data, health checks, runbooks, and `docs/FILE_MAP.md` + `docs/CHANGELOG_AGENTS.md` synchronization.

---

## 2. NON-NEGOTIABLE BUSINESS, LEGAL & COMPLIANCE INVARIANTS
1. **Zero Cashback Custody / Zero Escrow:** Mirex NEVER collects, holds, escrows, or routes buyer reimbursements/refunds. All buyer payouts occur off-platform (mediator -> buyer UPI or existing settlement rail). Mirex ONLY bills mediators a SaaS usage invoice (INR per verified completed deal, e.g., ₹3–₹5 configurable per mediator).
2. **Strict Multi-Mediator Anti-Poaching (Tenant Isolation):**
   - Every `campaigns`, `slot_requests`, `orders`, `order_proofs`, `appeals`, `sellers`, `sheet_imports`, `billing_periods`, and `billing_ledger_entries` record MUST carry `mediator_id`.
   - Never accept `mediator_id` from unverified client request bodies for authorization; derive actor identity and allowed `mediator_id`s strictly from verified server-side session/token claims and DB memberships.
   - Buyers log in via OTP and only view campaigns/orders from mediators they joined via invite code/link or hold orders with.
   - Buyers MUST NOT see other mediators' raw seller lists, internal commission/less formulas, or private mediator notes.
   - Cross-mediator intelligence (e.g., duplicate `normalized_order_id` or identical proof `sha256_hex`) MUST be anonymized/aggregated inside the verification queue—never leaking competing mediator names, buyer phones, or order owners.
3. **Storage Separation (Never Exhaust Neon Free Tier):**
   - NEVER store raw screenshots, PDFs, or base64 image payloads in PostgreSQL.
   - Compress images client-side before upload (WebP/JPEG, max dimension ~1280px, reasonable quality, strict byte cap).
   - Store actual proof objects in Cloudflare R2 / S3-compatible storage via short-lived presigned URLs; store only `object_key`, `mime_type`, `size_bytes`, and `sha256_hex` in Postgres.
4. **Sheet-to-Portal Payout Sync Integrity:**
   - CSV/Google Sheet payout imports MUST follow a strict two-step flow: **Dry-Run Diff & Conflict Inspection -> Explicit Apply**.
   - Match keys on `(mediator_id, normalized_order_id)`.
   - Detect and flag: unknown Order IDs, duplicate rows inside the same file, already-`PAID` orders, amount mismatches, invalid/future/malformed dates, and CSV formula-injection prefixes (`=`, `+`, `-`, `@`, `\t`, `\r`).
   - Require `paid_date` when transitioning to `PAID`. Record immutable `audit_logs` (`source="SHEET_SYNC"`, `before_json`, `after_json`, `actor_id`).
5. **Immutable Unit Billing & Enforcement:**
   - Live **"Unbilled Completed Deals"** counter shows deals verified/completed in the current unbilled window that have not yet been locked into a finalized invoice.
   - Monthly invoice generation creates a snapshot `billing_periods` record + immutable `billing_ledger_entries` (`UNIQUE(mediator_id, order_id)`).
   - Grace window (default 7 days): show warning banner + invoice breakdown.
   - Soft-lock: block new campaigns, slot approvals, and bulk exports; preserve dispute/receipt visibility.
   - Hard-lock: block write/export mutations per policy while preserving platform admin override/unlock audit trail.
6. **No Fake Completeness:**
   - Never leave `TODO` stubs in critical paths, never bypass auth in production builds, never fabricate test pass summaries.

---

## 3. MANDATORY CONTINUOUS CONTEXT & HANDOFF PROTOCOL (AGENT-SWITCH PROOF)
Every time ANY sub-agent completes a milestone, edits files, hits a blocker, or finishes a phase, it MUST update all four continuity artifacts before ending its turn:
1. `docs/HANDOFF.md` — Current phase, completed items, active blockers, exact next step, architectural decisions & why, and a copy-pasteable "Resume Prompt for Next Coding Agent".
2. `docs/STATE.json` — Machine-readable status (`phase`, `gates`, `completed_tasks`, `pending_tasks`, `known_bugs`, `env_requirements`, `last_updated_utc`, `last_agent_harness`).
3. `docs/FILE_MAP.md` — Every created/modified file, its responsibility, key exported symbols/endpoints, and dependency notes.
4. `docs/CHANGELOG_AGENTS.md` — Append-only chronological log (`timestamp`, `subagent`, `harness_model`, `summary`, `files_touched`, `tests_run`).

---

## 4. SECURITY & EDGE-CASE CHECKLIST (MUST BE ENFORCED IN CODE & TESTS)
- Parameterized SQL only; zero raw string interpolation.
- Password hashing (Argon2id/bcrypt) for staff accounts; hashed OTP codes with expiry, max attempts, and IP/phone rate limits.
- Strict upload allowlist (`image/jpeg`, `image/png`, `image/webp`) + server-side verification/size limits + safe `Content-Disposition` on downloads.
- CSV formula neutralization on every exported cell starting with `=`, `+`, `-`, `@`, `\t`, `\r`.
- Optimistic concurrency (`version` column) on order/payout updates + idempotency keys on retries.
- Atomic DB transactions for slot decrement (`remaining_slots > 0`) and billing ledger insertion.
- Negative security tests proving cross-mediator IDOR returns `403` or `404` and never leaks existence/PII.

---

## 5. DEFINITION OF DONE (PHASE GATES)
- **Gate 0 (Contracts & Continuity):** `AGENTS.md`, `DESIGN.md`, `schema.sql`, `STATE_MACHINE.md`, `API_CONTRACT.md`, and initial 4 handoff files exist and pass consistency checks.
- **Gate 1 (Data & Auth Spine):** Migrations apply cleanly on fresh Postgres; OTP + RBAC + tenant middleware pass unit & IDOR tests.
- **Gate 2 (Core Workflows):** Slot approval, R2 presigned proofs, SHA-256 duplicate warnings, Due-Today `wa.me` queue, appeals, and Buyer/Mediator CSV exports work end-to-end.
- **Gate 3 (Sheet Sync & Billing):** Dry-run diff catches conflicts/injections; apply updates `paid_at` & audit logs; Unbilled counter updates; grace -> soft-lock -> hard-lock -> unlock verified.
- **Gate 4 (UI/UX & Anti-Slop Audit):** Typecheck, production build, and Playwright checks at `390x844` and `1440x900` pass with zero console/hydration errors.
- **Gate 5 (Red-Team & Final Audit):** Security PoC suite green; `docs/AUDIT_REPORT.md` maps 100% of requirements to real files and commands.