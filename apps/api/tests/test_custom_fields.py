from __future__ import annotations

from datetime import timedelta

from app.services.followup_service import today_ist
from tests.helpers import buyer_login, get_order, idem_headers, mediator_login, upload_proof


def test_custom_fields_review_link_and_seller_feedback(client, seeded):
    today = today_ist()

    # Mediator configures custom deal fields and makes seller feedback required.
    mediator_login(client)
    camp = next(
        c for c in client.get("/api/mediator/campaigns").json()["campaigns"]
        if "Amazon Home Essentials" in c["title"]
    )
    custom_fields = [
        {"key": "invoice_no", "label": "Seller invoice number", "field_type": "text", "required": True},
        {"key": "feedback_link", "label": "Seller feedback link", "field_type": "url", "required": False},
        {"key": "chat_platform", "label": "Chat platform", "field_type": "select", "required": False, "options": ["WhatsApp", "Telegram"]},
    ]
    patch = client.patch(
        f"/api/mediator/campaigns/{camp['id']}",
        json={
            "custom_fields": custom_fields,
            "proof_requirements": {"seller_feedback": {"enabled": True, "required": True}},
        },
        headers=idem_headers(),
    )
    assert patch.status_code == 200, patch.text
    updated = patch.json()["campaign"]
    assert updated["custom_fields"][0]["key"] == "invoice_no"
    assert updated["proof_requirements"]["seller_feedback"] == {"enabled": True, "required": True}
    assert updated["proof_requirements"]["review"] == {"enabled": True, "required": True}
    # Order screenshot is always required.
    assert updated["proof_requirements"]["order"] == {"enabled": True, "required": True}

    # Buyer requests a slot and mediator approves it.
    buyer_login(client, "+919800000001")
    sr = client.post(
        "/api/slot-requests",
        json={"campaign_id": camp["id"], "reviewer_name": "Aarav S."},
        headers=idem_headers(),
    )
    assert sr.status_code == 201, sr.text
    order_id = sr.json()["order_id"]
    sr_id = sr.json()["slot_request"]["id"]
    mediator_login(client)
    dec = client.post(f"/api/slot-requests/{sr_id}/decide", json={"decision": "approve"}, headers=idem_headers())
    assert dec.status_code == 200, dec.text
    assert dec.json()["order"]["status"] == "SLOT_APPROVED"

    # Buyer sees the campaign custom fields on the order.
    buyer_login(client, "+919800000001")
    order = get_order(client, order_id)
    assert [f["key"] for f in order["custom_fields"]] == ["invoice_no", "feedback_link", "chat_platform"]
    assert order["proof_requirements"]["seller_feedback"]["required"] is True

    base_submit = {
        "marketplace_order_id": "AMZ-CF-1",
        "paid_amount_paise": 199900,
        "ordered_at": (today - timedelta(days=2)).isoformat(),
        "upi_id": "aarav@okaxis",
        "whatsapp_number": "+919800000001",
        "expected_version": order["version"],
    }

    # Order cannot be submitted without the order screenshot.
    no_proof = client.post(f"/api/orders/{order_id}/submit-order", json=base_submit, headers=idem_headers())
    assert no_proof.status_code == 409
    assert no_proof.json()["detail"]["code"] == "ORDER_PROOF_REQUIRED"

    # Order screenshot is uploaded while the order is still SLOT_APPROVED.
    order_proof = upload_proof(client, order_id, "order")
    assert order_proof["commit"].status_code == 201, order_proof["commit"].text
    assert order_proof["commit"].json()["order_status"] == "SLOT_APPROVED"
    assert order_proof["commit"].json()["order_version"] == order["version"]
    order = get_order(client, order_id)
    assert any(p["stage"] == "order" for p in order["proofs"])

    # Missing required custom field is rejected.
    missing = client.post(f"/api/orders/{order_id}/submit-order", json=base_submit, headers=idem_headers())
    assert missing.status_code == 422
    assert missing.json()["detail"]["code"] == "INVALID_CUSTOM_FIELD_VALUE"

    # Invalid optional URL is rejected.
    bad_url = client.post(
        f"/api/orders/{order_id}/submit-order",
        json={**base_submit, "custom_field_values": {"invoice_no": "INV-1", "feedback_link": "not-a-url"}},
        headers=idem_headers(),
    )
    assert bad_url.status_code == 422

    # Valid custom values are stored. No delivery date is asked at order submission.
    submitted = client.post(
        f"/api/orders/{order_id}/submit-order",
        json={
            **base_submit,
            "custom_field_values": {"invoice_no": "INV-1", "feedback_link": "https://example.test/fb", "chat_platform": "WhatsApp"},
        },
        headers=idem_headers(),
    )
    assert submitted.status_code == 200, submitted.text
    order = get_order(client, order_id)
    assert order["status"] == "ORDER_SUBMITTED"
    assert order["delivered_at"] is None
    assert order["is_delivered"] is False
    assert order["custom_field_values"] == {
        "invoice_no": "INV-1",
        "feedback_link": "https://example.test/fb",
        "chat_platform": "WhatsApp",
    }

    # Review/rating and seller feedback cannot be uploaded before delivery.
    for stage in ("review", "seller_feedback"):
        presign = client.post(
            "/api/proofs/presign",
            json={"order_id": order_id, "stage": stage, "mime_type": "image/png", "size_bytes": 100},
        )
        assert presign.status_code == 409, presign.text
        assert presign.json()["detail"]["code"] == "ORDER_NOT_DELIVERED"

    # Future delivery date is rejected; marking delivered today unlocks post-delivery stages.
    future = client.post(
        f"/api/orders/{order_id}/mark-delivered",
        json={"delivered_at": (today + timedelta(days=1)).isoformat(), "expected_version": order["version"]},
        headers=idem_headers(),
    )
    assert future.status_code == 422
    assert future.json()["detail"]["code"] == "INVALID_DATES"
    mark = client.post(
        f"/api/orders/{order_id}/mark-delivered",
        json={"delivered_at": today.isoformat(), "expected_version": order["version"]},
        headers=idem_headers(),
    )
    assert mark.status_code == 200, mark.text
    assert mark.json()["order"]["is_delivered"] is True
    order = get_order(client, order_id)
    assert order["is_delivered"] is True
    assert order["delivered_at"] == today.isoformat()

    # Review proof carries a review link.
    review_url = "https://www.amazon.in/review/AMZ-CF-1"
    up = upload_proof(client, order_id, "review", expected_version=order["version"], review_url=review_url)
    assert up["commit"].status_code == 201, up["commit"].text
    order = get_order(client, order_id)
    review_proof = next(p for p in order["proofs"] if p["stage"] == "review")
    assert review_proof["review_url"] == review_url
    assert order["status"] == "REVIEW_SUBMITTED"

    # Mediator approves review and buyer uploads final no-return proof.
    mediator_login(client)
    queue_order = get_order(client, order_id, as_buyer=False)
    rv = client.post(
        f"/api/proofs/{review_proof['id']}/review",
        json={"decision": "approve", "expected_version": queue_order["version"]},
        headers=idem_headers(),
    )
    assert rv.status_code == 200, rv.text
    assert rv.json()["order_status"] == "RETURN_WINDOW_PENDING"

    buyer_login(client, "+919800000001")
    order = get_order(client, order_id)
    final = upload_proof(client, order_id, "final_no_return", expected_version=order["version"])
    assert final["commit"].status_code == 201, final["commit"].text
    order = get_order(client, order_id)
    final_proof_id = next(p["id"] for p in order["proofs"] if p["stage"] == "final_no_return")

    mediator_login(client)
    queue_order = get_order(client, order_id, as_buyer=False)
    fa = client.post(
        f"/api/proofs/{final_proof_id}/review",
        json={"decision": "approve", "expected_version": queue_order["version"]},
        headers=idem_headers(),
    )
    assert fa.status_code == 200, fa.text
    assert fa.json()["order_status"] == "SELLER_APPROVED"

    # Required seller feedback proof blocks PAID until uploaded and approved.
    blocked = client.post(
        f"/api/orders/{order_id}/transition",
        json={"to_status": "PAID", "paid_at": today.isoformat(), "expected_version": fa.json()["order_version"]},
        headers=idem_headers(),
    )
    assert blocked.status_code == 409
    assert blocked.json()["detail"]["code"] == "MISSING_REQUIRED_PROOF"

    buyer_login(client, "+919800000001")
    order = get_order(client, order_id)
    sf = upload_proof(
        client,
        order_id,
        "seller_feedback",
        review_url="https://example.test/seller-feedback",
    )
    assert sf["commit"].status_code == 201, sf["commit"].text
    order = get_order(client, order_id)
    assert order["status"] == "SELLER_APPROVED"
    sf_proof = next(p for p in order["proofs"] if p["stage"] == "seller_feedback")
    assert sf_proof["review_url"] == "https://example.test/seller-feedback"

    mediator_login(client)
    queue_order = get_order(client, order_id, as_buyer=False)
    sfa = client.post(
        f"/api/proofs/{sf_proof['id']}/review",
        json={"decision": "approve", "expected_version": queue_order["version"]},
        headers=idem_headers(),
    )
    assert sfa.status_code == 200, sfa.text
    assert sfa.json()["order_status"] == "SELLER_APPROVED"
    paid = client.post(
        f"/api/orders/{order_id}/transition",
        json={"to_status": "PAID", "paid_at": today.isoformat(), "expected_version": sfa.json()["order_version"]},
        headers=idem_headers(),
    )
    assert paid.status_code == 200, paid.text
    assert paid.json()["order"]["status"] == "PAID"


def test_disabled_proof_stage_blocks_upload(client, seeded):
    mediator_login(client)
    camp = next(
        c for c in client.get("/api/mediator/campaigns").json()["campaigns"]
        if "Amazon Home Essentials" in c["title"]
    )
    patch = client.patch(
        f"/api/mediator/campaigns/{camp['id']}",
        json={
            "proof_requirements": {
                "order": {"enabled": False, "required": False},
                "seller_feedback": {"enabled": False, "required": False},
            }
        },
        headers=idem_headers(),
    )
    assert patch.status_code == 200, patch.text
    # The order screenshot cannot be disabled.
    assert patch.json()["campaign"]["proof_requirements"]["order"] == {"enabled": True, "required": True}

    buyer_login(client, "+919800000001")
    # Seeded order AMZ-1002 is RETURN_WINDOW_PENDING (delivered), where seller feedback upload is normally allowed.
    orders = client.get("/api/buyer/orders").json()["orders"]
    order = next(o for o in orders if o["marketplace_order_id"] == "AMZ-1002")
    presign = client.post(
        "/api/proofs/presign",
        json={"order_id": order["id"], "stage": "seller_feedback", "mime_type": "image/png", "size_bytes": 100},
    )
    assert presign.status_code == 409
    assert presign.json()["detail"]["code"] == "PROOF_STAGE_DISABLED"
