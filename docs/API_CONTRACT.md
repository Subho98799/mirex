# MIREX — API Contract

Machine-readable contract: [`packages/contracts/openapi.json`](../packages/contracts/openapi.json) (OpenAPI 3.1, **51 paths / 55 operations**, exported by `apps/api/scripts/export_openapi.py`).
Shared TypeScript payloads: [`packages/contracts/src/types.ts`](../packages/contracts/src/types.ts).
Live docs when running: `http://localhost:8000/api/docs`.

---

## 1. Conventions

- **Base URL:** `http://localhost:8000` locally; production API origin for `mirex.vfinite.com`.
- **Content types:** JSON (`application/json`) except CSV upload (`multipart/form-data`), CSVs (`text/csv; charset=utf-8`), and direct local proof uploads (raw body with signed URL).
- **Auth:** `mirex_session` HttpOnly cookie **or** `Authorization: Bearer <access_token>`. Roles: `buyer`, `mediator_user` (`owner | verifier | payout_ops`), `platform_admin`.
- **Error shape:**
  ```json
  { "detail": { "code": "BILLING_SOFT_LOCKED", "message": "Human-readable message", "...": "optional context" } }
  ```
  Validation errors (422) use `{ "detail": { "code": "VALIDATION_ERROR", "message": "...", "errors": [...] } }`.
- **Idempotency:** every mutating endpoint accepts `Idempotency-Key` (1–128 printable ASCII). Replays return the stored response with header `Idempotent-Replayed: true`. Reusing a key with a different payload → `409 IDEMPOTENCY_KEY_REUSED`.
- **Optimistic concurrency:** order mutations require `expected_version` **or** `Idempotency-Key`; otherwise `428 PRECONDITION_REQUIRED`. Version mismatch → `409 VERSION_CONFLICT` with `current_version`.
- **Tenant scoping:** `mediator_id` / `buyer_id` come only from verified session claims. Cross-tenant resources return `404 NOT_FOUND` with the same body as non-existent IDs.
- **CSV exports:** every cell is sanitized (`= + - @ \t \r` prefixed with `'`), `Content-Disposition: attachment; filename="…"`, `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`.
- **Money:** all amounts are integer paise (`amount_paise`, `rate_paise_per_deal`, `refund_paise`); INR appears only in UI/CSV formatting.

---

## 2. Endpoint reference

### 2.1 Meta
| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| GET | `/` | public | Service banner |
| GET | `/api/health` | public | DB check (`SELECT 1`), env, storage backend; 503 if DB down |

### 2.2 Auth (`routers/auth.py`)
| Method | Path | Auth | Request → Response |
| --- | --- | --- | --- |
| POST | `/api/auth/buyer/otp/request` | public | `{phone}` → `{ok, phone_e164, expires_in_seconds, dev_otp?}`. Phone/IP rate limits; `dev_otp` only when `OTP_DEV_MODE=true` and non-production. |
| POST | `/api/auth/buyer/otp/verify` | public | `{phone, code, display_name?}` → `{access_token, token_type, principal, buyer}` + HttpOnly cookie. Wrong code increments attempts (max 5); single-use. |
| POST | `/api/auth/mediator/login` | public | `{email, password}` → `{access_token, principal, mediator}`; suspended/inactive → 403/401. |
| POST | `/api/auth/admin/login` | public | `{email, password}` → `{access_token, principal}`. |
| POST | `/api/auth/logout` | public | Clears cookie → `{ok: true}`. |
| GET | `/api/auth/me` | any session | Principal + (for mediator) `mediator: {name, invite_code, lock_state, rate_paise_per_deal, billing_grace_days}`. |

### 2.3 Invites, memberships & sellers (`routers/mediators.py`)
| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| GET | `/api/invites/{invite_code}` | public | Active mediator preview + active campaigns with slots (no sellers/PII). |
| POST | `/api/buyer/join` | buyer | `{invite_code}` → membership upsert; audit `BUYER_JOINED`. |
| GET | `/api/buyer/memberships` | buyer | Joined workspaces + active campaign counts. |
| GET | `/api/mediator/sellers` | mediator | Own sellers only. |

### 2.4 Campaigns & slots (`routers/campaigns.py`)
| Method | Path | Auth / permission | Notes |
| --- | --- | --- | --- |
| GET | `/api/campaigns` | buyer | Active campaigns with slots from joined mediators (or mediators with an existing slot request). Excludes sellers/notes. |
| GET | `/api/mediator/campaigns` | mediator | Own campaigns + seller name + pending slot count. |
| POST | `/api/mediator/campaigns` | owner (`campaigns.write`), soft-lock | Creates campaign (`201`). |
| PATCH | `/api/mediator/campaigns/{id}` | owner, hard-lock | Toggle `is_active`, edit `rules_text`. |
| POST | `/api/slot-requests` | buyer | `{campaign_id, reviewer_name?, note?}` → `201 {slot_request, order_id, order_status:"REQUESTED"}`. Requires membership. |
| GET | `/api/buyer/slot-requests` | buyer | Own requests + campaign/order status. |
| GET | `/api/mediator/slot-requests?status=` | mediator | Own requests with buyer name/phone, campaign, order status/version. |
| POST | `/api/slot-requests/{id}/decide` | `slots.decide` (owner/verifier), soft-lock | `{decision:"approve"|"reject", note?}`. Approve atomically decrements `remaining_slots > 0`; returns `{slot_request, order, remaining_slots}`. `409 SLOT_UNAVAILABLE` / `ALREADY_DECIDED`. |

### 2.5 Orders (`routers/orders.py`)
| Method | Path | Auth / permission | Notes |
| --- | --- | --- | --- |
| GET | `/api/buyer/orders` | buyer | Own orders (no seller/private notes) + `summary {order_count, total_paid_paise, pending_refund_paise, received_paise}`. |
| GET | `/api/buyer/orders/{id}` | buyer (own) | Order + proofs (signed preview URLs) + appeals. |
| POST | `/api/orders/{id}/submit-order` | buyer (own) | `{marketplace_order_id, paid_amount_paise, ordered_at, delivered_at?, upi_id?, whatsapp_number?, reviewer_name?, expected_version?}`. Requires version or idempotency. → `{order, dedup}`. |
| POST | `/api/orders/{id}/transition` | mediator `orders.write` / admin, hard-lock (mediator) | `{to_status, expected_version?, paid_at?, payout_method?, payout_ref?}`. Strict state machine; `PAID` requires `paid_at`, inserts billing ledger entry in same transaction. |
| GET | `/api/mediator/orders` | mediator | Own orders; filters `status`, `campaign_id`, `seller_id`, `search`, `limit`. |
| GET | `/api/mediator/orders/{id}` | mediator (own) | Full detail incl. private notes, buyer contact, proofs, appeals, aggregated dedup flags. |

### 2.6 Proofs, storage & verification queue (`routers/proofs.py`)
| Method | Path | Auth / permission | Notes |
| --- | --- | --- | --- |
| POST | `/api/proofs/presign` | buyer (own order) | `{order_id, stage, mime_type, size_bytes}`. Allowlist `image/jpeg|png|webp`, `1 ≤ size ≤ 3,145,728`, workflow-state check → `{object_key, upload_url, method:"PUT", headers, expires_in}`. |
| PUT | `/api/storage/local/{object_key}` | signed URL (dev/test only) | Verifies HMAC signature + expiry + MIME + `Content-Type` + size ≤ cap + magic bytes; writes object; returns `{size_bytes, sha256_hex}`. Not available with R2/production. |
| GET | `/api/storage/local/{object_key}` | signed URL (dev/test only) | Inline preview; safe headers. |
| POST | `/api/proofs/commit` | buyer (own order) | `{order_id, stage, object_key, mime_type, size_bytes, sha256_hex, review_url?, expected_version?}`. Requires version or idempotency. Verifies key prefix ownership, stored size, magic bytes, full SHA-256; inserts proof + status advance + audit → `201 {proof, dedup, order_status, order_version}`. |
| POST | `/api/proofs/{proof_id}/review` | `proofs.review` (owner/verifier), hard-lock | `{decision:"approve"|"reject", reviewer_note?, expected_version?}`. Requires version or idempotency; advances status per `STATE_MACHINE.md`. |
| GET | `/api/mediator/queue?limit=` | mediator | Recent own orders (pending proofs prioritized) with proofs/preview URLs, appeals, `pending_proof_count`, `pending_stages` (distinct stages waiting for review in workflow order; appeal-stage proofs only count while an appeal is open), aggregated `dedup`. |
| GET | `/api/mediator/proofs/{proof_id}/url` | mediator (own) | Fresh signed preview URL. |

### 2.7 Appeals (`routers/appeals.py`)
| Method | Path | Auth / permission | Notes |
| --- | --- | --- | --- |
| POST | `/api/orders/{id}/appeals` | buyer (own, post-order state) | `{reason}` → `201 {appeal, order}`; order → `APPEAL_OPEN`, stores `prior_order_status`. |
| GET | `/api/orders/{id}/appeals` | buyer (own) | Own appeals for order. |
| GET | `/api/mediator/appeals?status=` | mediator | Own appeals with buyer + order info. |
| POST | `/api/mediator/appeals/{id}/resolve` | `orders.write` (owner/verifier/payout_ops), hard-lock | `{status:"resolved"|"rejected", resolution_note, expected_version?}`. Requires version or idempotency. Resolved → `SELLER_APPROVED`; rejected → prior status. |

### 2.8 Sheet-to-portal payout sync (`routers/sheet_imports.py`)
| Method | Path | Auth / permission | Notes |
| --- | --- | --- | --- |
| POST | `/api/mediator/imports/dry-run` | `imports.write` (owner/payout_ops), hard-lock | Multipart (`file` or `text`, optional `seller_id`, `source_type`) or JSON `{rows_text|csv_text, filename?, seller_id?, source_type?}` → `201` diff summary + rows. Never mutates orders. |
| POST | `/api/mediator/imports/{import_id}/apply` | `imports.write`, hard-lock | JSON optional `{force_override_row_ids:[uuid]}`. Transactional apply of matched rows + explicitly force-overridden `amount_mismatch` rows; writes PAID/paid_at/payout_*, ledger entries, audit logs. Idempotent replay; `409 IMPORT_ALREADY_APPLIED`. |
| GET | `/api/mediator/imports?limit=` | `imports.write` | Own import history (each item includes `import_id`). |
| GET | `/api/mediator/imports/{import_id}` | `imports.write` | Own import + rows (incl. applied order info). |

### 2.9 Exports & follow-ups (`routers/exports.py`, `routers/followups.py`)
| Method | Path | Auth / permission | Notes |
| --- | --- | --- | --- |
| GET | `/api/buyer/orders/export.csv` | buyer | Streaming CSV of the buyer's own orders; all cells sanitized. |
| GET | `/api/mediator/exports/seller.csv` | `exports.read`, **soft-lock** | Streaming CSV scoped to own mediator; filters `seller_id`, `campaign_id`, `status`, `date_from`, `date_to` (ordered date). All cells sanitized. |
| GET | `/api/mediator/exports/order-forms.csv` | `exports.read`, **soft-lock** | Order-form sheet: one row per deal with a submitted order form (`marketplace_order_id` not null), scoped to own mediator; filters `seller_id`, `campaign_id`, `status`, `order_id`, `date_from`, `date_to`. Columns include order fields, `custom_fields_json`, `order_screenshot_status` (latest order-stage proof status or `missing`), deal status and refund/payout fields. All cells sanitized. |
| GET | `/api/mediator/exports/reviews.csv` | `exports.read`, **soft-lock** | Completed review/rating sheet: one row per deal with an approved `review`-stage proof, scoped to own mediator; same filters as order-forms. Columns include `review_url`, `review_status` (`approved`), `review_submitted_at`, delivery date, expected refund, deal status, refund paid date/payout fields. All cells sanitized. |
| GET | `/api/mediator/followups?bucket=all|due_today|overdue|missing_proof|missing_upi` | `followups.read` | Own orders with `return_due_at <= today(IST)`, missing `final_no_return` proof or missing `upi_id`, `status != PAID`; includes safe message template + `https://wa.me/...` URL. |

### 2.10 Billing (`routers/billing.py`)
| Method | Path | Auth / permission | Notes |
| --- | --- | --- | --- |
| GET | `/api/mediator/billing/summary` | `billing.read` (owner/payout_ops) | `{unbilled_completed_deals, estimated_unbilled_paise, rate_paise_per_deal, lock_state, grace_days, open_invoices, invoices, unbilled_entries, today}`. |

### 2.11 Admin (`routers/admin.py`)
| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| GET | `/api/admin/overview` | admin | Platform counts, unbilled/open/paid totals, collision alert count, recent audit. |
| GET | `/api/admin/mediators` | admin | Mediators + unbilled counts/amounts, open invoices, campaign/order/buyer counts. |
| POST | `/api/admin/mediators` | admin | Provision tenant + owner (`201`); unique slug/invite/email → `409 MEDIATOR_ALREADY_EXISTS`. |
| PATCH | `/api/admin/mediators/{id}` | admin | Edit `name`, `rate_paise_per_deal`, `billing_grace_days`, `status`; audited. |
| POST | `/api/admin/billing/generate-invoice` | admin | `{mediator_id, period_start?, period_end?}`; blank dates → prior calendar month IST. Snapshots unbilled entries into a new `invoiced` period. `409 PERIOD_ALREADY_INVOICED` / `NO_UNBILLED_DEALS`. |
| GET | `/api/admin/billing?mediator_id=&status=` | admin | Periods + summary totals. |
| POST | `/api/admin/billing/periods/{id}/mark-paid` | admin | `{invoice_ref?}` → period `paid`; audited. |
| POST | `/api/admin/mediators/{id}/lock-state` | admin | `{lock_state, reason?}` → updates mediator + open periods; audited `LOCK_STATE_CHANGED`. |
| GET | `/api/admin/alerts` | admin | Anonymized aggregate collision alerts only (no names/IDs/PII/hashes). |
| GET | `/api/admin/audit-logs?mediator_id=&entity_type=&action=&limit=` | admin | Append-only audit trail + before/after JSON. |

---

## 3. Error code index

| HTTP | Codes |
| --- | --- |
| 400 | `INVALID_IDEMPOTENCY_KEY`, `INVALID_OBJECT_KEY` |
| 401 | `UNAUTHENTICATED`, `INVALID_TOKEN`, `INVALID_CREDENTIALS`, `ACCOUNT_NOT_FOUND`, `ACCOUNT_INACTIVE`, `OTP_NOT_FOUND`, `OTP_EXPIRED`, `INVALID_OTP` |
| 403 | `BUYER_ONLY`, `MEDIATOR_ONLY`, `ADMIN_ONLY`, `FORBIDDEN_ROLE`, `FORBIDDEN`, `MEDIATOR_SUSPENDED`, `INVALID_UPLOAD_SIGNATURE`, `INVALID_DOWNLOAD_SIGNATURE` |
| 404 | `NOT_FOUND` (generic for missing and cross-tenant IDs) |
| 409 | `VERSION_CONFLICT`, `INVALID_STATE`, `INVALID_TRANSITION`, `DUPLICATE_ORDER_ID`, `SLOT_UNAVAILABLE`, `ALREADY_DECIDED`, `IDEMPOTENCY_KEY_REUSED`, `IDEMPOTENCY_CONFLICT`, `ALREADY_REVIEWED`, `APPEAL_NOT_ALLOWED`, `APPEAL_EXISTS`, `ALREADY_RESOLVED`, `NO_OPEN_APPEAL`, `IMPORT_ALREADY_APPLIED`, `IMPORT_NOT_APPLICABLE`, `PERIOD_ALREADY_INVOICED`, `NO_UNBILLED_DEALS`, `ALREADY_PAID`, `MEDIATOR_ALREADY_EXISTS` |
| 413 | `FILE_TOO_LARGE`, `IMPORT_TOO_LARGE` |
| 415 | `UNSUPPORTED_MEDIA_TYPE`, `CONTENT_TYPE_MISMATCH`, `INVALID_FILE_CONTENT` (upload PUT), `UNSUPPORTED_MEDIA_TYPE` (import content type) |
| 422 | `VALIDATION_ERROR` (Pydantic), `INVALID_PHONE`, `INVALID_ORDER_ID`, `INVALID_DATES`, `INVALID_STAGE`, `INVALID_SHA256`, `INVALID_REVIEW_URL`, `SIZE_MISMATCH`, `CHECKSUM_MISMATCH`, `OBJECT_NOT_UPLOADED`, `INVALID_FILE_CONTENT` (commit magic), `PAID_AT_REQUIRED`, `INVALID_STATUS`, `INVALID_DECISION`, `INVALID_BUCKET`, `INVALID_PERIOD`, `INVALID_LOCK_STATE`, `INVALID_DATE_RANGE`, `EMPTY_IMPORT`, `INVALID_CSV_HEADER`, `INVALID_SOURCE_TYPE`, `INVALID_ENCODING`, `INVALID_JSON`, `INVALID_UUID`, `INVALID_SLOTS` |
| 423 | `BILLING_SOFT_LOCKED`, `BILLING_HARD_LOCKED` |
| 428 | `PRECONDITION_REQUIRED` |
| 429 | `RATE_LIMITED`, `OTP_RATE_LIMITED`, `OTP_ATTEMPTS_EXCEEDED` |
| 502/503 | `SMS_DELIVERY_FAILED`, `SMS_NOT_CONFIGURED`, `STORAGE_UNAVAILABLE` |

---

## 4. Dedup response contract (anti-poaching)

`dedup` objects returned by `submit-order`, `proofs/commit`, and queue/detail endpoints contain **exactly**:

```json
{
  "duplicate_in_tenant": true,
  "cross_mediator_collision_detected": false,
  "match_count_bucket": "1"
}
```

`match_count_bucket` ∈ `"0" | "1" | "2+"` counts matches **inside the caller's tenant** (excluding the current order/proof). Cross-tenant collisions are a boolean only — never a count, name, ID, buyer phone, or raw hash.
