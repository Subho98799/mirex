from __future__ import annotations

import csv
import io
import json
from datetime import timedelta

import psycopg
import pytest

from app.services.billing_service import auto_advance_lock_state
from app.services.followup_service import today_ist
from tests.helpers import (
    admin_login,
    buyer_login,
    get_order,
    idem_headers,
    logout,
    mediator_login,
    tiny_png,
    upload_proof,
)


def _today():
    return today_ist()


def test_health_and_meta(client):
    r = client.get("/api/health")
    assert r.status_code == 200
    assert r.json()["status"] == "ok"
    assert r.json()["database"] == "ok"
    assert client.get("/").status_code == 200


def test_otp_rate_limit_attempts_and_session(client, db):
    phone = "+919811111111"
    r = client.post("/api/auth/buyer/otp/request", json={"phone": phone})
    assert r.status_code == 200
    code = r.json()["dev_otp"]
    assert r.json()["phone_e164"] == phone

    # Wrong code increments attempts and fails.
    bad = client.post("/api/auth/buyer/otp/verify", json={"phone": phone, "code": "000000" if code != "000000" else "111111"})
    assert bad.status_code == 401
    row = db.execute("SELECT attempts FROM otp_challenges WHERE phone_e164 = %s", (phone,)).fetchone()
    assert row["attempts"] == 1

    ok = client.post("/api/auth/buyer/otp/verify", json={"phone": phone, "code": code, "display_name": "Test Buyer"})
    assert ok.status_code == 200
    token = ok.json()["access_token"]
    # HttpOnly cookie set + Bearer token works.
    set_cookie = ok.headers.get("set-cookie", "")
    assert "mirex_session=" in set_cookie and "HttpOnly" in set_cookie
    me_cookie = client.get("/api/auth/me")
    assert me_cookie.status_code == 200 and me_cookie.json()["role"] == "buyer"
    logout(client)
    assert client.get("/api/auth/me").status_code == 401
    me_bearer = client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert me_bearer.status_code == 200
    # Reusing consumed OTP fails.
    replay = client.post("/api/auth/buyer/otp/verify", json={"phone": phone, "code": code})
    assert replay.status_code == 401

    # Phone-level OTP request rate limit (5 per 15 min).
    for _ in range(4):
        assert client.post("/api/auth/buyer/otp/request", json={"phone": phone}).status_code == 200
    limited = client.post("/api/auth/buyer/otp/request", json={"phone": phone})
    assert limited.status_code == 429
    assert limited.json()["detail"]["code"] == "OTP_RATE_LIMITED"


def test_staff_login_failures_and_invalid_tokens(client):
    assert client.post("/api/auth/mediator/login", json={"email": "owner@arclight.test", "password": "wrong"}).status_code == 401
    assert client.post("/api/auth/admin/login", json={"email": "admin@mirex.test", "password": "wrong"}).status_code == 401
    assert client.get("/api/mediator/campaigns").status_code == 401
    assert client.get("/api/mediator/campaigns", headers={"Authorization": "Bearer not-a-jwt"}).status_code == 401
    bad = mediator_login(client)
    me = client.get("/api/auth/me")
    assert me.status_code == 200
    me_body = me.json()
    assert me_body["email"] == "owner@arclight.test"
    assert me_body["mediator"]["invite_code"] == "ARCLIGHT25"
    tampered = bad["access_token"][:-2] + "xx"
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {tampered}"}).status_code == 401


def test_full_order_lifecycle(client, db, seeded):
    today = _today()
    buyer_login(client, "+919800000001")
    campaigns = client.get("/api/campaigns").json()["campaigns"]
    camp = next(c for c in campaigns if "Amazon Home Essentials" in c["title"])
    remaining_before = camp["remaining_slots"]

    r = client.post(
        "/api/slot-requests",
        json={"campaign_id": camp["id"], "reviewer_name": "Aarav S.", "note": "Please approve"},
        headers=idem_headers(),
    )
    assert r.status_code == 201, r.text
    sr_id = r.json()["slot_request"]["id"]
    order_id = r.json()["order_id"]
    assert r.json()["order_status"] == "REQUESTED"

    detail = client.get(f"/api/buyer/orders/{order_id}").json()["order"]
    assert detail["status"] == "REQUESTED"
    # Buyer must never receive seller ids or private mediator notes.
    assert "notes" not in detail and "seller_id" not in detail

    mediator_login(client)
    pending = client.get("/api/mediator/slot-requests?status=pending").json()["slot_requests"]
    assert any(s["id"] == sr_id for s in pending)
    dec = client.post(f"/api/slot-requests/{sr_id}/decide", json={"decision": "approve", "note": "ok"}, headers=idem_headers())
    assert dec.status_code == 200, dec.text
    assert dec.json()["order"]["status"] == "SLOT_APPROVED"
    assert dec.json()["remaining_slots"] == remaining_before - 1
    assert client.get("/api/mediator/campaigns").json()["campaigns"][0]["remaining_slots"] <= remaining_before

    # Buyer uploads the mandatory order screenshot, then submits order details.
    buyer_login(client, "+919800000001")
    order = get_order(client, order_id)
    assert order["version"] == 2
    order_proof = upload_proof(client, order_id, "order", tiny_png((1, 2, 3)))
    assert order_proof["commit"].status_code == 201, order_proof["commit"].text
    assert order_proof["commit"].json()["order_status"] == "SLOT_APPROVED"
    assert order_proof["commit"].json()["order_version"] == 2
    sub = client.post(
        f"/api/orders/{order_id}/submit-order",
        json={
            "marketplace_order_id": " amz-7777 ",
            "paid_amount_paise": 199900,
            "ordered_at": (today - timedelta(days=2)).isoformat(),
            "delivered_at": (today - timedelta(days=1)).isoformat(),
            "upi_id": "aarav@okaxis",
            "whatsapp_number": "+919800000001",
            "expected_version": 2,
        },
        headers=idem_headers(),
    )
    assert sub.status_code == 200, sub.text
    assert sub.json()["order"]["status"] == "ORDER_SUBMITTED"
    assert sub.json()["order"]["normalized_order_id"] == "AMZ-7777"
    assert set(sub.json()["dedup"].keys()) == {"duplicate_in_tenant", "cross_mediator_collision_detected", "match_count_bucket"}

    # Review proof -> REVIEW_SUBMITTED
    up1 = upload_proof(client, order_id, "review", tiny_png((10, 20, 30)))
    assert up1["commit"].status_code == 201, up1["commit"].text
    assert up1["commit"].json()["order_status"] == "REVIEW_SUBMITTED"
    proof1 = up1["commit"].json()["proof"]["id"]
    assert up1["commit"].json()["order_version"] == 4

    mediator_login(client)
    rev1 = client.post(f"/api/proofs/{proof1}/review", json={"decision": "approve", "reviewer_note": "Looks good"}, headers=idem_headers())
    assert rev1.status_code == 200, rev1.text
    assert rev1.json()["order_status"] == "RETURN_WINDOW_PENDING"
    assert rev1.json()["order_version"] == 5

    buyer_login(client, "+919800000001")
    up2 = upload_proof(client, order_id, "final_no_return", tiny_png((40, 50, 60)))
    assert up2["commit"].status_code == 201, up2["commit"].text
    assert up2["commit"].json()["order_status"] == "FINAL_PROOF_SUBMITTED"
    proof2 = up2["commit"].json()["proof"]["id"]
    assert up2["commit"].json()["order_version"] == 6

    mediator_login(client)
    rev2 = client.post(f"/api/proofs/{proof2}/review", json={"decision": "approve"}, headers=idem_headers())
    assert rev2.status_code == 200, rev2.text
    assert rev2.json()["order_status"] == "SELLER_APPROVED"
    assert rev2.json()["order_version"] == 7

    # Precondition required when neither expected_version nor Idempotency-Key is present.
    no_pre = client.post(f"/api/orders/{order_id}/transition", json={"to_status": "PAID", "paid_at": today.isoformat()})
    assert no_pre.status_code == 428
    # Wrong version -> 409 VERSION_CONFLICT
    stale = client.post(
        f"/api/orders/{order_id}/transition",
        json={"to_status": "PAID", "paid_at": today.isoformat(), "expected_version": 1},
        headers=idem_headers(),
    )
    assert stale.status_code == 409 and stale.json()["detail"]["code"] == "VERSION_CONFLICT"
    # Missing paid_at -> 422
    missing_paid = client.post(
        f"/api/orders/{order_id}/transition",
        json={"to_status": "PAID", "expected_version": 7},
        headers=idem_headers(),
    )
    assert missing_paid.status_code == 422 and missing_paid.json()["detail"]["code"] == "PAID_AT_REQUIRED"

    before = client.get("/api/mediator/billing/summary").json()
    assert before["unbilled_completed_deals"] == 2
    paid = client.post(
        f"/api/orders/{order_id}/transition",
        json={"to_status": "PAID", "paid_at": today.isoformat(), "payout_method": "UPI", "payout_ref": "UTR-FLOW-1", "expected_version": 7},
        headers=idem_headers(),
    )
    assert paid.status_code == 200, paid.text
    assert paid.json()["order"]["status"] == "PAID"
    assert paid.json()["billing_entry"]["amount_paise"] == 400
    after = client.get("/api/mediator/billing/summary").json()
    assert after["unbilled_completed_deals"] == 3
    assert after["estimated_unbilled_paise"] == 1200

    # PAID is terminal.
    term = client.post(f"/api/orders/{order_id}/transition", json={"to_status": "REJECTED", "expected_version": 8}, headers=idem_headers())
    assert term.status_code == 409 and term.json()["detail"]["code"] == "INVALID_TRANSITION"

    # Audit trail written.
    audit = db.execute(
        "SELECT * FROM audit_logs WHERE entity_id = %s AND action = 'ORDER_TRANSITION_SELLER_APPROVED_TO_PAID'",
        (order_id,),
    ).fetchone()
    assert audit and audit["source"] == "portal" and audit["before_json"]["status"] == "SELLER_APPROVED"

    # Buyer cannot transition orders.
    buyer_login(client, "+919800000001")
    forbidden = client.post(f"/api/orders/{order_id}/transition", json={"to_status": "PAID", "paid_at": today.isoformat()}, headers=idem_headers())
    assert forbidden.status_code == 403


def test_slot_atomic_decrement_prevents_oversell(client, db):
    mediator_login(client)
    sellers = client.get("/api/mediator/sellers").json()["sellers"]
    created = client.post(
        "/api/mediator/campaigns",
        json={
            "seller_id": sellers[0]["id"],
            "title": "Single Slot Campaign",
            "platform": "amazon",
            "review_type": "rating",
            "mrp_paise": 100000,
            "user_less_paise": 20000,
            "refund_paise": 50000,
            "return_window_days": 30,
            "total_slots": 1,
            "rules_text": "One slot only",
        },
        headers=idem_headers(),
    )
    assert created.status_code == 201, created.text
    camp_id = created.json()["campaign"]["id"]

    buyer_login(client, "+919800000001")
    sr1 = client.post("/api/slot-requests", json={"campaign_id": camp_id, "reviewer_name": "A"}, headers=idem_headers()).json()
    buyer_login(client, "+919800000002")
    sr2 = client.post("/api/slot-requests", json={"campaign_id": camp_id, "reviewer_name": "M"}, headers=idem_headers()).json()

    mediator_login(client)
    ok = client.post(f"/api/slot-requests/{sr1['slot_request']['id']}/decide", json={"decision": "approve"}, headers=idem_headers())
    assert ok.status_code == 200 and ok.json()["remaining_slots"] == 0
    over = client.post(f"/api/slot-requests/{sr2['slot_request']['id']}/decide", json={"decision": "approve"}, headers=idem_headers())
    assert over.status_code == 409 and over.json()["detail"]["code"] == "SLOT_UNAVAILABLE"
    # Failed approval rolled back: second order still REQUESTED, slot request still pending.
    assert db.execute("SELECT status FROM orders WHERE id = %s", (sr2["order_id"],)).fetchone()["status"] == "REQUESTED"
    assert db.execute("SELECT status FROM slot_requests WHERE id = %s", (sr2["slot_request"]["id"],)).fetchone()["status"] == "pending"


def test_idempotency_replay_and_key_reuse(client, db):
    buyer_login(client, "+919800000001")
    camp = next(c for c in client.get("/api/campaigns").json()["campaigns"] if "Amazon Home Essentials" in c["title"])
    key = "slot-req-idem-1"
    body = {"campaign_id": camp["id"], "reviewer_name": "Aarav S."}
    first = client.post("/api/slot-requests", json=body, headers={"Idempotency-Key": key})
    second = client.post("/api/slot-requests", json=body, headers={"Idempotency-Key": key})
    assert first.status_code == 201 and second.status_code == 201
    assert first.json()["order_id"] == second.json()["order_id"]
    assert second.headers.get("idempotent-replayed") == "true"
    count = db.execute("SELECT COUNT(*)::int AS c FROM slot_requests WHERE buyer_id = (SELECT id FROM buyers WHERE phone_e164 = '+919800000001') AND campaign_id = %s", (camp["id"],)).fetchone()["c"]
    assert count == 1
    reuse = client.post("/api/slot-requests", json={"campaign_id": camp["id"], "reviewer_name": "Different"}, headers={"Idempotency-Key": key})
    assert reuse.status_code == 409 and reuse.json()["detail"]["code"] == "IDEMPOTENCY_KEY_REUSED"

    # Approve and replay submit-order.
    sr_id = first.json()["slot_request"]["id"]
    order_id = first.json()["order_id"]
    mediator_login(client)
    client.post(f"/api/slot-requests/{sr_id}/decide", json={"decision": "approve"}, headers=idem_headers())
    buyer_login(client, "+919800000001")
    today = _today()
    order_proof = upload_proof(client, order_id, "order")
    assert order_proof["commit"].status_code == 201, order_proof["commit"].text
    payload = {
        "marketplace_order_id": "IDEM-5000",
        "paid_amount_paise": 199900,
        "ordered_at": today.isoformat(),
        "delivered_at": today.isoformat(),
        "expected_version": 2,
    }
    r1 = client.post(f"/api/orders/{order_id}/submit-order", json=payload, headers={"Idempotency-Key": "submit-1"})
    r2 = client.post(f"/api/orders/{order_id}/submit-order", json=payload, headers={"Idempotency-Key": "submit-1"})
    assert r1.status_code == 200 and r2.status_code == 200
    assert r1.json()["order"]["version"] == 3 == r2.json()["order"]["version"]
    assert db.execute("SELECT version FROM orders WHERE id = %s", (order_id,)).fetchone()["version"] == 3


def test_sheet_sync_apply_replay_and_force_override(client, db, seeded):
    today = _today()
    mediator_login(client)
    before = client.get("/api/mediator/billing/summary").json()
    assert before["unbilled_completed_deals"] == 2

    imports = client.get("/api/mediator/imports").json()["imports"]
    assert len(imports) == 1 and imports[0]["status"] == "dry_run"
    import_id = imports[0]["id"]
    detail = client.get(f"/api/mediator/imports/{import_id}").json()["import"]
    assert detail["total_rows"] == 8 and detail["matched_rows"] == 2 and detail["conflict_rows"] == 6
    statuses = {r["match_status"] for r in detail["rows"]}
    assert statuses == {"matched", "already_paid", "amount_mismatch", "unknown_order", "duplicate_in_file", "invalid_date", "formula_injection"}

    apply_key = "apply-seeded-import"
    applied = client.post(f"/api/mediator/imports/{import_id}/apply", headers={"Idempotency-Key": apply_key})
    assert applied.status_code == 200, applied.text
    body = applied.json()
    assert body["status"] == "applied" and body["applied_rows"] == 2 and body["skipped_rows"] == 6
    outcomes = {(r["normalized_order_id"], r["outcome"]) for r in body["results"]}
    assert ("AMZ-1002", "applied") in outcomes and ("FLK-2003", "applied") in outcomes

    a2 = db.execute("SELECT * FROM orders WHERE id = %s", (seeded["orders"]["a2"],)).fetchone()
    a3 = db.execute("SELECT * FROM orders WHERE id = %s", (seeded["orders"]["a3"],)).fetchone()
    for o, ref in ((a2, "UTR-1002"), (a3, "UTR-2003")):
        assert o["status"] == "PAID"
        assert o["paid_at"] == today - timedelta(days=1)
        assert o["payout_method"] == "SHEET_SYNC"
        assert o["payout_ref"] == ref

    after = client.get("/api/mediator/billing/summary").json()
    assert after["unbilled_completed_deals"] == 4
    assert after["estimated_unbilled_paise"] == 1600
    ledger_count = db.execute(
        "SELECT COUNT(*)::int AS c FROM billing_ledger_entries WHERE mediator_id = %s",
        (seeded["mediators"]["arclight"],),
    ).fetchone()["c"]
    assert ledger_count == 4
    audits = db.execute(
        "SELECT COUNT(*)::int AS c FROM audit_logs WHERE action = 'ORDER_PAID_VIA_SHEET' AND source = 'SHEET_SYNC'"
    ).fetchone()["c"]
    assert audits == 2

    # Replay with same idempotency key returns stored result and does not double-bill.
    replay = client.post(f"/api/mediator/imports/{import_id}/apply", headers={"Idempotency-Key": apply_key})
    assert replay.status_code == 200 and replay.headers.get("idempotent-replayed") == "true"
    assert db.execute(
        "SELECT COUNT(*)::int AS c FROM billing_ledger_entries WHERE mediator_id = %s",
        (seeded["mediators"]["arclight"],),
    ).fetchone()["c"] == 4
    # A fresh request cannot re-apply.
    again = client.post(f"/api/mediator/imports/{import_id}/apply", headers=idem_headers())
    assert again.status_code == 409 and again.json()["detail"]["code"] == "IMPORT_ALREADY_APPLIED"

    # Dry-run via JSON pasted rows, then apply without override -> 0 applied.
    csv_text = f"order_id,paid_date,amount,upi_ref\nNYK-3005,{(today - timedelta(days=1)).isoformat()},1100.00,UTR-FORCE\n"
    dry = client.post("/api/mediator/imports/dry-run", json={"rows_text": csv_text, "filename": "force.csv"}, headers=idem_headers())
    assert dry.status_code == 201, dry.text
    row = dry.json()["rows"][0]
    assert row["match_status"] == "amount_mismatch"
    no_force = client.post(f"/api/mediator/imports/{dry.json()['import_id']}/apply", headers=idem_headers())
    assert no_force.status_code == 200 and no_force.json()["applied_rows"] == 0
    assert db.execute("SELECT status FROM orders WHERE id = %s", (seeded["orders"]["a5"],)).fetchone()["status"] != "PAID"

    # New dry-run + explicit force override on the amount_mismatch row applies.
    dry2 = client.post("/api/mediator/imports/dry-run", json={"rows_text": csv_text, "filename": "force.csv"}, headers=idem_headers())
    row2 = dry2.json()["rows"][0]
    forced = client.post(
        f"/api/mediator/imports/{dry2.json()['import_id']}/apply",
        json={"force_override_row_ids": [row2["id"]]},
        headers=idem_headers(),
    )
    assert forced.status_code == 200, forced.text
    assert forced.json()["applied_rows"] == 1
    a5 = db.execute("SELECT * FROM orders WHERE id = %s", (seeded["orders"]["a5"],)).fetchone()
    assert a5["status"] == "PAID" and a5["payout_ref"] == "UTR-FORCE"
    assert client.get("/api/mediator/billing/summary").json()["unbilled_completed_deals"] == 5

    # Formula-injection rows can never be force-applied.
    formula_csv = f"order_id,paid_date,amount,upi_ref\n=CMD(),{(today - timedelta(days=1)).isoformat()},500.00,=1+1\n"
    dry3 = client.post("/api/mediator/imports/dry-run", json={"rows_text": formula_csv}, headers=idem_headers())
    assert dry3.status_code == 201
    row3 = dry3.json()["rows"][0]
    assert row3["match_status"] == "formula_injection"
    forced_formula = client.post(
        f"/api/mediator/imports/{dry3.json()['import_id']}/apply",
        json={"force_override_row_ids": [row3["id"]]},
        headers=idem_headers(),
    )
    assert forced_formula.status_code == 200 and forced_formula.json()["applied_rows"] == 0

    # Multipart upload path works too.
    multipart = client.post(
        "/api/mediator/imports/dry-run",
        files={"file": ("payout.csv", csv_text.encode("utf-8"), "text/csv")},
        headers=idem_headers(),
    )
    assert multipart.status_code == 201, multipart.text
    assert multipart.json()["rows"][0]["normalized_order_id"] == "NYK-3005"


def test_followup_queue_and_wa_links(client, seeded):
    mediator_login(client)
    res = client.get("/api/mediator/followups").json()
    items = {f["order_id"]: f for f in res["followups"]}
    assert seeded["orders"]["a5"] in items
    assert seeded["orders"]["a2"] in items
    assert seeded["orders"]["a3"] in items
    assert seeded["orders"]["a1"] not in items  # PAID
    assert seeded["orders"]["a4"] not in items  # PAID
    assert seeded["orders"]["a6"] not in items  # return window in future
    a5 = items[seeded["orders"]["a5"]]
    assert a5["missing_upi"] is True and a5["missing_final_proof"] is True
    assert a5["wa_url"].startswith("https://wa.me/919800000002?text=")
    assert "NYK-3005" in a5["message_template"]
    assert "Seed:" not in a5["message_template"]
    assert a5["days_overdue"] == 0

    overdue = client.get("/api/mediator/followups?bucket=overdue").json()["followups"]
    overdue_ids = {f["order_id"] for f in overdue}
    assert seeded["orders"]["a2"] in overdue_ids and seeded["orders"]["a3"] in overdue_ids
    assert seeded["orders"]["a5"] not in overdue_ids
    missing_upi = client.get("/api/mediator/followups?bucket=missing_upi").json()["followups"]
    assert [f["order_id"] for f in missing_upi] == [seeded["orders"]["a5"]]
    assert client.get("/api/mediator/followups?bucket=bogus").status_code == 422


def test_appeal_flow_and_restore(client, db, seeded):
    order_id = seeded["orders"]["a6"]
    buyer_login(client, "+919800000001")
    create = client.post(
        f"/api/orders/{order_id}/appeals",
        json={"reason": "My review proof was rejected without a clear reason."},
        headers=idem_headers(),
    )
    assert create.status_code == 201, create.text
    appeal_id = create.json()["appeal"]["id"]
    assert create.json()["appeal"]["prior_order_status"] == "REVIEW_SUBMITTED"
    assert create.json()["order"]["status"] == "APPEAL_OPEN"

    # Appeal proof upload is allowed while appeal is open.
    up = upload_proof(client, order_id, "appeal", tiny_png((200, 10, 10)))
    assert up["commit"].status_code == 201, up["commit"].text

    mediator_login(client)
    appeals = client.get("/api/mediator/appeals").json()["appeals"]
    assert any(a["id"] == appeal_id for a in appeals)
    order = get_order(client, order_id, as_buyer=False)
    rejected = client.post(
        f"/api/mediator/appeals/{appeal_id}/resolve",
        json={"status": "rejected", "resolution_note": "Evidence insufficient", "expected_version": order["version"]},
        headers=idem_headers(),
    )
    assert rejected.status_code == 200, rejected.text
    assert rejected.json()["appeal"]["status"] == "rejected"
    assert rejected.json()["order"]["status"] == "REVIEW_SUBMITTED"

    # Second appeal resolved in buyer's favour -> SELLER_APPROVED.
    buyer_login(client, "+919800000001")
    create2 = client.post(f"/api/orders/{order_id}/appeals", json={"reason": "New screenshot attached."}, headers=idem_headers())
    assert create2.status_code == 201
    appeal2 = create2.json()["appeal"]["id"]
    mediator_login(client)
    order = get_order(client, order_id, as_buyer=False)
    resolved = client.post(
        f"/api/mediator/appeals/{appeal2}/resolve",
        json={"status": "resolved", "resolution_note": "Approved on appeal", "expected_version": order["version"]},
        headers=idem_headers(),
    )
    assert resolved.status_code == 200
    assert resolved.json()["order"]["status"] == "SELLER_APPROVED"
    # Resolving twice -> 409
    again = client.post(
        f"/api/mediator/appeals/{appeal2}/resolve",
        json={"status": "resolved", "resolution_note": "Again"},
        headers=idem_headers(),
    )
    assert again.status_code == 409

    # Paid orders cannot be appealed.
    buyer_login(client, "+919800000001")
    paid_appeal = client.post(f"/api/orders/{seeded['orders']['a1']}/appeals", json={"reason": "Trying after paid"}, headers=idem_headers())
    assert paid_appeal.status_code == 409 and paid_appeal.json()["detail"]["code"] == "APPEAL_NOT_ALLOWED"


def test_mediator_queue_and_anonymized_dedup(client, seeded):
    mediator_login(client)
    queue = client.get("/api/mediator/queue").json()["queue"]
    by_id = {q["id"]: q for q in queue}
    a6 = by_id[seeded["orders"]["a6"]]
    assert a6["pending_proof_count"] == 1
    assert a6["pending_stages"] == ["review"]
    assert len(a6["proofs"]) == 1 and a6["proofs"][0]["verified_status"] == "pending"
    assert a6["proofs"][0]["preview_url"]
    a2 = by_id[seeded["orders"]["a2"]]
    assert set(a2["dedup"].keys()) == {"duplicate_in_tenant", "cross_mediator_collision_detected", "match_count_bucket"}
    assert a2["dedup"]["cross_mediator_collision_detected"] is True
    assert a2["dedup"]["duplicate_in_tenant"] is False
    blob = json.dumps(a2["dedup"])
    for forbidden in ("Arclight", "Northstar", "Aarav", "+919800000001", "Kaveri"):
        assert forbidden not in blob

    # Tenant B sees cross-tenant flags for both order-id and proof-hash collisions.
    logout(client)
    mediator_login(client, "owner@northstar.test")
    queue_b = client.get("/api/mediator/queue").json()["queue"]
    by_id_b = {q["id"]: q for q in queue_b}
    b1 = by_id_b[seeded["orders"]["b1"]]
    assert b1["dedup"]["cross_mediator_collision_detected"] is True
    b2 = by_id_b[seeded["orders"]["b2"]]
    assert b2["dedup"]["cross_mediator_collision_detected"] is True
    assert "Arclight" not in json.dumps(b2["dedup"])


def test_deal_audit_exports_order_forms_and_reviews(client, seeded):
    def csv_rows(resp):
        return list(csv.DictReader(io.StringIO(resp.text)))

    mediator_login(client)
    forms = client.get("/api/mediator/exports/order-forms.csv")
    assert forms.status_code == 200
    assert forms.headers["content-type"].startswith("text/csv")
    form_rows = {r["normalized_order_id"]: r for r in csv_rows(forms)}
    assert set(form_rows) == {"AMZ-1001", "AMZ-1002", "FLK-2003", "FLK-2001", "NYK-3005", "AMZ-1006"}
    assert "MYN-5002" not in form_rows
    assert form_rows["AMZ-1001"]["order_screenshot_status"] == "approved"
    assert form_rows["AMZ-1001"]["refund_paid_at"] and form_rows["AMZ-1001"]["payout_ref"] == "UTR-SEED-A1"
    assert form_rows["NYK-3005"]["order_screenshot_status"] == "missing"
    assert form_rows["NYK-3005"]["custom_fields_json"] == "{}"
    assert "buyer_phone" in form_rows["AMZ-1006"] and form_rows["AMZ-1006"]["upi_id"] == "aarav@okaxis"

    # Single-deal order form export (used by the deal detail panel).
    one = client.get(f"/api/mediator/exports/order-forms.csv?order_id={seeded['orders']['a6']}")
    assert one.status_code == 200
    one_rows = csv_rows(one)
    assert len(one_rows) == 1 and one_rows[0]["normalized_order_id"] == "AMZ-1006"

    # Reviews sheet only includes deals whose review/rating proof is approved.
    reviews = client.get("/api/mediator/exports/reviews.csv")
    assert reviews.status_code == 200
    assert [r["normalized_order_id"] for r in csv_rows(reviews)] == ["AMZ-1001"]

    queue = client.get("/api/mediator/queue").json()["queue"]
    a6 = next(q for q in queue if q["id"] == seeded["orders"]["a6"])
    pending_review = next(p for p in a6["proofs"] if p["stage"] == "review" and p["verified_status"] == "pending")
    approved = client.post(
        f"/api/proofs/{pending_review['id']}/review",
        json={"decision": "approve"},
        headers=idem_headers(),
    )
    assert approved.status_code == 200, approved.text
    reviews2 = {r["normalized_order_id"]: r for r in csv_rows(client.get("/api/mediator/exports/reviews.csv"))}
    assert set(reviews2) == {"AMZ-1001", "AMZ-1006"}
    assert reviews2["AMZ-1006"]["review_status"] == "approved"
    assert reviews2["AMZ-1006"]["reviewer_name"] == "Aarav S."

    # Tenant isolation: Northstar never sees Arclight order forms.
    logout(client)
    mediator_login(client, "owner@northstar.test")
    b_rows = {r["normalized_order_id"] for r in csv_rows(client.get("/api/mediator/exports/order-forms.csv"))}
    assert b_rows == {"AMZ-1002", "MYN-5002"}
    assert csv_rows(client.get(f"/api/mediator/exports/order-forms.csv?order_id={seeded['orders']['a1']}")) == []
    assert csv_rows(client.get("/api/mediator/exports/reviews.csv")) == []

    # Buyers cannot call mediator exports.
    logout(client)
    buyer_login(client, "+919800000001")
    assert client.get("/api/mediator/exports/order-forms.csv").status_code == 403
    assert client.get("/api/mediator/exports/reviews.csv").status_code == 403


def test_billing_invoice_immutability_locks_and_unlock(client, db, seeded):
    today = _today()
    admin_login(client)
    mediators = client.get("/api/admin/mediators").json()["mediators"]
    a = next(m for m in mediators if m["slug"] == "arclight")
    a_id = a["id"]
    assert a["unbilled_completed_deals"] == 2
    assert a["owner_email"] == "owner@arclight.test"

    # Rate/grace editor + audit.
    patched = client.patch(
        f"/api/admin/mediators/{a_id}",
        json={"rate_paise_per_deal": 450, "billing_grace_days": 10},
        headers=idem_headers(),
    )
    assert patched.status_code == 200, patched.text
    assert patched.json()["mediator"]["rate_paise_per_deal"] == 450
    assert patched.json()["mediator"]["billing_grace_days"] == 10
    client.patch(f"/api/admin/mediators/{a_id}", json={"rate_paise_per_deal": 400, "billing_grace_days": 7}, headers=idem_headers())

    # Generate invoice for a period covering today's ledger entries.
    gen = client.post(
        "/api/admin/billing/generate-invoice",
        json={"mediator_id": a_id, "period_start": (today - timedelta(days=30)).isoformat(), "period_end": today.isoformat()},
        headers=idem_headers(),
    )
    assert gen.status_code == 201, gen.text
    period = gen.json()["billing_period"]
    assert period["completed_deal_count"] == 2
    assert period["amount_paise"] == 800
    assert period["rate_paise_per_deal"] == 400
    assert period["status"] == "invoiced"
    assert len(period["ledger_entry_ids"]) == 2
    period_id = period["id"]

    # Same period cannot be invoiced twice.
    dup = client.post(
        "/api/admin/billing/generate-invoice",
        json={"mediator_id": a_id, "period_start": (today - timedelta(days=30)).isoformat(), "period_end": today.isoformat()},
        headers=idem_headers(),
    )
    assert dup.status_code == 409 and dup.json()["detail"]["code"] == "PERIOD_ALREADY_INVOICED"

    mediator_login(client)
    summary = client.get("/api/mediator/billing/summary").json()
    assert summary["unbilled_completed_deals"] == 0
    assert len(summary["open_invoices"]) == 1
    assert summary["open_invoices"][0]["amount_paise"] == 800

    # Ledger entries attached to an invoice are immutable at the DB layer.
    with pytest.raises(psycopg.errors.RaiseException):
        db.execute("UPDATE billing_ledger_entries SET amount_paise = 1 WHERE id = %s", (period["ledger_entry_ids"][0],))
        db.commit()
    db.rollback()
    with pytest.raises(psycopg.errors.RaiseException):
        db.execute("DELETE FROM billing_ledger_entries WHERE id = %s", (period["ledger_entry_ids"][0],))
        db.commit()
    db.rollback()
    with pytest.raises(psycopg.errors.RaiseException):
        db.execute("UPDATE audit_logs SET action = 'TAMPERED' WHERE id = (SELECT id FROM audit_logs LIMIT 1)")
        db.commit()
    db.rollback()

    # Mark invoice paid.
    admin_login(client)
    paid = client.post(f"/api/admin/billing/periods/{period_id}/mark-paid", json={"invoice_ref": "INV-2026-001"}, headers=idem_headers())
    assert paid.status_code == 200, paid.text
    assert paid.json()["billing_period"]["status"] == "paid"
    assert paid.json()["billing_period"]["invoice_ref"] == "INV-2026-001"
    assert client.post(f"/api/admin/billing/periods/{period_id}/mark-paid", json={}, headers=idem_headers()).status_code == 409

    # Prepare a pending slot request so soft-lock can be tested on slot decisions.
    buyer_login(client, "+919800000001")
    camp = next(c for c in client.get("/api/campaigns").json()["campaigns"] if "Amazon Home Essentials" in c["title"])
    sr = client.post("/api/slot-requests", json={"campaign_id": camp["id"], "reviewer_name": "Aarav S."}, headers=idem_headers()).json()
    sr_id = sr["slot_request"]["id"]
    seller_id = str(db.execute("SELECT id FROM sellers WHERE mediator_id = %s LIMIT 1", (a_id,)).fetchone()["id"])

    admin_login(client)
    grace = client.post(f"/api/admin/mediators/{a_id}/lock-state", json={"lock_state": "grace_warning", "reason": "Invoice overdue"}, headers=idem_headers())
    assert grace.status_code == 200
    mediator_login(client)
    assert client.get("/api/mediator/billing/summary").json()["lock_state"] == "grace_warning"
    # Grace warning does not block writes/exports.
    assert client.get("/api/mediator/exports/seller.csv").status_code == 200

    admin_login(client)
    assert client.post(f"/api/admin/mediators/{a_id}/lock-state", json={"lock_state": "soft_locked", "reason": "Grace expired"}, headers=idem_headers()).status_code == 200
    mediator_login(client)
    blocked_campaign = client.post(
        "/api/mediator/campaigns",
        json={"seller_id": seller_id, "title": "Blocked Campaign", "platform": "amazon", "review_type": "rating", "mrp_paise": 1000, "user_less_paise": 100, "refund_paise": 500, "total_slots": 2},
        headers=idem_headers(),
    )
    assert blocked_campaign.status_code == 423 and blocked_campaign.json()["detail"]["code"] == "BILLING_SOFT_LOCKED"
    blocked_slot = client.post(f"/api/slot-requests/{sr_id}/decide", json={"decision": "approve"}, headers=idem_headers())
    assert blocked_slot.status_code == 423 and blocked_slot.json()["detail"]["code"] == "BILLING_SOFT_LOCKED"
    blocked_export = client.get("/api/mediator/exports/seller.csv")
    assert blocked_export.status_code == 423 and blocked_export.json()["detail"]["code"] == "BILLING_SOFT_LOCKED"
    # Receipt/dispute visibility is preserved under soft lock.
    assert client.get("/api/mediator/billing/summary").status_code == 200
    assert client.get("/api/mediator/queue").status_code == 200
    assert client.get("/api/mediator/followups").status_code == 200

    admin_login(client)
    assert client.post(f"/api/admin/mediators/{a_id}/lock-state", json={"lock_state": "hard_locked", "reason": "Escalated"}, headers=idem_headers()).status_code == 200
    mediator_login(client)
    blocked_import = client.post("/api/mediator/imports/dry-run", json={"rows_text": "order_id,paid_date,amount\nAMZ-1,2026-01-01,100\n"}, headers=idem_headers())
    assert blocked_import.status_code == 423 and blocked_import.json()["detail"]["code"] == "BILLING_HARD_LOCKED"
    blocked_campaign2 = client.post(
        "/api/mediator/campaigns",
        json={"seller_id": seller_id, "title": "Blocked Hard", "platform": "amazon", "review_type": "rating", "mrp_paise": 1000, "user_less_paise": 100, "refund_paise": 500, "total_slots": 2},
        headers=idem_headers(),
    )
    assert blocked_campaign2.status_code == 423 and blocked_campaign2.json()["detail"]["code"] == "BILLING_HARD_LOCKED"
    assert client.get("/api/mediator/exports/seller.csv").json()["detail"]["code"] == "BILLING_HARD_LOCKED"
    blocked_transition = client.post(
        f"/api/orders/{seeded['orders']['a6']}/transition",
        json={"to_status": "RETURN_WINDOW_PENDING", "expected_version": 3},
        headers=idem_headers(),
    )
    assert blocked_transition.status_code == 423 and blocked_transition.json()["detail"]["code"] == "BILLING_HARD_LOCKED"
    assert client.get("/api/mediator/billing/summary").status_code == 200

    # Admin unlock restores mutations and writes an audit trail.
    admin_login(client)
    unlock = client.post(f"/api/admin/mediators/{a_id}/lock-state", json={"lock_state": "none", "reason": "Payment confirmed"}, headers=idem_headers())
    assert unlock.status_code == 200
    mediator_login(client)
    assert client.get("/api/mediator/exports/seller.csv").status_code == 200
    assert client.post(
        "/api/mediator/campaigns",
        json={"seller_id": seller_id, "title": "Unlocked Campaign", "platform": "amazon", "review_type": "rating", "mrp_paise": 1000, "user_less_paise": 100, "refund_paise": 500, "total_slots": 2},
        headers=idem_headers(),
    ).status_code == 201
    assert client.get("/api/mediator/billing/summary").json()["lock_state"] == "none"

    audit_count = db.execute(
        "SELECT COUNT(*)::int AS c FROM audit_logs WHERE entity_type = 'mediator' AND entity_id = %s AND action = 'LOCK_STATE_CHANGED'",
        (a_id,),
    ).fetchone()["c"]
    assert audit_count == 4
    logs = admin_login(client) and client.get("/api/admin/audit-logs?action=LOCK_STATE_CHANGED").json()["audit_logs"]
    assert len(logs) == 4 and all(l["after_json"].get("reason") for l in logs)


def test_rbac_roles(client, seeded):
    # Verifier: can read sellers/queue, cannot create campaigns or read billing.
    mediator_login(client, "verifier@arclight.test")
    assert client.get("/api/mediator/sellers").status_code == 200
    assert client.get("/api/mediator/queue").status_code == 200
    seller_id = client.get("/api/mediator/sellers").json()["sellers"][0]["id"]
    denied = client.post(
        "/api/mediator/campaigns",
        json={"seller_id": seller_id, "title": "Nope", "platform": "amazon", "review_type": "rating", "mrp_paise": 1000, "user_less_paise": 100, "refund_paise": 500, "total_slots": 2},
        headers=idem_headers(),
    )
    assert denied.status_code == 403
    assert client.get("/api/mediator/billing/summary").status_code == 403

    # Payout ops: can read billing + import, cannot create campaigns or decide slots.
    logout(client)
    mediator_login(client, "payout@arclight.test")
    assert client.get("/api/mediator/billing/summary").status_code == 200
    assert client.post("/api/mediator/imports/dry-run", json={"rows_text": "order_id,paid_date,amount\nAMZ-1002,2026-01-01,1500\n"}, headers=idem_headers()).status_code == 201
    denied_campaign = client.post(
        "/api/mediator/campaigns",
        json={"seller_id": client.get("/api/mediator/sellers").json()["sellers"][0]["id"], "title": "Nope", "platform": "amazon", "review_type": "rating", "mrp_paise": 1000, "user_less_paise": 100, "refund_paise": 500, "total_slots": 2},
        headers=idem_headers(),
    )
    assert denied_campaign.status_code == 403
    assert client.get("/api/mediator/sellers").status_code == 200


def test_worker_auto_advances_lock_state(client, db, seeded):
    today = _today()
    admin_login(client)
    a_id = seeded["mediators"]["arclight"]
    gen = client.post(
        "/api/admin/billing/generate-invoice",
        json={"mediator_id": a_id, "period_start": (today - timedelta(days=30)).isoformat(), "period_end": today.isoformat()},
        headers=idem_headers(),
    )
    assert gen.status_code == 201, gen.text
    # Simulate an overdue invoice: due_at was period_end + 7 = today + 7.
    db.execute("UPDATE billing_periods SET due_at = %s WHERE id = %s", (today - timedelta(days=13), gen.json()["billing_period"]["id"]))
    db.commit()
    changes = auto_advance_lock_state(db, today=today)
    db.commit()
    assert any(str(c["mediator_id"]) == a_id and c["after"] == "soft_locked" for c in changes)
    assert db.execute("SELECT lock_state FROM mediators WHERE id = %s", (a_id,)).fetchone()["lock_state"] == "soft_locked"
    changes2 = auto_advance_lock_state(db, today=today + timedelta(days=12))
    db.commit()
    assert any(str(c["mediator_id"]) == a_id and c["after"] == "hard_locked" for c in changes2)
    assert db.execute("SELECT lock_state FROM mediators WHERE id = %s", (a_id,)).fetchone()["lock_state"] == "hard_locked"
    audit = db.execute("SELECT actor_type, source FROM audit_logs WHERE action = 'LOCK_STATE_CHANGED' AND actor_type = 'system' LIMIT 1").fetchone()
    assert audit and audit["source"] == "billing_job"


def test_campaign_terms_seller_autocreate_and_new_fields(client, db):
    mediator_login(client)
    created = client.post(
        "/api/mediator/campaigns",
        json={
            "seller_name": "Fresh Brand Co",
            "title": "Ajio Negative Review Deal",
            "platform": "ajio",
            "review_type": "negative_review",
            "mrp_paise": 29900,
            "user_less_paise": 4900,
            "refund_paise": 25000,
            "product_link": "https://www.ajio.com/p/12345",
            "review_min_days": 4,
            "review_max_days": 10,
            "refund_timeline": "Within 7 days after proof approval",
            "total_slots": 3,
        },
        headers=idem_headers(),
    )
    assert created.status_code == 201, created.text
    camp = created.json()["campaign"]
    assert camp["platform"] == "ajio"
    assert camp["review_type"] == "negative_review"
    assert camp["product_link"] == "https://www.ajio.com/p/12345"
    assert camp["review_min_days"] == 4 and camp["review_max_days"] == 10
    assert camp["refund_timeline"] == "Within 7 days after proof approval"

    seller = db.execute(
        "SELECT id, name FROM sellers WHERE id = %s AND mediator_id = %s",
        (camp["seller_id"], camp["mediator_id"]),
    ).fetchone()
    assert seller and seller["name"] == "Fresh Brand Co"

    # Same seller name reuses the existing seller record instead of duplicating it.
    again = client.post(
        "/api/mediator/campaigns",
        json={
            "seller_name": "fresh brand co",
            "title": "Repeat Seller Deal",
            "platform": "amazon",
            "review_type": "order_only",
            "mrp_paise": 10000,
            "user_less_paise": 2000,
            "refund_paise": 8000,
            "total_slots": 1,
        },
        headers=idem_headers(),
    )
    assert again.status_code == 201, again.text
    assert again.json()["campaign"]["seller_id"] == camp["seller_id"]

    # Invalid review timeline is rejected.
    bad = client.post(
        "/api/mediator/campaigns",
        json={
            "seller_name": "Fresh Brand Co",
            "title": "Bad Timeline Deal",
            "platform": "amazon",
            "review_type": "one_star",
            "mrp_paise": 10000,
            "user_less_paise": 2000,
            "refund_paise": 8000,
            "review_min_days": 10,
            "review_max_days": 4,
            "total_slots": 1,
        },
        headers=idem_headers(),
    )
    assert bad.status_code == 422 and bad.json()["detail"]["code"] == "INVALID_REVIEW_TIMELINE"

    # Buyer member sees the new campaign fields in the catalog.
    buyer_login(client, "+919800000001")
    catalog = client.get("/api/campaigns").json()["campaigns"]
    match = next(c for c in catalog if c["id"] == camp["id"])
    assert match["product_link"] == "https://www.ajio.com/p/12345"
    assert match["review_min_days"] == 4 and match["review_max_days"] == 10
    assert match["refund_timeline"] == "Within 7 days after proof approval"
