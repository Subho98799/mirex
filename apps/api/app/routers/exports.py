from __future__ import annotations

from datetime import date
from typing import Any, Iterator
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends, Query
from fastapi.responses import StreamingResponse

from ..csv_sanitizer import iter_csv_bytes, safe_download_filename
from ..db import get_db
from ..errors import api_error
from ..security import Principal
from ..services.tenant_guard import (
    assert_mediator_unlocked,
    mediator_permission,
    require_buyer,
)
from ..state_machine import ALL_STATES

router = APIRouter(prefix="/api", tags=["exports"])


def _inr(paise: Any) -> str:
    if paise is None:
        return ""
    return f"{int(paise) / 100:.2f}"


def _iso(value: Any) -> str:
    if value is None:
        return ""
    if hasattr(value, "isoformat"):
        return value.isoformat()
    return str(value)


def _csv_response(filename: str, header: list[str], rows: Iterator[list[Any]]) -> StreamingResponse:
    safe = safe_download_filename(filename)
    return StreamingResponse(
        iter_csv_bytes(header, rows),
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="{safe}"',
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.get("/buyer/orders/export.csv")
def buyer_orders_export(
    principal: Principal = Depends(require_buyer),
    conn: psycopg.Connection = Depends(get_db),
):
    rows = conn.execute(
        """
        SELECT o.id, o.marketplace_order_id, o.reviewer_name, o.status,
               c.title AS campaign_title, c.platform, c.review_type, m.name AS mediator_name,
               o.paid_amount_paise, o.expected_refund_paise, o.ordered_at, o.delivered_at,
               o.return_due_at, o.paid_at, o.payout_method, o.payout_ref, o.created_at
        FROM orders o
        JOIN campaigns c ON c.id = o.campaign_id
        JOIN mediators m ON m.id = o.mediator_id
        WHERE o.buyer_id = %s
        ORDER BY o.created_at DESC
        """,
        (principal.buyer_id,),
    ).fetchall()
    header = [
        "order_id", "marketplace_order_id", "mediator", "campaign", "platform", "review_type",
        "status", "paid_amount_inr", "expected_refund_inr", "ordered_at", "delivered_at",
        "return_due_at", "paid_at", "payout_method", "payout_ref", "reviewer_name", "created_at",
    ]
    gen = (
        [
            r["id"], r["marketplace_order_id"], r["mediator_name"], r["campaign_title"], r["platform"],
            r["review_type"], r["status"], _inr(r["paid_amount_paise"]), _inr(r["expected_refund_paise"]),
            _iso(r["ordered_at"]), _iso(r["delivered_at"]), _iso(r["return_due_at"]), _iso(r["paid_at"]),
            r["payout_method"], r["payout_ref"], r["reviewer_name"], _iso(r["created_at"]),
        ]
        for r in rows
    )
    return _csv_response("mirex-buyer-orders.csv", header, gen)


@router.get("/mediator/exports/seller.csv")
def mediator_seller_export(
    seller_id: UUID | None = None,
    campaign_id: UUID | None = None,
    status: str | None = None,
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    principal: Principal = Depends(mediator_permission("exports.read")),
    conn: psycopg.Connection = Depends(get_db),
):
    # Soft-lock blocks bulk exports; hard-lock blocks too (423 BILLING_SOFT_LOCKED / BILLING_HARD_LOCKED).
    assert_mediator_unlocked(conn, principal.mediator_id, scope="soft")
    if status and status not in ALL_STATES:
        raise api_error(422, "INVALID_STATUS", "Invalid status filter")
    if date_from and date_to and date_to < date_from:
        raise api_error(422, "INVALID_DATE_RANGE", "date_to must be on or after date_from")

    where = ["o.mediator_id = %s"]
    params: list[Any] = [principal.mediator_id]
    if seller_id:
        where.append("o.seller_id = %s")
        params.append(seller_id)
    if campaign_id:
        where.append("o.campaign_id = %s")
        params.append(campaign_id)
    if status:
        where.append("o.status = %s")
        params.append(status)
    if date_from:
        where.append("o.ordered_at >= %s")
        params.append(date_from)
    if date_to:
        where.append("o.ordered_at <= %s")
        params.append(date_to)

    sql = (
        """
        SELECT o.id, o.marketplace_order_id, o.normalized_order_id, o.status,
               s.name AS seller_name, c.title AS campaign_title, c.platform, c.review_type,
               b.display_name AS buyer_name, b.phone_e164 AS buyer_phone, o.reviewer_name,
               o.upi_id, o.whatsapp_number, o.paid_amount_paise, o.expected_refund_paise,
               o.ordered_at, o.delivered_at, o.return_due_at, o.paid_at, o.payout_method,
               o.payout_ref, o.notes, o.created_at
        FROM orders o
        JOIN sellers s ON s.id = o.seller_id
        JOIN campaigns c ON c.id = o.campaign_id
        JOIN buyers b ON b.id = o.buyer_id
        WHERE """
        + " AND ".join(where)
        + " ORDER BY o.created_at DESC"
    )
    rows = conn.execute(sql, params).fetchall()
    header = [
        "order_id", "marketplace_order_id", "normalized_order_id", "seller_name", "campaign_title",
        "platform", "review_type", "buyer_name", "buyer_phone", "reviewer_name", "upi_id",
        "whatsapp_number", "paid_amount_inr", "expected_refund_inr", "status", "ordered_at",
        "delivered_at", "return_due_at", "paid_at", "payout_method", "payout_ref", "notes", "created_at",
    ]
    gen = (
        [
            r["id"], r["marketplace_order_id"], r["normalized_order_id"], r["seller_name"],
            r["campaign_title"], r["platform"], r["review_type"], r["buyer_name"], r["buyer_phone"],
            r["reviewer_name"], r["upi_id"], r["whatsapp_number"], _inr(r["paid_amount_paise"]),
            _inr(r["expected_refund_paise"]), r["status"], _iso(r["ordered_at"]), _iso(r["delivered_at"]),
            _iso(r["return_due_at"]), _iso(r["paid_at"]), r["payout_method"], r["payout_ref"],
            r["notes"], _iso(r["created_at"]),
        ]
        for r in rows
    )
    return _csv_response("mirex-seller-export.csv", header, gen)
