from __future__ import annotations

from datetime import date, timedelta
from typing import Any
from uuid import UUID

import psycopg

from ..errors import api_error
from .followup_service import today_ist
from .tenant_guard import write_audit

LOCK_STATES = ("none", "grace_warning", "soft_locked", "hard_locked")
AUTO_HARD_LOCK_EXTRA_DAYS = 14
INVOICE_NET_DAYS = 7


def _period_to_dict(row: dict[str, Any], today: date, grace_days: int) -> dict[str, Any]:
    due_at: date | None = row.get("due_at")
    unpaid = row["status"] != "paid"
    grace_until = (due_at + timedelta(days=grace_days)) if due_at else None
    days_overdue = (today - due_at).days if (due_at and unpaid and today > due_at) else 0
    in_grace = bool(due_at and unpaid and today > due_at and grace_until and today <= grace_until)
    return {
        "id": row["id"],
        "mediator_id": row["mediator_id"],
        "period_start": row["period_start"],
        "period_end": row["period_end"],
        "rate_paise_per_deal": row["rate_paise_per_deal"],
        "completed_deal_count": row["completed_deal_count"],
        "amount_paise": row["amount_paise"],
        "status": row["status"],
        "due_at": row["due_at"],
        "grace_until": grace_until,
        "days_overdue": days_overdue,
        "in_grace": in_grace,
        "paid_at": row["paid_at"],
        "invoice_ref": row["invoice_ref"],
        "created_at": row["created_at"],
    }


def unbilled_totals(conn: psycopg.Connection, mediator_id: UUID) -> tuple[int, int]:
    row = conn.execute(
        """
        SELECT COUNT(*)::int AS cnt, COALESCE(SUM(amount_paise), 0)::int AS total
        FROM billing_ledger_entries
        WHERE mediator_id = %s AND billing_period_id IS NULL
        """,
        (mediator_id,),
    ).fetchone()
    return int(row["cnt"]), int(row["total"])


def record_billing_entry(conn: psycopg.Connection, mediator_id: UUID, order_id: UUID) -> dict[str, Any]:
    """Insert an immutable unit-billing ledger row (idempotent per mediator+order)."""
    rate_row = conn.execute(
        "SELECT rate_paise_per_deal FROM mediators WHERE id = %s", (mediator_id,)
    ).fetchone()
    if not rate_row:
        raise api_error(404, "NOT_FOUND", "Mediator not found")
    row = conn.execute(
        """
        INSERT INTO billing_ledger_entries (mediator_id, order_id, amount_paise)
        VALUES (%s, %s, %s)
        ON CONFLICT (mediator_id, order_id) DO NOTHING
        RETURNING *
        """,
        (mediator_id, order_id, int(rate_row["rate_paise_per_deal"])),
    ).fetchone()
    if row is None:
        row = conn.execute(
            "SELECT * FROM billing_ledger_entries WHERE mediator_id = %s AND order_id = %s",
            (mediator_id, order_id),
        ).fetchone()
    return dict(row)


def get_billing_summary(conn: psycopg.Connection, mediator_id: UUID, today: date | None = None) -> dict[str, Any]:
    today = today or today_ist()
    mediator = conn.execute(
        """
        SELECT id, name, slug, rate_paise_per_deal, billing_grace_days, lock_state, status
        FROM mediators WHERE id = %s
        """,
        (mediator_id,),
    ).fetchone()
    if not mediator:
        raise api_error(404, "NOT_FOUND", "Mediator not found")

    unbilled_count, unbilled_amount = unbilled_totals(conn, mediator_id)
    entries = conn.execute(
        """
        SELECT ble.id, ble.order_id, ble.amount_paise, ble.locked_at,
               o.marketplace_order_id, o.normalized_order_id, o.paid_at, o.status AS order_status
        FROM billing_ledger_entries ble
        JOIN orders o ON o.id = ble.order_id
        WHERE ble.mediator_id = %s AND ble.billing_period_id IS NULL
        ORDER BY ble.locked_at DESC
        LIMIT 200
        """,
        (mediator_id,),
    ).fetchall()
    periods = conn.execute(
        "SELECT * FROM billing_periods WHERE mediator_id = %s ORDER BY period_start DESC, created_at DESC",
        (mediator_id,),
    ).fetchall()
    invoices = [_period_to_dict(dict(p), today, int(mediator["billing_grace_days"])) for p in periods]
    open_invoices = [inv for inv in invoices if inv["status"] != "paid"]

    return {
        "mediator_id": mediator["id"],
        "mediator_name": mediator["name"],
        "unbilled_completed_deals": unbilled_count,
        "estimated_unbilled_paise": unbilled_amount,
        "rate_paise_per_deal": int(mediator["rate_paise_per_deal"]),
        "lock_state": mediator["lock_state"],
        "grace_days": int(mediator["billing_grace_days"]),
        "open_invoices": open_invoices,
        "invoices": invoices,
        "unbilled_entries": [dict(e) for e in entries],
        "today": today,
    }


def generate_invoice(
    conn: psycopg.Connection,
    admin_id: UUID,
    mediator_id: UUID,
    period_start: date,
    period_end: date,
    today: date | None = None,
) -> dict[str, Any]:
    today = today or today_ist()
    if period_end < period_start:
        raise api_error(422, "INVALID_PERIOD", "period_end must be on or after period_start")

    mediator = conn.execute("SELECT * FROM mediators WHERE id = %s FOR UPDATE", (mediator_id,)).fetchone()
    if not mediator:
        raise api_error(404, "NOT_FOUND", "Mediator not found")

    existing = conn.execute(
        "SELECT * FROM billing_periods WHERE mediator_id = %s AND period_start = %s AND period_end = %s",
        (mediator_id, period_start, period_end),
    ).fetchone()
    if existing:
        raise api_error(409, "PERIOD_ALREADY_INVOICED", "An invoice already exists for this mediator and period")

    entries = conn.execute(
        """
        SELECT * FROM billing_ledger_entries
        WHERE mediator_id = %s
          AND billing_period_id IS NULL
          AND (locked_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN %s AND %s
        ORDER BY locked_at
        FOR UPDATE
        """,
        (mediator_id, period_start, period_end),
    ).fetchall()
    if not entries:
        raise api_error(409, "NO_UNBILLED_DEALS", "No unbilled completed deals fall inside this billing period")

    count = len(entries)
    amount = sum(int(e["amount_paise"]) for e in entries)
    due_at = period_end + timedelta(days=INVOICE_NET_DAYS)
    period = conn.execute(
        """
        INSERT INTO billing_periods
            (mediator_id, period_start, period_end, rate_paise_per_deal, completed_deal_count, amount_paise, status, due_at)
        VALUES (%s, %s, %s, %s, %s, %s, 'invoiced', %s)
        RETURNING *
        """,
        (mediator_id, period_start, period_end, int(mediator["rate_paise_per_deal"]), count, amount, due_at),
    ).fetchone()

    entry_ids = [e["id"] for e in entries]
    conn.execute(
        "UPDATE billing_ledger_entries SET billing_period_id = %s WHERE id = ANY(%s) AND billing_period_id IS NULL",
        (period["id"], entry_ids),
    )

    write_audit(
        conn,
        mediator_id=mediator_id,
        actor_type="platform_admin",
        actor_id=admin_id,
        entity_type="billing_period",
        entity_id=period["id"],
        action="INVOICE_GENERATED",
        source="billing_job",
        before={"unbilled_count": count, "unbilled_amount_paise": amount},
        after={
            "period_start": str(period_start),
            "period_end": str(period_end),
            "completed_deal_count": count,
            "amount_paise": amount,
            "rate_paise_per_deal": int(mediator["rate_paise_per_deal"]),
            "due_at": str(due_at),
            "status": "invoiced",
        },
    )
    result = _period_to_dict(dict(period), today, int(mediator["billing_grace_days"]))
    result["ledger_entry_ids"] = [str(i) for i in entry_ids]
    return result


def mark_invoice_paid(
    conn: psycopg.Connection,
    admin_id: UUID,
    period_id: UUID,
    invoice_ref: str | None,
    today: date | None = None,
) -> dict[str, Any]:
    today = today or today_ist()
    period = conn.execute("SELECT * FROM billing_periods WHERE id = %s FOR UPDATE", (period_id,)).fetchone()
    if not period:
        raise api_error(404, "NOT_FOUND", "Billing period not found")
    if period["status"] == "paid":
        raise api_error(409, "ALREADY_PAID", "Invoice is already marked paid")
    mediator = conn.execute("SELECT billing_grace_days FROM mediators WHERE id = %s", (period["mediator_id"],)).fetchone()
    ref = (invoice_ref or period["invoice_ref"] or "").strip() or None
    updated = conn.execute(
        """
        UPDATE billing_periods
        SET status = 'paid', paid_at = %s, invoice_ref = %s
        WHERE id = %s
        RETURNING *
        """,
        (today, ref, period_id),
    ).fetchone()
    write_audit(
        conn,
        mediator_id=period["mediator_id"],
        actor_type="platform_admin",
        actor_id=admin_id,
        entity_type="billing_period",
        entity_id=period_id,
        action="INVOICE_MARKED_PAID",
        source="admin",
        before={"status": period["status"], "invoice_ref": period["invoice_ref"]},
        after={"status": "paid", "paid_at": str(today), "invoice_ref": ref},
    )
    return _period_to_dict(dict(updated), today, int(mediator["billing_grace_days"]))


def set_lock_state(
    conn: psycopg.Connection,
    admin_id: UUID | None,
    mediator_id: UUID,
    lock_state: str,
    reason: str | None = None,
    today: date | None = None,
    actor_type: str = "platform_admin",
    source: str = "admin",
) -> dict[str, Any]:
    today = today or today_ist()
    if lock_state not in LOCK_STATES:
        raise api_error(422, "INVALID_LOCK_STATE", f"lock_state must be one of {LOCK_STATES}")
    mediator = conn.execute("SELECT * FROM mediators WHERE id = %s FOR UPDATE", (mediator_id,)).fetchone()
    if not mediator:
        raise api_error(404, "NOT_FOUND", "Mediator not found")
    before_state = mediator["lock_state"]
    conn.execute("UPDATE mediators SET lock_state = %s WHERE id = %s", (lock_state, mediator_id))

    if lock_state in ("grace_warning", "soft_locked", "hard_locked"):
        conn.execute(
            """
            UPDATE billing_periods
            SET status = %s
            WHERE mediator_id = %s AND status IN ('invoiced', 'grace_warning', 'soft_locked', 'hard_locked')
            """,
            (lock_state, mediator_id),
        )
    elif lock_state == "none":
        conn.execute(
            """
            UPDATE billing_periods
            SET status = 'invoiced'
            WHERE mediator_id = %s AND status IN ('grace_warning', 'soft_locked', 'hard_locked')
            """,
            (mediator_id,),
        )

    write_audit(
        conn,
        mediator_id=mediator_id,
        actor_type=actor_type,
        actor_id=admin_id,
        entity_type="mediator",
        entity_id=mediator_id,
        action="LOCK_STATE_CHANGED",
        source=source,
        before={"lock_state": before_state},
        after={"lock_state": lock_state, "reason": reason},
    )
    return {
        "mediator_id": mediator_id,
        "before": before_state,
        "lock_state": lock_state,
        "reason": reason,
    }


def auto_advance_lock_state(conn: psycopg.Connection, today: date | None = None) -> list[dict[str, Any]]:
    """Worker pass: invoiced -> grace_warning -> soft_locked -> hard_locked based on due_at."""
    today = today or today_ist()
    changed: list[dict[str, Any]] = []
    rows = conn.execute(
        """
        SELECT m.id, m.lock_state, m.billing_grace_days, MIN(bp.due_at) AS earliest_due
        FROM mediators m
        JOIN billing_periods bp ON bp.mediator_id = m.id
        WHERE m.lock_state IN ('none', 'grace_warning', 'soft_locked')
          AND bp.status IN ('invoiced', 'grace_warning', 'soft_locked')
          AND bp.due_at IS NOT NULL
        GROUP BY m.id, m.lock_state, m.billing_grace_days
        """
    ).fetchall()
    severity = {"none": 0, "grace_warning": 1, "soft_locked": 2, "hard_locked": 3}
    for row in rows:
        due = row["earliest_due"]
        grace_end = due + timedelta(days=int(row["billing_grace_days"]))
        if today > grace_end + timedelta(days=AUTO_HARD_LOCK_EXTRA_DAYS):
            target = "hard_locked"
        elif today > grace_end:
            target = "soft_locked"
        elif today > due:
            target = "grace_warning"
        else:
            continue
        if severity[target] <= severity[row["lock_state"]]:
            continue
        set_lock_state(
            conn,
            admin_id=None,
            mediator_id=row["id"],
            lock_state=target,
            reason="AUTO_DUE_DATE_POLICY",
            today=today,
            actor_type="system",
            source="billing_job",
        )
        changed.append({"mediator_id": row["id"], "before": row["lock_state"], "after": target})
    return changed
