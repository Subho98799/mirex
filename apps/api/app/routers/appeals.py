from __future__ import annotations

from typing import Literal
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field

from ..db import get_db
from ..errors import api_error, not_found
from ..idempotency import require_version_or_idempotency, run_idempotent
from ..security import Principal
from ..services.tenant_guard import (
    assert_mediator_unlocked,
    mediator_permission,
    require_buyer,
    require_mediator,
    write_audit,
)
from ..state_machine import ALLOWED_TRANSITIONS, POST_ORDER_STATES, assert_transition
from .orders import _order_snapshot

router = APIRouter(prefix="/api", tags=["appeals"])


class AppealCreateBody(BaseModel):
    reason: str = Field(min_length=5, max_length=2000)


class AppealResolveBody(BaseModel):
    status: Literal["resolved", "rejected"]
    resolution_note: str = Field(min_length=2, max_length=2000)
    expected_version: int | None = Field(default=None, ge=1)


@router.post("/orders/{order_id}/appeals", status_code=201)
def create_appeal(
    order_id: UUID,
    body: AppealCreateBody,
    request: Request,
    principal: Principal = Depends(require_buyer),
    conn: psycopg.Connection = Depends(get_db),
):
    def action():
        order = conn.execute(
            "SELECT * FROM orders WHERE id = %s AND buyer_id = %s FOR UPDATE",
            (order_id, principal.buyer_id),
        ).fetchone()
        if not order:
            raise not_found("Order")
        if order["status"] not in POST_ORDER_STATES:
            raise api_error(
                409,
                "APPEAL_NOT_ALLOWED",
                f"Appeals can only be opened from post-order states (currently {order['status']})",
                current_status=order["status"],
            )
        open_appeal = conn.execute(
            "SELECT 1 FROM appeals WHERE order_id = %s AND status IN ('open', 'under_review')",
            (order_id,),
        ).fetchone()
        if open_appeal:
            raise api_error(409, "APPEAL_EXISTS", "An appeal is already open for this order")

        before = _order_snapshot(dict(order))
        assert_transition(order["status"], "APPEAL_OPEN")
        appeal = conn.execute(
            """
            INSERT INTO appeals (order_id, mediator_id, buyer_id, reason, status, prior_order_status)
            VALUES (%s, %s, %s, %s, 'open', %s)
            RETURNING *
            """,
            (order_id, order["mediator_id"], principal.buyer_id, body.reason.strip(), order["status"]),
        ).fetchone()
        updated = conn.execute(
            "UPDATE orders SET status = 'APPEAL_OPEN', version = version + 1, updated_at = now() WHERE id = %s RETURNING *",
            (order_id,),
        ).fetchone()
        write_audit(
            conn,
            mediator_id=order["mediator_id"],
            actor_type="buyer",
            actor_id=principal.buyer_id,
            entity_type="order",
            entity_id=order_id,
            action="APPEAL_OPENED",
            source="portal",
            before=before,
            after={**_order_snapshot(dict(updated)), "appeal_id": str(appeal["id"]), "reason": appeal["reason"]},
        )
        return 201, {"appeal": dict(appeal), "order": dict(updated)}

    return run_idempotent(conn, principal, request, f"POST /api/orders/{order_id}/appeals", body.model_dump(mode="json"), action)


@router.get("/orders/{order_id}/appeals")
def list_order_appeals(
    order_id: UUID,
    principal: Principal = Depends(require_buyer),
    conn: psycopg.Connection = Depends(get_db),
):
    order = conn.execute(
        "SELECT id FROM orders WHERE id = %s AND buyer_id = %s", (order_id, principal.buyer_id)
    ).fetchone()
    if not order:
        raise not_found("Order")
    rows = conn.execute(
        "SELECT id, order_id, reason, status, resolution_note, created_at, resolved_at FROM appeals WHERE order_id = %s AND buyer_id = %s ORDER BY created_at DESC",
        (order_id, principal.buyer_id),
    ).fetchall()
    return {"appeals": [dict(r) for r in rows]}


@router.get("/mediator/appeals")
def mediator_appeals(
    status: str | None = None,
    principal: Principal = Depends(require_mediator),
    conn: psycopg.Connection = Depends(get_db),
):
    if status and status not in ("open", "under_review", "resolved", "rejected"):
        raise api_error(422, "INVALID_STATUS", "Invalid appeal status filter")
    rows = conn.execute(
        """
        SELECT a.*, o.marketplace_order_id, o.normalized_order_id, o.status AS order_status, o.version AS order_version,
               b.display_name AS buyer_name, b.phone_e164 AS buyer_phone
        FROM appeals a
        JOIN orders o ON o.id = a.order_id
        JOIN buyers b ON b.id = a.buyer_id
        WHERE a.mediator_id = %s
          AND (%s::text IS NULL OR a.status = %s)
        ORDER BY (a.status IN ('open', 'under_review')) DESC, a.created_at DESC
        LIMIT 200
        """,
        (principal.mediator_id, status, status),
    ).fetchall()
    return {"appeals": [dict(r) for r in rows]}


@router.post("/mediator/appeals/{appeal_id}/resolve")
def resolve_appeal(
    appeal_id: UUID,
    body: AppealResolveBody,
    request: Request,
    principal: Principal = Depends(mediator_permission("orders.write")),
    conn: psycopg.Connection = Depends(get_db),
):
    require_version_or_idempotency(request, body.expected_version)
    assert_mediator_unlocked(conn, principal.mediator_id, scope="hard")

    def action():
        row = conn.execute(
            """
            SELECT a.*, o.status AS order_status, o.version AS order_version
            FROM appeals a
            JOIN orders o ON o.id = a.order_id
            WHERE a.id = %s AND a.mediator_id = %s
            FOR UPDATE OF a, o
            """,
            (appeal_id, principal.mediator_id),
        ).fetchone()
        if not row:
            raise not_found("Appeal")
        if row["status"] not in ("open", "under_review"):
            raise api_error(409, "ALREADY_RESOLVED", f"Appeal is already {row['status']}")
        if row["order_status"] != "APPEAL_OPEN":
            raise api_error(409, "INVALID_STATE", f"Order is not APPEAL_OPEN (currently {row['order_status']})")
        if body.expected_version is not None and int(row["order_version"]) != body.expected_version:
            raise api_error(409, "VERSION_CONFLICT", "Order was updated by another request; reload and retry", current_version=row["order_version"])

        if body.status == "resolved":
            target = "SELLER_APPROVED"
        else:
            prior = row["prior_order_status"]
            target = prior if prior in ALLOWED_TRANSITIONS["APPEAL_OPEN"] else "SELLER_APPROVED"
        assert_transition("APPEAL_OPEN", target)

        appeal = conn.execute(
            """
            UPDATE appeals SET status = %s, resolution_note = %s, resolved_at = now()
            WHERE id = %s RETURNING *
            """,
            (body.status, body.resolution_note.strip(), appeal_id),
        ).fetchone()
        order = conn.execute(
            "UPDATE orders SET status = %s, version = version + 1, updated_at = now() WHERE id = %s RETURNING *",
            (target, row["order_id"]),
        ).fetchone()
        write_audit(
            conn,
            mediator_id=principal.mediator_id,
            actor_type="mediator_user",
            actor_id=principal.sub,
            entity_type="order",
            entity_id=row["order_id"],
            action="APPEAL_RESOLVED" if body.status == "resolved" else "APPEAL_REJECTED",
            source="portal",
            before={"appeal_status": row["status"], "order_status": row["order_status"], "order_version": row["order_version"]},
            after={
                "appeal_status": appeal["status"],
                "resolution_note": appeal["resolution_note"],
                "order_status": order["status"],
                "order_version": order["version"],
            },
        )
        return 200, {"appeal": dict(appeal), "order": dict(order)}

    return run_idempotent(conn, principal, request, f"POST /api/mediator/appeals/{appeal_id}/resolve", body.model_dump(mode="json"), action)
