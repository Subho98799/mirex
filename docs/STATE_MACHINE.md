# MIREX — Order State Machine & Concurrency Rules

Implementation: `apps/api/app/state_machine.py` (unit-tested in `apps/api/tests/test_units.py`, exercised end-to-end in `apps/api/tests/test_workflows.py` and Playwright).

---

## 1. States

```text
REQUESTED
   │  mediator approves slot (atomic remaining_slots - 1)
   ▼
SLOT_APPROVED
   │  buyer submits marketplace order + payout details
   ▼
ORDER_SUBMITTED ──(review proof approved by mediator)──▶ REVIEW_SUBMITTED
   │                                                          │
   │                                                          ▼
   │                                             RETURN_WINDOW_PENDING
   │                                                          │ buyer uploads final_no_return proof
   │                                                          ▼
   │                                             FINAL_PROOF_SUBMITTED
   │                                                          │ final proof approved by mediator
   │                                                          ▼
   │                                                   SELLER_APPROVED
   │                                                          │ manual payout / transition / sheet sync
   ▼                                                          ▼
 APPEAL_OPEN ◀── (buyer opens appeal from any post-order state) ── PAID (terminal)
   │
   ├── resolved  ──▶ SELLER_APPROVED
   ├── rejected  ──▶ prior_order_status (stored on appeals row)
   └── other allowed: ORDER_SUBMITTED, REVIEW_SUBMITTED, RETURN_WINDOW_PENDING,
                     FINAL_PROOF_SUBMITTED, PAID, REJECTED, CANCELLED
```

Terminal states: `PAID`, `REJECTED`, `CANCELLED` (no outgoing transitions).

Post-order states (appealable): `ORDER_SUBMITTED`, `REVIEW_SUBMITTED`, `RETURN_WINDOW_PENDING`, `FINAL_PROOF_SUBMITTED`, `SELLER_APPROVED`.

---

## 2. Allowed transitions (portal `/api/orders/{id}/transition` and internal helpers)

| From | Allowed to |
| --- | --- |
| `REQUESTED` | `SLOT_APPROVED`, `REJECTED`, `CANCELLED` |
| `SLOT_APPROVED` | `ORDER_SUBMITTED`, `CANCELLED`, `REJECTED` |
| `ORDER_SUBMITTED` | `REVIEW_SUBMITTED`, `APPEAL_OPEN`, `REJECTED`, `CANCELLED` |
| `REVIEW_SUBMITTED` | `RETURN_WINDOW_PENDING`, `APPEAL_OPEN`, `REJECTED`, `CANCELLED` |
| `RETURN_WINDOW_PENDING` | `FINAL_PROOF_SUBMITTED`, `APPEAL_OPEN`, `REJECTED`, `CANCELLED` |
| `FINAL_PROOF_SUBMITTED` | `SELLER_APPROVED`, `APPEAL_OPEN`, `REJECTED`, `CANCELLED` |
| `SELLER_APPROVED` | `PAID`, `APPEAL_OPEN`, `REJECTED`, `CANCELLED` |
| `APPEAL_OPEN` | `ORDER_SUBMITTED`, `REVIEW_SUBMITTED`, `RETURN_WINDOW_PENDING`, `FINAL_PROOF_SUBMITTED`, `SELLER_APPROVED`, `PAID`, `REJECTED`, `CANCELLED` |
| `PAID` / `REJECTED` / `CANCELLED` | none (terminal) |

Any other transition raises `InvalidTransition` → HTTP `409 {"detail":{"code":"INVALID_TRANSITION", ...}}`.

`PAYABLE_STATES = {SELLER_APPROVED, APPEAL_OPEN}` (`assert_payable`). The generic transition endpoint and manual mark-paid drawer only allow paying from these states.

---

## 3. How each API action drives the state machine

### Slot request & decision (`routers/campaigns.py`)
1. Buyer `POST /api/slot-requests` (member of campaign's mediator; campaign active; slots remaining > 0): inserts `slot_requests` (`pending`) + `orders` (`REQUESTED`, `expected_refund_paise = campaign.refund_paise`, `whatsapp_number = buyer.phone_e164`). No slot is decremented yet.
2. Mediator `POST /api/slot-requests/{id}/decide` (permission `slots.decide`, soft/hard lock checked):
   - Locks `slot_requests`, `campaigns`, `orders` rows `FOR UPDATE`.
   - Approve: `UPDATE campaigns SET remaining_slots = remaining_slots - 1 WHERE ... AND remaining_slots > 0 RETURNING` — if no row → `409 SLOT_UNAVAILABLE` and the whole request rolls back. Then `slot_requests.status='approved'`, order `REQUESTED → SLOT_APPROVED`, version +1, audit.
   - Reject: `slot_requests.status='rejected'`, order `REQUESTED → REJECTED`, version +1, no slot decrement, audit.

### Buyer order submission (`POST /api/orders/{id}/submit-order`)
- Requires `expected_version` or `Idempotency-Key`.
- Order must belong to buyer and be `SLOT_APPROVED`.
- Normalizes marketplace order ID (trim, drop leading apostrophe, remove whitespace, uppercase). Duplicate in the same mediator → `409 DUPLICATE_ORDER_ID`; cross-mediator duplicates are allowed (for anonymized collision signals) because uniqueness is `(mediator_id, normalized_order_id)`.
- Computes `return_due_at = (delivered_at or ordered_at) + campaign.return_window_days`.
- Sets status `ORDER_SUBMITTED`, version +1, audit; returns aggregate `dedup` flags.

### Proof upload (`POST /api/proofs/presign` + `/commit`)
| Stage | Commit allowed when | Status after commit | Approval effect |
| --- | --- | --- | --- |
| `order` | `ORDER_SUBMITTED`, `REVIEW_SUBMITTED`, `RETURN_WINDOW_PENDING`, `FINAL_PROOF_SUBMITTED`, `SELLER_APPROVED` | unchanged | none |
| `review` | `ORDER_SUBMITTED` or `REVIEW_SUBMITTED` (re-upload) | `REVIEW_SUBMITTED` from `ORDER_SUBMITTED` | approved while `REVIEW_SUBMITTED` → `RETURN_WINDOW_PENDING` |
| `final_no_return` | `RETURN_WINDOW_PENDING` or `FINAL_PROOF_SUBMITTED` (re-upload) | `FINAL_PROOF_SUBMITTED` from `RETURN_WINDOW_PENDING` | approved while `FINAL_PROOF_SUBMITTED` → `SELLER_APPROVED` |
| `appeal` | `APPEAL_OPEN` and open/under-review appeal exists | unchanged | none |

- Proofs start `pending`; mediator review sets `approved` or `rejected` (`409 ALREADY_REVIEWED` on repeat). Rejected proofs leave the order in place so the buyer can re-upload (UI exposes “Re-upload”).
- Commit validates MIME allowlist, size ≤ 3,145,728 bytes, object-key prefix ownership, stored object existence, exact byte size, magic bytes, and full SHA-256 before inserting metadata, then runs dedup.
- Version increments only when commit changes order status (or when review approval changes it).

### Appeals (`routers/appeals.py`)
- `POST /api/orders/{id}/appeals` (buyer, own order, status in post-order states, no existing open/under-review appeal): inserts `appeals` with `prior_order_status = current status`, transitions order → `APPEAL_OPEN` (version +1), audit.
- `POST /api/mediator/appeals/{id}/resolve` (permission `orders.write`, hard lock checked, `expected_version` or idempotency):
  - `status='resolved'` → order `APPEAL_OPEN → SELLER_APPROVED`.
  - `status='rejected'` → order restores `prior_order_status` (fallback `SELLER_APPROVED` if prior not allowed).
  - Re-resolving → `409 ALREADY_RESOLVED`.

### Marking PAID & billing
Two paths insert the immutable ledger entry in the same DB transaction as the `PAID` update:

1. **Portal / admin transition** (`POST /api/orders/{id}/transition` → `PAID`):
   - Strict `assert_transition(current, 'PAID')` (only `SELLER_APPROVED` / `APPEAL_OPEN`).
   - Requires `paid_at` (`422 PAID_AT_REQUIRED`); `payout_method` defaults to `MANUAL`; `payout_ref` defaults to `MANUAL-{id[:8]}`.
   - `record_billing_entry(conn, mediator_id, order_id)` uses the mediator's current `rate_paise_per_deal`, `ON CONFLICT (mediator_id, order_id) DO NOTHING`.
   - Audit `ORDER_TRANSITION_{FROM}_TO_PAID` with before/after + ledger entry id.
2. **Sheet-to-portal reconciliation** (`sheet_sync_service.apply_import`):
   - Authoritative payout sync: a row is `matched` only when the normalized order ID exists in the mediator's workspace, the order is not `PAID`, and the sheet amount equals the expected refund (`expected_refund_paise`, or `paid_amount_paise` if zero).
   - Apply may move any matched non-PAID order that has a normalized ID (i.e. post-order) to `PAID`, sets `paid_at = parsed_paid_date`, `payout_method='SHEET_SYNC'`, `payout_ref = parsed_upi_ref` or `SHEET-{import}-{row}`, increments version, inserts ledger entry, writes audit `ORDER_PAID_VIA_SHEET` (`source='SHEET_SYNC'`).
   - This bypasses intermediate approval states intentionally because the payout sheet is the record that money moved; the generic transition endpoint remains strict.

---

## 4. Concurrency, idempotency & versioning

- **Optimistic locking:** `orders.version` increments on every status/mutation update (submit order, proof-driven status change, transition, sheet apply, appeal). Mutating endpoints compare `expected_version` when supplied and return `409 VERSION_CONFLICT` with `current_version`.
- **Idempotency:** `idempotency.run_idempotent` wraps mutating endpoints. When `Idempotency-Key` is present:
  - Key + canonical request payload are hashed; a repeat with the same payload returns the stored status/body with `Idempotent-Replayed: true` without re-running.
  - Same key with a different payload → `409 IDEMPOTENCY_KEY_REUSED`.
  - The idempotency row is inserted in the same connection/transaction as the mutations; concurrent duplicates fall back to replaying the winner.
- **Precondition:** order mutations (`submit-order`, `transition`, `proofs/commit`, `appeals/resolve`) require at least one of `expected_version` or `Idempotency-Key` → else `428 PRECONDITION_REQUIRED`. The frontend always sends `Idempotency-Key` on mutations and also passes `expected_version` where it has loaded the order.
- **Row locks:** slot decision, submit-order, proof commit/review, appeals, sheet apply, and invoice generation use `SELECT ... FOR UPDATE` on the affected order/appeal/import/mediator rows to prevent interleaved updates.

---

## 5. Terminal & edge cases

| Case | Result |
| --- | --- |
| Submit order on non-`SLOT_APPROVED` order | `409 INVALID_STATE` |
| Approve slot when `remaining_slots = 0` | `409 SLOT_UNAVAILABLE`, no partial writes |
| Duplicate order ID in same mediator | `409 DUPLICATE_ORDER_ID` |
| Duplicate order ID across mediators | allowed; dedup flags report `cross_mediator_collision_detected` only |
| Proof uploaded for another buyer's order | `404 NOT_FOUND` |
| Final proof rejected | order stays `FINAL_PROOF_SUBMITTED`; buyer re-uploads |
| Appeal on `PAID` order | `409 APPEAL_NOT_ALLOWED` |
| Transition `PAID` without `paid_at` | `422 PAID_AT_REQUIRED` |
| Re-apply import with same idempotency key | stored response replayed, no duplicate ledger entry |
| Re-apply import with new key | `409 IMPORT_ALREADY_APPLIED` |
| Update/delete attached billing ledger row | DB trigger raises `RaiseException` |
| Update/delete audit log row | DB trigger raises `RaiseException` |
| Hard-locked mediator write/export/import | `423 BILLING_HARD_LOCKED`; reads remain 200 |
| Soft-locked mediator campaign/slot/export | `423 BILLING_SOFT_LOCKED`; receipts/disputes remain readable |
