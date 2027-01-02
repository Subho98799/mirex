from __future__ import annotations

from datetime import date, timedelta
from typing import Any, Literal
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field

from ..db import get_db
from ..errors import api_error, not_found
from ..idempotency import run_idempotent
from ..security import Principal, hash_password
from ..services.billing_service import (
    generate_invoice,
    mark_invoice_paid,
    set_lock_state,
)
from ..services.dedup_service import anonymized_collision_alerts
from ..services.followup_service import today_ist
from ..services.tenant_guard import require_admin, write_audit

router = APIRouter(prefix="/api/admin", tags=["admin"])


class MediatorCreateBody(BaseModel):
    name: str = Field(min_length=2, max_length=160)
    slug: str = Field(min_length=2, max_length=64, pattern=r"^[a-z0-9][a-z0-9-]*$")
    invite_code: str = Field(min_length=4, max_length=32, pattern=r"^[A-Za-z0-9_-]+$")
    owner_email: str = Field(min_length=3, max_length=320)
    owner_password: str = Field(min_length=8, max_length=256)
    owner_phone: str | None = Field(default=None, max_length=32)
    rate_paise_per_deal: int = Field(default=400, ge=0, le=100_000)
    billing_grace_days: int = Field(default=7, ge=0, le=365)


class MediatorPatchBody(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=160)
    rate_paise_per_deal: int | None = Field(default=None, ge=0, le=100_000)
    billing_grace_days: int | None = Field(default=None, ge=0, le=365)
    status: Literal["active", "suspended"] | None = None


class GenerateInvoiceBody(BaseModel):
    mediator_id: UUID
    period_start: date | None = None
    period_end: date | None = None


class MarkPaidBody(BaseModel):
    invoice_ref: str | None = Field(default=None, max_length=120)


class LockStateBody(BaseModel):
    lock_state: Literal["none", "grace_warning", "soft_locked", "hard_locked"]
    reason: str | None = Field(default=None, max_length=500)


def _mediator_admin_dict(row: dict[str, Any]) -> dict[str, Any]:
    return dict(row)


@router.get("/overview")
def admin_overview(
    principal: Principal = Depends(require_admin),
    conn: psycopg.Connection = Depends(get_db),
):
    mediators = conn.execute(
        "SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE status = 'active')::int AS active FROM mediators"
    ).fetchone()
    buyers = conn.execute("SELECT COUNT(*)::int AS cnt FROM buyers").fetchone()["cnt"]
    orders = conn.execute(
        "SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE status = 'PAID')::int AS paid FROM orders"
    ).fetchone()
    unbilled = conn.execute(
        "SELECT COUNT(*)::int AS cnt, COALESCE(SUM(amount_paise), 0)::int AS amount FROM billing_ledger_entries WHERE billing_period_id IS NULL"
    ).fetchone()
    invoiced = conn.execute(
        "SELECT COUNT(*)::int AS cnt, COALESCE(SUM(amount_paise), 0)::int AS amount FROM billing_periods WHERE status <> 'paid'"
    ).fetchone()
    paid_invoices = conn.execute(
        "SELECT COALESCE(SUM(amount_paise), 0)::int AS amount FROM billing_periods WHERE status = 'paid'"
    ).fetchone()
    locked = conn.execute(
        "SELECT COUNT(*)::int AS cnt FROM mediators WHERE lock_state <> 'none'"
    ).fetchone()["cnt"]
    alerts = anonymized_collision_alerts(conn)
    recent_audit = conn.execute(
        """
        SELECT a.*, m.name AS mediator_name
        FROM audit_logs a LEFT JOIN mediators m ON m.id = a.mediator_id
        ORDER BY a.created_at DESC LIMIT 12
        """
    ).fetchall()
    return {
        "mediators_total": mediators["total"],
        "mediators_active": mediators["active"],
        "mediators_locked": locked,
        "buyers_total": buyers,
        "orders_total": orders["total"],
        "orders_paid": orders["paid"],
        "unbilled_completed_deals": unbilled["cnt"],
        "unbilled_amount_paise": unbilled["amount"],
        "open_invoice_count": invoiced["cnt"],
        "open_invoice_amount_paise": invoiced["amount"],
        "paid_invoice_amount_paise": paid_invoices["amount"],
        "collision_alert_count": len(alerts),
        "recent_audit": [dict(r) for r in recent_audit],
    }


@router.get("/mediators")
def admin_list_mediators(
    principal: Principal = Depends(require_admin),
    conn: psycopg.Connection = Depends(get_db),
):
    rows = conn.execute(
        """
        SELECT m.*,
               (SELECT mu.email FROM mediator_users mu
                WHERE mu.mediator_id = m.id
                ORDER BY (mu.role = 'owner') DESC, mu.created_at ASC LIMIT 1) AS owner_email,
               COALESCE(u.cnt, 0)::int AS unbilled_completed_deals,
               COALESCE(u.amt, 0)::int AS estimated_unbilled_paise,
               (SELECT COUNT(*)::int FROM billing_periods bp WHERE bp.mediator_id = m.id AND bp.status <> 'paid') AS open_invoice_count,
               (SELECT COUNT(*)::int FROM campaigns c WHERE c.mediator_id = m.id) AS campaign_count,
               (SELECT COUNT(*)::int FROM orders o WHERE o.mediator_id = m.id) AS order_count,
               (SELECT COUNT(*)::int FROM buyers bm JOIN buyer_mediator_memberships mm ON mm.buyer_id = bm.id WHERE mm.mediator_id = m.id) AS buyer_count
        FROM mediators m
        LEFT JOIN (
            SELECT mediator_id, COUNT(*) AS cnt, SUM(amount_paise) AS amt
            FROM billing_ledger_entries WHERE billing_period_id IS NULL GROUP BY mediator_id
        ) u ON u.mediator_id = m.id
        ORDER BY m.created_at DESC
        """
    ).fetchall()
    return {"mediators": [_mediator_admin_dict(dict(r)) for r in rows]}


@router.post("/mediators", status_code=201)
def admin_create_mediator(
    body: MediatorCreateBody,
    request: Request,
    principal: Principal = Depends(require_admin),
    conn: psycopg.Connection = Depends(get_db),
):
    def action():
        try:
            with conn.transaction():
                mediator = conn.execute(
                    """
                    INSERT INTO mediators (name, slug, invite_code, rate_paise_per_deal, billing_grace_days)
                    VALUES (%s, %s, upper(%s), %s, %s)
                    RETURNING *
                    """,
                    (
                        body.name.strip(),
                        body.slug.strip().lower(),
                        body.invite_code.strip(),
                        body.rate_paise_per_deal,
                        body.billing_grace_days,
                    ),
                ).fetchone()
                owner = conn.execute(
                    """
                    INSERT INTO mediator_users (mediator_id, email, phone_e164, role, password_hash)
                    VALUES (%s, %s, %s, 'owner', %s)
                    RETURNING id, email, phone_e164, role, is_active, created_at
                    """,
                    (
                        mediator["id"],
                        body.owner_email.strip().lower(),
                        (body.owner_phone or "").strip() or None,
                        hash_password(body.owner_password),
                    ),
                ).fetchone()
                write_audit(
                    conn,
                    mediator_id=mediator["id"],
                    actor_type="platform_admin",
                    actor_id=principal.sub,
                    entity_type="mediator",
                    entity_id=mediator["id"],
                    action="MEDIATOR_CREATED",
                    source="admin",
                    after={
                        "name": mediator["name"],
                        "slug": mediator["slug"],
                        "invite_code": mediator["invite_code"],
                        "rate_paise_per_deal": mediator["rate_paise_per_deal"],
                        "billing_grace_days": mediator["billing_grace_days"],
                        "owner_email": owner["email"],
                    },
                )
        except psycopg.errors.UniqueViolation:
            raise api_error(409, "MEDIATOR_ALREADY_EXISTS", "slug, invite_code, or owner email is already in use")
        return 201, {"mediator": dict(mediator), "owner": dict(owner)}

    return run_idempotent(conn, principal, request, "POST /api/admin/mediators", body.model_dump(mode="json", exclude={"owner_password"}), action)


@router.patch("/mediators/{mediator_id}")
def admin_patch_mediator(
    mediator_id: UUID,
    body: MediatorPatchBody,
    request: Request,
    principal: Principal = Depends(require_admin),
    conn: psycopg.Connection = Depends(get_db),
):
    def action():
        before = conn.execute("SELECT * FROM mediators WHERE id = %s FOR UPDATE", (mediator_id,)).fetchone()
        if not before:
            raise not_found("Mediator")
        new_name = before["name"] if body.name is None else body.name.strip()
        new_rate = before["rate_paise_per_deal"] if body.rate_paise_per_deal is None else body.rate_paise_per_deal
        new_grace = before["billing_grace_days"] if body.billing_grace_days is None else body.billing_grace_days
        new_status = before["status"] if body.status is None else body.status
        after = conn.execute(
            """
            UPDATE mediators SET name = %s, rate_paise_per_deal = %s, billing_grace_days = %s, status = %s
            WHERE id = %s RETURNING *
            """,
            (new_name, new_rate, new_grace, new_status, mediator_id),
        ).fetchone()
        write_audit(
            conn,
            mediator_id=mediator_id,
            actor_type="platform_admin",
            actor_id=principal.sub,
            entity_type="mediator",
            entity_id=mediator_id,
            action="MEDIATOR_UPDATED",
            source="admin",
            before={
                "name": before["name"],
                "rate_paise_per_deal": before["rate_paise_per_deal"],
                "billing_grace_days": before["billing_grace_days"],
                "status": before["status"],
            },
            after={
                "name": after["name"],
                "rate_paise_per_deal": after["rate_paise_per_deal"],
                "billing_grace_days": after["billing_grace_days"],
                "status": after["status"],
            },
        )
        return 200, {"mediator": dict(after)}

    return run_idempotent(conn, principal, request, f"PATCH /api/admin/mediators/{mediator_id}", body.model_dump(mode="json"), action)


def _default_prior_month(today: date) -> tuple[date, date]:
    first_of_this = today.replace(day=1)
    period_end = first_of_this - timedelta(days=1)
    return period_end.replace(day=1), period_end


@router.post("/billing/generate-invoice", status_code=201)
def admin_generate_invoice(
    body: GenerateInvoiceBody,
    request: Request,
    principal: Principal = Depends(require_admin),
    conn: psycopg.Connection = Depends(get_db),
):
    today = today_ist()
    if (body.period_start is None) != (body.period_end is None):
        raise api_error(422, "INVALID_PERIOD", "Provide both period_start and period_end, or neither for prior month")
    if body.period_start is None and body.period_end is None:
        period_start, period_end = _default_prior_month(today)
    else:
        period_start, period_end = body.period_start, body.period_end  # type: ignore[assignment]

    def action():
        period = generate_invoice(conn, principal.sub, body.mediator_id, period_start, period_end, today=today)
        return 201, {"billing_period": period}

    return run_idempotent(
        conn,
        principal,
        request,
        "POST /api/admin/billing/generate-invoice",
        {**body.model_dump(mode="json"), "period_start": str(period_start), "period_end": str(period_end)},
        action,
    )


@router.get("/billing")
def admin_billing(
    mediator_id: UUID | None = None,
    status: str | None = None,
    principal: Principal = Depends(require_admin),
    conn: psycopg.Connection = Depends(get_db),
):
    rows = conn.execute(
        """
        SELECT bp.*, m.name AS mediator_name, m.billing_grace_days, m.lock_state
        FROM billing_periods bp
        JOIN mediators m ON m.id = bp.mediator_id
        WHERE (%s::uuid IS NULL OR bp.mediator_id = %s)
          AND (%s::text IS NULL OR bp.status = %s)
        ORDER BY bp.period_start DESC, bp.created_at DESC
        """,
        (mediator_id, mediator_id, status, status),
    ).fetchall()
    periods = [dict(r) for r in rows]
    unbilled = conn.execute(
        "SELECT COUNT(*)::int AS cnt, COALESCE(SUM(amount_paise), 0)::int AS amount FROM billing_ledger_entries WHERE billing_period_id IS NULL"
    ).fetchone()
    return {
        "periods": periods,
        "summary": {
            "total_invoiced_paise": sum(int(p["amount_paise"]) for p in periods if p["status"] != "draft"),
            "total_paid_paise": sum(int(p["amount_paise"]) for p in periods if p["status"] == "paid"),
            "outstanding_paise": sum(int(p["amount_paise"]) for p in periods if p["status"] not in ("paid", "draft")),
            "unbilled_completed_deals": unbilled["cnt"],
            "unbilled_amount_paise": unbilled["amount"],
        },
    }


@router.post("/billing/periods/{period_id}/mark-paid")
def admin_mark_paid(
    period_id: UUID,
    request: Request,
    body: MarkPaidBody | None = None,
    principal: Principal = Depends(require_admin),
    conn: psycopg.Connection = Depends(get_db),
):
    invoice_ref = body.invoice_ref if body else None

    def action():
        period = mark_invoice_paid(conn, principal.sub, period_id, invoice_ref)
        return 200, {"billing_period": period}

    return run_idempotent(
        conn,
        principal,
        request,
        f"POST /api/admin/billing/periods/{period_id}/mark-paid",
        {"invoice_ref": invoice_ref},
        action,
    )


@router.post("/mediators/{mediator_id}/lock-state")
def admin_set_lock_state(
    mediator_id: UUID,
    body: LockStateBody,
    request: Request,
    principal: Principal = Depends(require_admin),
    conn: psycopg.Connection = Depends(get_db),
):
    def action():
        result = set_lock_state(conn, principal.sub, mediator_id, body.lock_state, body.reason)
        return 200, result

    return run_idempotent(
        conn,
        principal,
        request,
        f"POST /api/admin/mediators/{mediator_id}/lock-state",
        body.model_dump(mode="json"),
        action,
    )


@router.get("/alerts")
def admin_alerts(
    principal: Principal = Depends(require_admin),
    conn: psycopg.Connection = Depends(get_db),
):
    return {"alerts": anonymized_collision_alerts(conn)}


@router.get("/audit-logs")
def admin_audit_logs(
    mediator_id: UUID | None = None,
    entity_type: str | None = None,
    action: str | None = None,
    limit: int = 100,
    principal: Principal = Depends(require_admin),
    conn: psycopg.Connection = Depends(get_db),
):
    limit = min(max(limit, 1), 500)
    rows = conn.execute(
        """
        SELECT a.*, m.name AS mediator_name
        FROM audit_logs a
        LEFT JOIN mediators m ON m.id = a.mediator_id
        WHERE (%s::uuid IS NULL OR a.mediator_id = %s)
          AND (%s::text IS NULL OR a.entity_type = %s)
          AND (%s::text IS NULL OR a.action = %s)
        ORDER BY a.created_at DESC
        LIMIT %s
        """,
        (mediator_id, mediator_id, entity_type, entity_type, action, action, limit),
    ).fetchall()
    return {"audit_logs": [dict(r) for r in rows]}
