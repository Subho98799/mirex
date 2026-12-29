from __future__ import annotations

import re
from datetime import date, datetime
from typing import Any
from urllib.parse import quote
from uuid import UUID
from zoneinfo import ZoneInfo

import psycopg

IST = ZoneInfo("Asia/Kolkata")


def today_ist() -> date:
    return datetime.now(IST).date()


def _wa_digits(raw: str | None) -> str | None:
    digits = re.sub(r"\D", "", raw or "")
    if len(digits) == 10 and digits[0] in "6789":
        return "91" + digits
    if len(digits) == 11 and digits.startswith("0") and digits[1] in "6789":
        return "91" + digits[1:]
    if len(digits) == 12 and digits.startswith("91"):
        return digits
    if 11 <= len(digits) <= 15:
        return digits
    return None


def format_inr(paise: int) -> str:
    rupees = paise / 100
    if paise % 100 == 0:
        return f"{int(rupees):,}"
    return f"{rupees:,.2f}"


def build_followup_message(row: dict[str, Any], mediator_name: str) -> str:
    order_ref = row.get("marketplace_order_id") or str(row.get("order_id", ""))[:8]
    name = row.get("buyer_display_name") or "there"
    due = row.get("return_due_at")
    due_text = due.isoformat() if hasattr(due, "isoformat") else str(due)
    refund = format_inr(int(row.get("expected_refund_paise") or 0))
    return (
        f"Hi {name}, this is {mediator_name}. Regarding order {order_ref}: your return window ended on {due_text}. "
        f"Please share your UPI ID and the Day-35 no-return proof screenshot so we can process your refund of Rs.{refund}. "
        "Do not share OTPs or bank passwords."
    )


def build_wa_url(whatsapp_number: str | None, message: str) -> str | None:
    digits = _wa_digits(whatsapp_number)
    if not digits:
        return None
    return f"https://wa.me/{digits}?text={quote(message, safe='')}"


def list_followups(
    conn: psycopg.Connection,
    mediator_id: UUID,
    *,
    mediator_name: str,
    bucket: str = "all",
    as_of: date | None = None,
) -> list[dict[str, Any]]:
    today = as_of or today_ist()
    rows = conn.execute(
        """
        SELECT
            o.id AS order_id,
            o.mediator_id,
            o.campaign_id,
            o.seller_id,
            o.marketplace_order_id,
            o.normalized_order_id,
            o.reviewer_name,
            o.expected_refund_paise,
            o.return_due_at,
            o.upi_id,
            o.whatsapp_number,
            o.status,
            o.version,
            COALESCE(b.display_name, b.email) AS buyer_display_name,
            COALESCE(b.phone_e164, b.whatsapp_number, b.email) AS buyer_phone,
            c.title AS campaign_title,
            c.platform AS platform,
            s.name AS seller_name,
            NOT EXISTS (
                SELECT 1 FROM order_proofs p
                WHERE p.order_id = o.id
                  AND p.mediator_id = o.mediator_id
                  AND p.stage = 'final_no_return'
                  AND p.verified_status IN ('pending', 'approved')
            ) AS missing_final_proof
        FROM orders o
        JOIN buyers b ON b.id = o.buyer_id
        JOIN campaigns c ON c.id = o.campaign_id
        JOIN sellers s ON s.id = o.seller_id
        WHERE o.mediator_id = %s
          AND o.return_due_at IS NOT NULL
          AND o.return_due_at <= %s
          AND o.status <> 'PAID'
          AND (
              o.upi_id IS NULL OR btrim(o.upi_id) = ''
              OR NOT EXISTS (
                  SELECT 1 FROM order_proofs p
                  WHERE p.order_id = o.id
                    AND p.mediator_id = o.mediator_id
                    AND p.stage = 'final_no_return'
                    AND p.verified_status IN ('pending', 'approved')
              )
          )
        ORDER BY o.return_due_at ASC, o.created_at ASC
        """,
        (mediator_id, today),
    ).fetchall()

    results: list[dict[str, Any]] = []
    for row in rows:
        missing_upi = not (row["upi_id"] or "").strip()
        missing_proof = bool(row["missing_final_proof"])
        days_overdue = (today - row["return_due_at"]).days
        if bucket == "due_today" and days_overdue != 0:
            continue
        if bucket == "overdue" and days_overdue <= 0:
            continue
        if bucket == "missing_proof" and not missing_proof:
            continue
        if bucket == "missing_upi" and not missing_upi:
            continue
        message = build_followup_message(row, mediator_name)
        item = {
            "order_id": row["order_id"],
            "marketplace_order_id": row["marketplace_order_id"],
            "normalized_order_id": row["normalized_order_id"],
            "buyer_display_name": row["buyer_display_name"],
            "buyer_phone": row["buyer_phone"],
            "whatsapp_number": row["whatsapp_number"],
            "reviewer_name": row["reviewer_name"],
            "campaign_title": row["campaign_title"],
            "platform": row["platform"],
            "seller_name": row["seller_name"],
            "expected_refund_paise": row["expected_refund_paise"],
            "return_due_at": row["return_due_at"],
            "days_overdue": days_overdue,
            "status": row["status"],
            "version": row["version"],
            "upi_id": row["upi_id"],
            "missing_final_proof": missing_proof,
            "missing_upi": missing_upi,
            "message_template": message,
            "wa_url": build_wa_url(row["whatsapp_number"], message),
        }
        results.append(item)
    return results
