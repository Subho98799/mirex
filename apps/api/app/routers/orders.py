from __future__ import annotations

from datetime import date, timedelta
from typing import Any
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field
from psycopg.types.json import Jsonb

from ..db import get_db
from ..errors import api_error, not_found
from ..idempotency import require_version_or_idempotency, run_idempotent
from ..security import Principal, normalize_phone_e164
from ..services.billing_service import record_billing_entry
from ..services.campaign_config import normalize_proof_requirements, validate_custom_values
from ..services.dedup_service import (
    normalize_order_id,
    order_bundle_dedup_flags,
    order_dedup_flags,
)
from ..services.followup_service import today_ist
from ..services.tenant_guard import (
    MEDIATOR_PERMISSIONS,
    assert_mediator_unlocked,
    get_principal,
    require_buyer,
    require_mediator,
    write_audit,
)
from ..state_machine import ALL_STATES, InvalidTransition, assert_transition
from ..storage_r2 import StorageError, get_storage

router = APIRouter(prefix="/api", tags=["orders"])

BUYER_ORDER_SELECT = """
    SELECT o.id, o.mediator_id, m.name AS mediator_name, o.campaign_id,
           c.title AS campaign_title, c.platform, c.review_type,
           c.product_link, c.review_min_days, c.review_max_days, c.refund_timeline,
           c.custom_fields, c.proof_requirements,
           o.marketplace_order_id, o.normalized_order_id, o.reviewer_name,
           o.custom_field_values,
           o.paid_amount_paise, o.expected_refund_paise,
           o.ordered_at, o.delivered_at, o.return_due_at,
           o.upi_id, o.whatsapp_number, o.status, o.paid_at, o.payout_method, o.payout_ref,
           o.version, o.created_at, o.updated_at
    FROM orders o
    JOIN campaigns c ON c.id = o.campaign_id
    JOIN mediators m ON m.id = o.mediator_id
"""


class SubmitOrderBody(BaseModel):
    marketplace_order_id: str = Field(min_length=1, max_length=128)
    paid_amount_paise: int = Field(ge=0, le=100_000_000)
    ordered_at: date
    delivered_at: date | None = None
    upi_id: str | None = Field(default=None, max_length=120)
    whatsapp_number: str | None = Field(default=None, max_length=32)
    reviewer_name: str | None = Field(default=None, max_length=120)
    custom_field_values: dict[str, Any] | None = None
    expected_version: int | None = Field(default=None, ge=1)


class MarkDeliveredBody(BaseModel):
    delivered_at: date | None = None
    expected_version: int | None = Field(default=None, ge=1)


class TransitionBody(BaseModel):
    to_status: str = Field(min_length=2, max_length=40)
    expected_version: int | None = Field(default=None, ge=1)
    paid_at: date | None = None
    payout_method: str | None = Field(default=None, max_length=40)
    payout_ref: str | None = Field(default=None, max_length=160)


def _proof_public(p: dict[str, Any], include_preview: bool = True) -> dict[str, Any]:
    item = {
        "id": p["id"],
        "order_id": p["order_id"],
        "stage": p["stage"],
        "mime_type": p["mime_type"],
        "size_bytes": p["size_bytes"],
        "sha256_hex": p["sha256_hex"],
        "verified_status": p["verified_status"],
        "reviewer_note": p["reviewer_note"],
        "review_url": p.get("review_url") if isinstance(p, dict) else None,
        "uploaded_at": p["uploaded_at"],
    }
    if include_preview:
        try:
            item["preview_url"] = get_storage().presign_get(p["object_key"], ttl=300)
        except StorageError:
            item["preview_url"] = None
    return item


def _order_snapshot(order: dict[str, Any]) -> dict[str, Any]:
    keys = (
        "id", "mediator_id", "campaign_id", "seller_id", "buyer_id", "slot_request_id",
        "marketplace_order_id", "normalized_order_id", "reviewer_name", "paid_amount_paise",
        "expected_refund_paise", "ordered_at", "delivered_at", "return_due_at", "upi_id",
        "whatsapp_number", "status", "paid_at", "payout_method", "payout_ref", "version",
        "custom_field_values",
    )
    snap = {}
    for k in keys:
        v = order.get(k)
        snap[k] = str(v) if isinstance(v, UUID) else (v.isoformat() if isinstance(v, date) else v)
    return snap


def get_mediator_order_detail(conn: psycopg.Connection, mediator_id: UUID, order_id: UUID) -> dict[str, Any]:
    row = conn.execute(
        """
        SELECT o.*, c.title AS campaign_title, c.platform, c.review_type, c.return_window_days,
               c.product_link, c.review_min_days, c.review_max_days, c.refund_timeline,
               c.rules_text AS campaign_rules, c.custom_fields, c.proof_requirements,
               s.name AS seller_name,
               COALESCE(b.display_name, b.email) AS buyer_name,
               COALESCE(b.phone_e164, b.whatsapp_number, b.email) AS buyer_phone,
               b.email AS buyer_email, b.whatsapp_number AS buyer_whatsapp_number
        FROM orders o
        JOIN campaigns c ON c.id = o.campaign_id
        JOIN sellers s ON s.id = o.seller_id
        JOIN buyers b ON b.id = o.buyer_id
        WHERE o.id = %s AND o.mediator_id = %s
        """,
        (order_id, mediator_id),
    ).fetchone()
    if not row:
        raise not_found("Order")
    proofs = conn.execute(
        "SELECT * FROM order_proofs WHERE order_id = %s AND mediator_id = %s ORDER BY uploaded_at DESC",
        (order_id, mediator_id),
    ).fetchall()
    appeals = conn.execute(
        "SELECT * FROM appeals WHERE order_id = %s AND mediator_id = %s ORDER BY created_at DESC",
        (order_id, mediator_id),
    ).fetchall()
    proofs_pub = [_proof_public(dict(p)) for p in proofs]
    dedup = order_bundle_dedup_flags(
        conn,
        mediator_id,
        order_id,
        row["normalized_order_id"],
        [p["sha256_hex"] for p in proofs],
    )
    result = dict(row)
    result["proofs"] = proofs_pub
    result["appeals"] = [dict(a) for a in appeals]
    result["dedup"] = dedup
    result["is_delivered"] = bool(row["delivered_at"] and row["delivered_at"] <= today_ist())
    return result


@router.get("/buyer/orders")
def buyer_orders(
    principal: Principal = Depends(require_buyer),
    conn: psycopg.Connection = Depends(get_db),
):
    rows = conn.execute(
        BUYER_ORDER_SELECT + " WHERE o.buyer_id = %s ORDER BY o.created_at DESC",
        (principal.buyer_id,),
    ).fetchall()
    orders = [dict(r) for r in rows]
    total_paid = sum(int(o["paid_amount_paise"] or 0) for o in orders)
    pending_refund = sum(
        int(o["expected_refund_paise"] or 0)
        for o in orders
        if o["status"] not in ("PAID", "REJECTED", "CANCELLED")
    )
    received = sum(int(o["expected_refund_paise"] or 0) for o in orders if o["status"] == "PAID")
    return {
        "orders": orders,
        "summary": {
            "order_count": len(orders),
            "total_paid_paise": total_paid,
            "pending_refund_paise": pending_refund,
            "received_paise": received,
        },
    }


@router.get("/buyer/orders/{order_id}")
def buyer_order_detail(
    order_id: UUID,
    principal: Principal = Depends(require_buyer),
    conn: psycopg.Connection = Depends(get_db),
):
    row = conn.execute(
        BUYER_ORDER_SELECT + " WHERE o.id = %s AND o.buyer_id = %s",
        (order_id, principal.buyer_id),
    ).fetchone()
    if not row:
        raise not_found("Order")
    proofs = conn.execute(
        "SELECT * FROM order_proofs WHERE order_id = %s AND mediator_id = %s ORDER BY uploaded_at DESC",
        (order_id, row["mediator_id"]),
    ).fetchall()
    appeals = conn.execute(
        "SELECT id, order_id, reason, status, resolution_note, created_at, resolved_at FROM appeals WHERE order_id = %s AND buyer_id = %s ORDER BY created_at DESC",
        (order_id, principal.buyer_id),
    ).fetchall()
    data = dict(row)
    data["proofs"] = [_proof_public(dict(p)) for p in proofs]
    data["appeals"] = [dict(a) for a in appeals]
    data["is_delivered"] = bool(row["delivered_at"] and row["delivered_at"] <= today_ist())
    return {"order": data}


@router.post("/orders/{order_id}/submit-order")
def submit_order(
    order_id: UUID,
    body: SubmitOrderBody,
    request: Request,
    principal: Principal = Depends(require_buyer),
    conn: psycopg.Connection = Depends(get_db),
):
    require_version_or_idempotency(request, body.expected_version)

    def action():
        order = conn.execute(
            "SELECT * FROM orders WHERE id = %s AND buyer_id = %s FOR UPDATE",
            (order_id, principal.buyer_id),
        ).fetchone()
        if not order:
            raise not_found("Order")
        if body.expected_version is not None and int(order["version"]) != body.expected_version:
            raise api_error(
                409,
                "VERSION_CONFLICT",
                "Order was updated by another request; reload and retry",
                current_version=order["version"],
            )
        if order["status"] != "SLOT_APPROVED":
            raise api_error(
                409,
                "INVALID_STATE",
                f"Order must be SLOT_APPROVED to submit order details (currently {order['status']})",
                current_status=order["status"],
            )
        try:
            normalized = normalize_order_id(body.marketplace_order_id)
        except ValueError as exc:
            raise api_error(422, "INVALID_ORDER_ID", str(exc))

        duplicate = conn.execute(
            "SELECT id FROM orders WHERE mediator_id = %s AND normalized_order_id = %s AND id <> %s",
            (order["mediator_id"], normalized, order_id),
        ).fetchone()
        if duplicate:
            raise api_error(409, "DUPLICATE_ORDER_ID", "This marketplace order ID is already recorded in this workspace")

        order_proof = conn.execute(
            """
            SELECT 1 FROM order_proofs
            WHERE order_id = %s AND mediator_id = %s AND stage = 'order' AND verified_status <> 'rejected'
            LIMIT 1
            """,
            (order_id, order["mediator_id"]),
        ).fetchone()
        if not order_proof:
            raise api_error(
                409,
                "ORDER_PROOF_REQUIRED",
                "Upload the order screenshot before submitting the order.",
            )

        whatsapp = order["whatsapp_number"]
        if body.whatsapp_number:
            try:
                whatsapp = normalize_phone_e164(body.whatsapp_number)
            except ValueError as exc:
                raise api_error(422, "INVALID_PHONE", str(exc))

        campaign = conn.execute(
            "SELECT return_window_days, custom_fields FROM campaigns WHERE id = %s", (order["campaign_id"],)
        ).fetchone()
        try:
            custom_values = validate_custom_values(campaign["custom_fields"] or [], body.custom_field_values)
        except ValueError as exc:
            raise api_error(422, "INVALID_CUSTOM_FIELD_VALUE", str(exc))
        base_date = body.delivered_at or body.ordered_at
        return_due_at = base_date + timedelta(days=int(campaign["return_window_days"]))
        if body.delivered_at and body.delivered_at < body.ordered_at:
            raise api_error(422, "INVALID_DATES", "delivered_at cannot be before ordered_at")

        before = _order_snapshot(dict(order))
        updated = conn.execute(
            """
            UPDATE orders
            SET marketplace_order_id = %s,
                normalized_order_id = %s,
                reviewer_name = COALESCE(%s, reviewer_name),
                paid_amount_paise = %s,
                ordered_at = %s,
                delivered_at = %s,
                return_due_at = %s,
                upi_id = COALESCE(%s, upi_id),
                whatsapp_number = %s,
                custom_field_values = %s,
                status = 'ORDER_SUBMITTED',
                version = version + 1,
                updated_at = now()
            WHERE id = %s AND buyer_id = %s
            RETURNING *
            """,
            (
                body.marketplace_order_id.strip(),
                normalized,
                (body.reviewer_name or "").strip() or None,
                body.paid_amount_paise,
                body.ordered_at,
                body.delivered_at,
                return_due_at,
                (body.upi_id or "").strip() or None,
                whatsapp,
                Jsonb(custom_values),
                order_id,
                principal.buyer_id,
            ),
        ).fetchone()
        if body.whatsapp_number:
            # Persist the buyer's WhatsApp number for future orders and wa.me follow-ups.
            conn.execute("UPDATE buyers SET whatsapp_number = %s WHERE id = %s", (whatsapp, principal.buyer_id))
        write_audit(
            conn,
            mediator_id=order["mediator_id"],
            actor_type="buyer",
            actor_id=principal.buyer_id,
            entity_type="order",
            entity_id=order_id,
            action="ORDER_SUBMITTED",
            source="portal",
            before=before,
            after=_order_snapshot(dict(updated)),
        )
        dedup = order_dedup_flags(conn, order["mediator_id"], normalized, exclude_order_id=order_id)
        return 200, {"order": dict(updated), "dedup": dedup}

    return run_idempotent(conn, principal, request, f"POST /api/orders/{order_id}/submit-order", body.model_dump(mode="json"), action)


@router.post("/orders/{order_id}/mark-delivered")
def mark_delivered(
    order_id: UUID,
    body: MarkDeliveredBody,
    request: Request,
    principal: Principal = Depends(require_buyer),
    conn: psycopg.Connection = Depends(get_db),
):
    """Buyer confirms the parcel arrived; unlocks review/rating and seller feedback."""
    require_version_or_idempotency(request, body.expected_version)

    def action():
        order = conn.execute(
            "SELECT * FROM orders WHERE id = %s AND buyer_id = %s FOR UPDATE",
            (order_id, principal.buyer_id),
        ).fetchone()
        if not order:
            raise not_found("Order")
        if body.expected_version is not None and int(order["version"]) != body.expected_version:
            raise api_error(
                409,
                "VERSION_CONFLICT",
                "Order was updated by another request; reload and retry",
                current_version=order["version"],
            )
        if order["status"] != "ORDER_SUBMITTED":
            raise api_error(
                409,
                "INVALID_STATE",
                f"Order must be ORDER_SUBMITTED to mark delivered (currently {order['status']})",
                current_status=order["status"],
            )
        if order["delivered_at"] is not None:
            raise api_error(409, "ALREADY_DELIVERED", "This order is already marked delivered")
        delivered_at = body.delivered_at or today_ist()
        if order["ordered_at"] and delivered_at < order["ordered_at"]:
            raise api_error(422, "INVALID_DATES", "delivered_at cannot be before ordered_at")
        if delivered_at > today_ist():
            raise api_error(422, "INVALID_DATES", "delivered_at cannot be in the future")
        campaign = conn.execute(
            "SELECT return_window_days FROM campaigns WHERE id = %s", (order["campaign_id"],)
        ).fetchone()
        return_due_at = delivered_at + timedelta(days=int(campaign["return_window_days"]))
        before = _order_snapshot(dict(order))
        updated = conn.execute(
            """
            UPDATE orders
            SET delivered_at = %s, return_due_at = %s,
                version = version + 1, updated_at = now()
            WHERE id = %s AND buyer_id = %s
            RETURNING *
            """,
            (delivered_at, return_due_at, order_id, principal.buyer_id),
        ).fetchone()
        write_audit(
            conn,
            mediator_id=order["mediator_id"],
            actor_type="buyer",
            actor_id=principal.buyer_id,
            entity_type="order",
            entity_id=order_id,
            action="ORDER_DELIVERED",
            source="portal",
            before=before,
            after=_order_snapshot(dict(updated)),
        )
        return 200, {"order": {**dict(updated), "is_delivered": True}}

    return run_idempotent(conn, principal, request, f"POST /api/orders/{order_id}/mark-delivered", body.model_dump(mode="json"), action)


@router.post("/orders/{order_id}/transition")
def transition_order(
    order_id: UUID,
    body: TransitionBody,
    request: Request,
    principal: Principal = Depends(get_principal),
    conn: psycopg.Connection = Depends(get_db),
):
    if principal.role not in ("mediator_user", "platform_admin"):
        raise api_error(403, "FORBIDDEN", "Only mediator users or platform admins can transition orders")
    if principal.role == "mediator_user":
        allowed = MEDIATOR_PERMISSIONS["orders.write"]
        if principal.user_role not in allowed:
            raise api_error(403, "FORBIDDEN_ROLE", "Role lacks permission orders.write")
        assert_mediator_unlocked(conn, principal.mediator_id, scope="hard")
    require_version_or_idempotency(request, body.expected_version)
    if body.to_status not in ALL_STATES:
        raise api_error(422, "INVALID_STATUS", f"Unknown order status {body.to_status!r}")

    def action():
        if principal.role == "mediator_user":
            order = conn.execute(
                "SELECT * FROM orders WHERE id = %s AND mediator_id = %s FOR UPDATE",
                (order_id, principal.mediator_id),
            ).fetchone()
        else:
            order = conn.execute("SELECT * FROM orders WHERE id = %s FOR UPDATE", (order_id,)).fetchone()
        if not order:
            raise not_found("Order")
        if body.expected_version is not None and int(order["version"]) != body.expected_version:
            raise api_error(
                409,
                "VERSION_CONFLICT",
                "Order was updated by another request; reload and retry",
                current_version=order["version"],
            )
        try:
            assert_transition(order["status"], body.to_status)
        except InvalidTransition as exc:
            raise api_error(409, "INVALID_TRANSITION", str(exc), current_status=order["status"], target_status=body.to_status)
        if body.to_status == "PAID":
            campaign = conn.execute(
                "SELECT proof_requirements FROM campaigns WHERE id = %s", (order["campaign_id"],)
            ).fetchone()
            preq = normalize_proof_requirements(campaign["proof_requirements"] if campaign else None)
            if preq["seller_feedback"]["enabled"] and preq["seller_feedback"]["required"]:
                sf = conn.execute(
                    "SELECT 1 FROM order_proofs WHERE order_id = %s AND stage = 'seller_feedback' AND verified_status = 'approved'",
                    (order_id,),
                ).fetchone()
                if not sf:
                    raise api_error(
                        409,
                        "MISSING_REQUIRED_PROOF",
                        "Seller feedback screenshot is required and must be approved before marking this order PAID",
                    )

        before = _order_snapshot(dict(order))
        paid_at = order["paid_at"]
        payout_method = order["payout_method"]
        payout_ref = order["payout_ref"]
        if body.to_status == "PAID":
            if body.paid_at is None:
                raise api_error(422, "PAID_AT_REQUIRED", "paid_at is required when transitioning to PAID")
            paid_at = body.paid_at
            payout_method = (body.payout_method or "MANUAL").strip()
            payout_ref = (body.payout_ref or f"MANUAL-{str(order_id)[:8]}").strip()

        updated = conn.execute(
            """
            UPDATE orders
            SET status = %s, paid_at = %s, payout_method = %s, payout_ref = %s,
                version = version + 1, updated_at = now()
            WHERE id = %s
            RETURNING *
            """,
            (body.to_status, paid_at, payout_method, payout_ref, order_id),
        ).fetchone()

        billing_entry = None
        if body.to_status == "PAID":
            # Same DB transaction as the PAID transition: live unbilled counter updates immediately.
            billing_entry = record_billing_entry(conn, order["mediator_id"], order_id)

        write_audit(
            conn,
            mediator_id=order["mediator_id"],
            actor_type=principal.role,
            actor_id=principal.sub,
            entity_type="order",
            entity_id=order_id,
            action=f"ORDER_TRANSITION_{order['status']}_TO_{body.to_status}",
            source="portal" if principal.role == "mediator_user" else "admin",
            before=before,
            after={**_order_snapshot(dict(updated)), "billing_entry_id": str(billing_entry["id"]) if billing_entry else None},
        )
        result: dict[str, Any] = {"order": dict(updated)}
        if billing_entry:
            result["billing_entry"] = billing_entry
        return 200, result

    return run_idempotent(conn, principal, request, f"POST /api/orders/{order_id}/transition", body.model_dump(mode="json"), action)


@router.get("/mediator/orders")
def mediator_orders(
    status: str | None = None,
    campaign_id: UUID | None = None,
    seller_id: UUID | None = None,
    search: str | None = None,
    limit: int = 200,
    principal: Principal = Depends(require_mediator),
    conn: psycopg.Connection = Depends(get_db),
):
    if status and status not in ALL_STATES:
        raise api_error(422, "INVALID_STATUS", "Invalid status filter")
    limit = min(max(limit, 1), 500)
    rows = conn.execute(
        """
        SELECT o.*, c.title AS campaign_title, c.platform, s.name AS seller_name,
               COALESCE(b.display_name, b.email) AS buyer_name,
               COALESCE(b.phone_e164, b.whatsapp_number, b.email) AS buyer_phone,
               (SELECT COUNT(*)::int FROM order_proofs p WHERE p.order_id = o.id AND p.verified_status = 'pending') AS pending_proof_count
        FROM orders o
        JOIN campaigns c ON c.id = o.campaign_id
        JOIN sellers s ON s.id = o.seller_id
        JOIN buyers b ON b.id = o.buyer_id
        WHERE o.mediator_id = %s
          AND (%s::text IS NULL OR o.status = %s)
          AND (%s::uuid IS NULL OR o.campaign_id = %s)
          AND (%s::uuid IS NULL OR o.seller_id = %s)
          AND (
              %s::text IS NULL OR %s::text = ''
              OR o.marketplace_order_id ILIKE '%%' || %s || '%%'
              OR o.normalized_order_id ILIKE '%%' || %s || '%%'
              OR b.display_name ILIKE '%%' || %s || '%%'
              OR o.reviewer_name ILIKE '%%' || %s || '%%'
          )
        ORDER BY (o.status IN ('SELLER_APPROVED', 'FINAL_PROOF_SUBMITTED')) DESC, o.updated_at DESC
        LIMIT %s
        """,
        (
            principal.mediator_id,
            status, status,
            campaign_id, campaign_id,
            seller_id, seller_id,
            search, search, search, search, search, search,
            limit,
        ),
    ).fetchall()
    return {"orders": [dict(r) for r in rows]}


@router.get("/mediator/orders/{order_id}")
def mediator_order_detail(
    order_id: UUID,
    principal: Principal = Depends(require_mediator),
    conn: psycopg.Connection = Depends(get_db),
):
    return {"order": get_mediator_order_detail(conn, principal.mediator_id, order_id)}
