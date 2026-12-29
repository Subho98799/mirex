from __future__ import annotations

import json
import uuid

import pytest

from tests.helpers import (
    admin_login,
    buyer_login,
    idem_headers,
    logout,
    mediator_login,
    tiny_png,
    upload_proof,
)


def _csv_text(response) -> str:
    assert response.status_code == 200, response.text
    return response.content.decode("utf-8")


def test_buyer_order_idor_and_export_scope(client, seeded, db):
    buyer2 = seeded["buyers"]["arclight_only"]  # Meera: owns A4, A5
    buyer_login(client, buyer2)
    a1, a2, a3, a4, a5, a6 = (seeded["orders"][k] for k in ("a1", "a2", "a3", "a4", "a5", "a6"))

    # Cross-buyer reads/writes are indistinguishable from non-existent ids.
    assert client.get(f"/api/buyer/orders/{a1}").status_code == 404
    assert client.get(f"/api/buyer/orders/{a2}").status_code == 404
    assert client.get(f"/api/buyer/orders/{uuid.uuid4()}").status_code == 404
    assert client.post(
        f"/api/orders/{a2}/submit-order",
        json={"marketplace_order_id": "HACK-1", "paid_amount_paise": 1, "ordered_at": "2026-12-01"},
        headers=idem_headers(),
    ).status_code == 404
    assert client.post(
        "/api/proofs/presign",
        json={"order_id": a2, "stage": "review", "mime_type": "image/png", "size_bytes": 100},
    ).status_code == 404
    assert client.post(
        "/api/proofs/commit",
        json={
            "order_id": a2, "stage": "review", "object_key": f"proofs/x/{a2}/review/a.png",
            "mime_type": "image/png", "size_bytes": 100, "sha256_hex": "0" * 64,
        },
        headers=idem_headers(),
    ).status_code == 404
    assert client.post(f"/api/orders/{a1}/appeals", json={"reason": "Trying to appeal someone else's order"}, headers=idem_headers()).status_code == 404
    assert client.get(f"/api/orders/{a1}/appeals").status_code == 404
    assert client.get(f"/api/orders/{uuid.uuid4()}/appeals").status_code == 404

    # Order list only contains the buyer's own orders.
    orders = client.get("/api/buyer/orders").json()["orders"]
    ids = {o["id"] for o in orders}
    assert ids == {a4, a5}
    assert a1 not in ids and a2 not in ids and a3 not in ids and a6 not in ids

    # CSV export contains only the buyer's own orders.
    csv_text = _csv_text(client.get("/api/buyer/orders/export.csv"))
    assert "FLK-2001" in csv_text and "NYK-3005" in csv_text
    for foreign in ("AMZ-1001", "AMZ-1002", "FLK-2003", "AMZ-1006", "+919800000001", "Aarav"):
        assert foreign not in csv_text


def test_buyer_catalog_invite_membership_isolation(client, seeded, db):
    b_campaign_ids = {
        str(r["id"])
        for r in db.execute("SELECT id FROM campaigns WHERE mediator_id = %s", (seeded["mediators"]["northstar"],)).fetchall()
    }
    a_campaign_ids = {
        str(r["id"])
        for r in db.execute("SELECT id FROM campaigns WHERE mediator_id = %s", (seeded["mediators"]["arclight"],)).fetchall()
    }

    # Buyer2 joined only Arclight -> never sees Northstar campaigns.
    buyer_login(client, seeded["buyers"]["arclight_only"])
    camp_ids = {c["id"] for c in client.get("/api/campaigns").json()["campaigns"]}
    assert camp_ids & a_campaign_ids
    assert not (camp_ids & b_campaign_ids)
    # Cannot request a slot on an unjoined mediator's campaign even with its UUID.
    b_campaign = next(iter(b_campaign_ids))
    r = client.post("/api/slot-requests", json={"campaign_id": b_campaign, "reviewer_name": "Meera"}, headers=idem_headers())
    assert r.status_code == 404
    assert db.execute("SELECT COUNT(*)::int AS c FROM slot_requests WHERE campaign_id = %s", (b_campaign,)).fetchone()["c"] == 0

    # Cross-mediator buyer1 is a member of both and sees both catalogs.
    logout(client)
    buyer_login(client, seeded["buyers"]["cross_mediator"])
    both = {c["id"] for c in client.get("/api/campaigns").json()["campaigns"]}
    assert both & a_campaign_ids and both & b_campaign_ids
    # Buyer catalog must not leak seller ids or seller names.
    for c in client.get("/api/campaigns").json()["campaigns"]:
        assert "seller_id" not in c and "seller_name" not in c and "notes" not in c

    # Brand-new buyer sees an empty catalog until joining via invite.
    logout(client)
    buyer_login(client, "+919812345678", display_name="New Buyer")
    assert client.get("/api/campaigns").json()["campaigns"] == []
    assert client.get("/api/buyer/memberships").json()["memberships"] == []
    assert client.post("/api/buyer/join", json={"invite_code": "WRONGCODE"}, headers=idem_headers()).status_code == 404
    joined = client.post("/api/buyer/join", json={"invite_code": "ARCLIGHT25"}, headers=idem_headers())
    assert joined.status_code == 200 and joined.json()["mediator"]["slug"] == "arclight"
    after = {c["id"] for c in client.get("/api/campaigns").json()["campaigns"]}
    assert after & a_campaign_ids and not (after & b_campaign_ids)

    # Public invite preview is read-only and hides sellers/internal fields.
    preview = client.get("/api/invites/ARCLIGHT25")
    assert preview.status_code == 200
    assert preview.json()["mediator"]["name"] == "Arclight Media"
    for c in preview.json()["campaigns"]:
        assert "seller_id" not in c and "seller_name" not in c
    assert client.get("/api/invites/DOESNOTEXIST").status_code == 404


def test_buyer_cannot_call_mediator_or_admin_apis(client, seeded):
    buyer_login(client, seeded["buyers"]["cross_mediator"])
    checks = [
        ("get", "/api/mediator/campaigns", None),
        ("get", "/api/mediator/sellers", None),
        ("get", "/api/mediator/slot-requests", None),
        ("get", "/api/mediator/queue", None),
        ("get", "/api/mediator/followups", None),
        ("get", "/api/mediator/billing/summary", None),
        ("get", "/api/mediator/imports", None),
        ("get", "/api/mediator/exports/seller.csv", None),
        ("get", "/api/mediator/appeals", None),
        ("post", "/api/mediator/imports/dry-run", {"rows_text": "order_id,paid_date,amount\nA,2026-01-01,1\n"}),
        ("get", "/api/admin/overview", None),
        ("get", "/api/admin/mediators", None),
        ("get", "/api/admin/billing", None),
        ("get", "/api/admin/alerts", None),
        ("get", "/api/admin/audit-logs", None),
        ("post", f"/api/admin/mediators/{seeded['mediators']['arclight']}/lock-state", {"lock_state": "none"}),
        ("post", "/api/admin/billing/generate-invoice", {"mediator_id": seeded["mediators"]["arclight"]}),
    ]
    for method, path, body in checks:
        if method == "get":
            r = client.get(path)
        else:
            r = client.post(path, json=body, headers=idem_headers())
        assert r.status_code == 403, f"{method.upper()} {path} -> {r.status_code} {r.text}"
        assert r.json()["detail"]["code"] in ("MEDIATOR_ONLY", "ADMIN_ONLY")


def test_mediator_cross_tenant_idor_matrix(client, seeded, db):
    a_owner = "owner@arclight.test"
    b_owner = "owner@northstar.test"
    b1, b2 = seeded["orders"]["b1"], seeded["orders"]["b2"]
    med_b = seeded["mediators"]["northstar"]
    b_campaign = str(db.execute("SELECT id FROM campaigns WHERE mediator_id = %s AND platform = 'amazon' LIMIT 1", (med_b,)).fetchone()["id"])
    b_seller = str(db.execute("SELECT id FROM sellers WHERE mediator_id = %s LIMIT 1", (med_b,)).fetchone()["id"])
    b2_proof = str(db.execute("SELECT id FROM order_proofs WHERE order_id = %s LIMIT 1", (b2,)).fetchone()["id"])
    b1_version = db.execute("SELECT version FROM orders WHERE id = %s", (b1,)).fetchone()["version"]

    # Tenant B creates resources: slot request/order, appeal, dry-run import.
    buyer_login(client, seeded["buyers"]["northstar_only"])
    b_sr = client.post("/api/slot-requests", json={"campaign_id": b_campaign, "reviewer_name": "Rohan D."}, headers=idem_headers())
    assert b_sr.status_code == 201, b_sr.text
    b_sr_id = b_sr.json()["slot_request"]["id"]
    b_sr_order = b_sr.json()["order_id"]
    b_appeal = client.post(f"/api/orders/{b1}/appeals", json={"reason": "Northstar appeal for testing"}, headers=idem_headers())
    assert b_appeal.status_code == 201, b_appeal.text
    b_appeal_id = b_appeal.json()["appeal"]["id"]

    logout(client)
    mediator_login(client, b_owner)
    b_import = client.post(
        "/api/mediator/imports/dry-run",
        json={"rows_text": "order_id,paid_date,amount,upi_ref\nAMZ-1002,2026-12-01,2000.00,UTR-B1\n", "filename": "b.csv"},
        headers=idem_headers(),
    )
    assert b_import.status_code == 201, b_import.text
    b_import_id = b_import.json()["import_id"]

    # Tenant A tries every cross-tenant operation.
    logout(client)
    mediator_login(client, a_owner)
    assert client.get(f"/api/mediator/orders/{b1}").status_code == 404
    assert client.get(f"/api/mediator/orders/{b2}").status_code == 404
    assert client.get(f"/api/mediator/orders/{b_sr_order}").status_code == 404
    assert client.get(f"/api/mediator/orders/{uuid.uuid4()}").status_code == 404
    # Same 404 shape for existing-other-tenant and non-existent ids (no existence leak).
    r_other = client.get(f"/api/mediator/orders/{b1}")
    r_missing = client.get(f"/api/mediator/orders/{uuid.uuid4()}")
    assert r_other.json() == r_missing.json() == {"detail": {"code": "NOT_FOUND", "message": "Order not found"}}

    assert client.post(f"/api/orders/{b1}/transition", json={"to_status": "APPEAL_OPEN", "expected_version": b1_version}, headers=idem_headers()).status_code == 404
    assert client.post(f"/api/proofs/{b2_proof}/review", json={"decision": "approve"}, headers=idem_headers()).status_code == 404
    assert client.get(f"/api/mediator/proofs/{b2_proof}/url").status_code == 404
    assert client.post(f"/api/slot-requests/{b_sr_id}/decide", json={"decision": "approve"}, headers=idem_headers()).status_code == 404
    assert client.patch(f"/api/mediator/campaigns/{b_campaign}", json={"is_active": False}, headers=idem_headers()).status_code == 404
    assert client.post(f"/api/mediator/appeals/{b_appeal_id}/resolve", json={"status": "resolved", "resolution_note": "hijack"}, headers=idem_headers()).status_code == 404
    assert client.post(f"/api/mediator/imports/{b_import_id}/apply", headers=idem_headers()).status_code == 404
    assert client.get(f"/api/mediator/imports/{b_import_id}").status_code == 404

    # Filtering by another tenant's seller/campaign never returns their rows.
    for qs in (f"seller_id={b_seller}", f"campaign_id={b_campaign}"):
        csv_text = _csv_text(client.get(f"/api/mediator/exports/seller.csv?{qs}"))
        for forbidden in ("MYN-5002", "+919800000003", "Rohan", "Kaveri"):
            assert forbidden not in csv_text
    # Queue / appeals / imports only include tenant A.
    queue = client.get("/api/mediator/queue").json()["queue"]
    assert all(q["mediator_id"] == seeded["mediators"]["arclight"] for q in queue)
    assert all(a["mediator_id"] == seeded["mediators"]["arclight"] for a in client.get("/api/mediator/appeals").json()["appeals"])
    assert all(i["mediator_id"] == seeded["mediators"]["arclight"] for i in client.get("/api/mediator/imports").json()["imports"])

    # Tenant B resources remain untouched (B1 was moved to APPEAL_OPEN by B's own buyer above).
    assert db.execute("SELECT status FROM orders WHERE id = %s", (b1,)).fetchone()["status"] == "APPEAL_OPEN"
    assert db.execute("SELECT status FROM slot_requests WHERE id = %s", (b_sr_id,)).fetchone()["status"] == "pending"
    assert db.execute("SELECT status FROM appeals WHERE id = %s", (b_appeal_id,)).fetchone()["status"] == "open"
    assert db.execute("SELECT status FROM sheet_imports WHERE id = %s", (b_import_id,)).fetchone()["status"] == "dry_run"


def test_client_supplied_mediator_id_is_ignored(client, seeded, db):
    a_id, b_id = seeded["mediators"]["arclight"], seeded["mediators"]["northstar"]
    mediator_login(client, "owner@arclight.test")
    seller_id = client.get("/api/mediator/sellers").json()["sellers"][0]["id"]
    r = client.post(
        "/api/mediator/campaigns",
        json={
            "mediator_id": b_id,
            "seller_id": seller_id,
            "title": "Injected Tenant Campaign",
            "platform": "amazon",
            "review_type": "rating",
            "mrp_paise": 1000,
            "user_less_paise": 100,
            "refund_paise": 500,
            "total_slots": 2,
        },
        headers=idem_headers(),
    )
    assert r.status_code == 201, r.text
    row = db.execute("SELECT mediator_id FROM campaigns WHERE id = %s", (r.json()["campaign"]["id"],)).fetchone()
    assert str(row["mediator_id"]) == a_id and str(row["mediator_id"]) != b_id
    # Query-string tenant override is ignored too.
    campaigns = client.get(f"/api/mediator/campaigns?mediator_id={b_id}").json()["campaigns"]
    assert campaigns and all(str(c["mediator_id"]) == a_id for c in campaigns)


def test_cross_mediator_dedup_and_admin_alerts_are_anonymized(client, seeded):
    mediator_login(client, "owner@northstar.test")
    queue = client.get("/api/mediator/queue").json()["queue"]
    by_id = {q["id"]: q for q in queue}
    b1 = by_id[seeded["orders"]["b1"]]
    assert b1["dedup"] == {
        "duplicate_in_tenant": False,
        "cross_mediator_collision_detected": True,
        "match_count_bucket": "0",
    }
    b2 = by_id[seeded["orders"]["b2"]]
    assert b2["dedup"]["cross_mediator_collision_detected"] is True
    assert set(b2["dedup"].keys()) == {"duplicate_in_tenant", "cross_mediator_collision_detected", "match_count_bucket"}
    blob = json.dumps(queue)
    for forbidden in ("Arclight", "Aarav", "+919800000001", "AMZ-1002", "Arclight Media"):
        # AMZ-1002 is B's own order id so it may appear as B's own marketplace id; dedup object must not carry it.
        assert forbidden not in json.dumps(b1["dedup"])
    assert "Arclight" not in blob and "Aarav" not in blob and "+919800000001" not in blob

    logout(client)
    admin_login(client)
    alerts = client.get("/api/admin/alerts").json()["alerts"]
    types = {a["alert_type"] for a in alerts}
    assert "order_id_collision" in types and "proof_hash_collision" in types
    alerts_blob = json.dumps(alerts)
    for forbidden in ("Arclight", "Northstar", "AMZ-1002", "MYN-5002", "Aarav", "Rohan", "+9198", "shared_sha", "sha256"):
        assert forbidden not in alerts_blob
    for a in alerts:
        assert set(a.keys()) == {"alert_ref", "alert_type", "tenant_count_bucket", "match_count_bucket", "first_seen"}


def test_suspension_and_deactivation_take_effect_immediately(client, seeded, db):
    mediator_login(client, "owner@arclight.test")
    assert client.get("/api/mediator/campaigns").status_code == 200

    # Deactivating a staff user invalidates their existing token on the next request.
    db.execute("UPDATE mediator_users SET is_active = FALSE WHERE email = 'owner@arclight.test'")
    db.commit()
    r = client.get("/api/mediator/campaigns")
    assert r.status_code == 401 and r.json()["detail"]["code"] == "ACCOUNT_INACTIVE"
    db.execute("UPDATE mediator_users SET is_active = TRUE WHERE email = 'owner@arclight.test'")
    db.commit()

    logout(client)
    mediator_login(client, "owner@arclight.test")
    admin_login(client)  # overwrites cookie with admin
    # Suspend via admin API, then log back in as mediator -> 403.
    med = client.patch(
        f"/api/admin/mediators/{seeded['mediators']['arclight']}",
        json={"status": "suspended"},
        headers=idem_headers(),
    )
    assert med.status_code == 200
    logout(client)
    r = client.post("/api/auth/mediator/login", json={"email": "owner@arclight.test", "password": "Mediator#12345"})
    assert r.status_code == 403 and r.json()["detail"]["code"] == "MEDIATOR_SUSPENDED"
    # Suspended mediator is hidden from buyer catalog too.
    buyer_login(client, seeded["buyers"]["arclight_only"])
    assert client.get("/api/campaigns").json()["campaigns"] == []
    assert client.post("/api/buyer/join", json={"invite_code": "ARCLIGHT25"}, headers=idem_headers()).status_code == 404
