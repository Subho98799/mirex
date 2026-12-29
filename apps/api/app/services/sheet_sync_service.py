from __future__ import annotations

import csv
import io
import re
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from typing import Any
from uuid import UUID

import psycopg

from ..csv_sanitizer import is_formula_injection
from ..errors import api_error
from ..security import Principal
from .billing_service import record_billing_entry
from .dedup_service import normalize_order_id
from .followup_service import today_ist
from .tenant_guard import write_audit

MAX_IMPORT_ROWS = 2000

HEADER_ALIASES: dict[str, set[str]] = {
    "order_id": {"order_id", "order id", "orderid", "marketplace_order_id", "marketplace order id"},
    "paid_date": {"paid_date", "paid date", "date", "payment_date", "paid_on", "paid on"},
    "amount": {"amount", "amount_inr", "amount (inr)", "paid_amount", "refund_amount", "payout_amount"},
    "amount_paise": {"amount_paise", "paid_amount_paise", "refund_paise"},
    "upi_ref": {"upi_ref", "upi ref", "utr", "payout_ref", "payout ref", "reference", "ref", "transaction_ref"},
}


def _norm_header(cell: str) -> str:
    return re.sub(r"\s+", " ", (cell or "").replace("\ufeff", "").strip().lower())


def _detect_delimiter(text: str) -> str:
    first = ""
    for line in text.splitlines():
        if line.strip():
            first = line
            break
    counts = {d: first.count(d) for d in ("\t", ",", ";", "|")}
    best = max(counts, key=lambda d: counts[d])
    return best if counts[best] > 0 else ","


def parse_paid_date(raw: str | None) -> date:
    text = (raw or "").strip()
    if not text:
        raise ValueError("paid_date is required")
    if text.startswith("'"):
        text = text[1:].strip()
    # Accept ISO date/datetime and common Indian sheet formats.
    iso_candidate = text.replace("Z", "+00:00")
    try:
        if "T" in iso_candidate or " " in iso_candidate and ":" in iso_candidate:
            return datetime.fromisoformat(iso_candidate).date()
        return date.fromisoformat(text)
    except ValueError:
        pass
    for fmt in ("%d/%m/%Y", "%d-%m-%Y", "%d.%m.%Y", "%Y/%m/%d"):
        try:
            return datetime.strptime(text, fmt).date()
        except ValueError:
            continue
    raise ValueError(f"Unparseable date: {text!r}")


def parse_amount_paise(raw_amount: str | None, raw_amount_paise: str | None) -> int:
    paise_text = (raw_amount_paise or "").strip()
    if paise_text:
        if paise_text.startswith("'"):
            paise_text = paise_text[1:].strip()
        if not re.fullmatch(r"\d+", paise_text):
            raise ValueError("amount_paise must be a non-negative integer")
        return int(paise_text)

    amount_text = (raw_amount or "").strip()
    if not amount_text:
        raise ValueError("amount is required")
    if amount_text.startswith("'"):
        amount_text = amount_text[1:].strip()
    cleaned = re.sub(r"(?i)(inr|rs\.?|₹)", "", amount_text)
    cleaned = cleaned.replace(",", "").strip()
    if cleaned.startswith("-") or cleaned.startswith("+"):
        raise ValueError("amount must be non-negative")
    try:
        value = Decimal(cleaned)
    except InvalidOperation:
        raise ValueError(f"Invalid amount: {amount_text!r}")
    if value < 0:
        raise ValueError("amount must be non-negative")
    paise = int((value * 100).quantize(Decimal("1")))
    return paise


def parse_payout_text(text: str) -> list[dict[str, Any]]:
    """Parse CSV/TSV/pasted sheet rows into raw records with header mapping."""
    if text is None or not text.strip():
        raise api_error(422, "EMPTY_IMPORT", "No CSV rows were provided")
    text = text.lstrip("\ufeff")
    delimiter = _detect_delimiter(text)
    reader = csv.reader(io.StringIO(text), delimiter=delimiter)
    raw_rows = [r for r in reader if any((c or "").strip() for c in r)]
    if not raw_rows:
        raise api_error(422, "EMPTY_IMPORT", "No CSV rows were provided")
    header = [_norm_header(c) for c in raw_rows[0]]
    col_map: dict[str, int] = {}
    for field, aliases in HEADER_ALIASES.items():
        for idx, h in enumerate(header):
            if h in aliases and field not in col_map:
                col_map[field] = idx
    if "order_id" not in col_map:
        raise api_error(
            422,
            "INVALID_CSV_HEADER",
            "CSV header must include an order_id column (aliases: order id, marketplace_order_id)",
        )
    data_rows = raw_rows[1:]
    if len(data_rows) > MAX_IMPORT_ROWS:
        raise api_error(413, "IMPORT_TOO_LARGE", f"Import is limited to {MAX_IMPORT_ROWS} rows")
    if not data_rows:
        raise api_error(422, "EMPTY_IMPORT", "CSV contains a header but no data rows")

    def cell(row: list[str], field: str) -> str | None:
        idx = col_map.get(field)
        if idx is None or idx >= len(row):
            return None
        return row[idx]

    parsed: list[dict[str, Any]] = []
    for i, row in enumerate(data_rows, start=1):
        formula_columns = []
        for idx, value in enumerate(row):
            if is_formula_injection(value):
                col_name = header[idx] if idx < len(header) else f"col{idx + 1}"
                formula_columns.append(col_name)
        parsed.append(
            {
                "row_index": i,
                "raw_order_id": cell(row, "order_id"),
                "raw_paid_date": cell(row, "paid_date"),
                "raw_amount": cell(row, "amount"),
                "raw_amount_paise": cell(row, "amount_paise"),
                "raw_upi_ref": cell(row, "upi_ref"),
                "formula_columns": formula_columns,
            }
        )
    return parsed


def _evaluate_row(
    conn: psycopg.Connection,
    mediator_id: UUID,
    row: dict[str, Any],
    seen: dict[str, int],
    today: date,
) -> tuple[dict[str, Any], dict[str, Any] | None]:
    raw_order_id = (row.get("raw_order_id") or "").strip() or None
    norm: str | None = None
    norm_error: str | None = None
    if raw_order_id:
        try:
            norm = normalize_order_id(raw_order_id)
        except ValueError as exc:
            norm_error = str(exc)

    parsed_date: date | None = None
    date_error: str | None = None
    try:
        parsed_date = parse_paid_date(row.get("raw_paid_date"))
        if parsed_date > today:
            date_error = f"paid_date {parsed_date.isoformat()} is in the future"
            parsed_date = None
    except ValueError as exc:
        date_error = str(exc)

    parsed_amount: int | None = None
    amount_error: str | None = None
    try:
        parsed_amount = parse_amount_paise(row.get("raw_amount"), row.get("raw_amount_paise"))
    except ValueError as exc:
        amount_error = str(exc)

    upi_ref = (row.get("raw_upi_ref") or "").strip() or None
    if upi_ref and len(upi_ref) > 200:
        upi_ref = upi_ref[:200]

    status = "matched"
    reason: str | None = None
    order: dict[str, Any] | None = None

    if row["formula_columns"]:
        status = "formula_injection"
        reason = "Formula-injection prefix in column(s): " + ", ".join(row["formula_columns"])
    elif not raw_order_id or norm_error:
        status = "unknown_order"
        reason = norm_error or "Missing order_id"
    elif norm in seen:
        status = "duplicate_in_file"
        reason = f"Duplicate order_id inside file (first seen at row {seen[norm]})"
    elif date_error:
        status = "invalid_date"
        reason = date_error
    elif amount_error:
        status = "amount_mismatch"
        reason = amount_error
    else:
        order = conn.execute(
            "SELECT * FROM orders WHERE mediator_id = %s AND normalized_order_id = %s",
            (mediator_id, norm),
        ).fetchone()
        if not order:
            status = "unknown_order"
            reason = "Order ID not found in this mediator workspace"
        elif order["status"] == "PAID":
            status = "already_paid"
            reason = f"Order already PAID on {order['paid_at']}"
        else:
            expected = int(order["expected_refund_paise"]) if int(order["expected_refund_paise"]) > 0 else int(order["paid_amount_paise"])
            if parsed_amount != expected:
                status = "amount_mismatch"
                reason = f"Amount {parsed_amount} paise does not match expected {expected} paise"

    if norm and status not in ("formula_injection",) and norm not in seen:
        seen[norm] = row["row_index"]

    db_row = {
        "row_index": row["row_index"],
        "raw_order_id": raw_order_id,
        "normalized_order_id": norm,
        "parsed_paid_date": parsed_date,
        "parsed_amount_paise": parsed_amount,
        "parsed_upi_ref": upi_ref,
        "match_status": status,
        "conflict_reason": reason,
    }
    order_info = None
    if order:
        order_info = {
            "order_id": order["id"],
            "order_status": order["status"],
            "marketplace_order_id": order["marketplace_order_id"],
            "expected_amount_paise": int(order["expected_refund_paise"]) if int(order["expected_refund_paise"]) > 0 else int(order["paid_amount_paise"]),
        }
    return db_row, order_info


def dry_run_import(
    conn: psycopg.Connection,
    principal: Principal,
    *,
    filename: str,
    source_type: str,
    text: str,
    seller_id: UUID | None = None,
) -> dict[str, Any]:
    if source_type not in ("csv", "gsheet_export"):
        raise api_error(422, "INVALID_SOURCE_TYPE", "source_type must be csv or gsheet_export")
    assert principal.mediator_id is not None
    mediator_id = principal.mediator_id
    if seller_id is not None:
        seller = conn.execute(
            "SELECT id FROM sellers WHERE id = %s AND mediator_id = %s", (seller_id, mediator_id)
        ).fetchone()
        if not seller:
            raise api_error(404, "NOT_FOUND", "Seller not found")

    parsed_rows = parse_payout_text(text)
    today = today_ist()
    seen: dict[str, int] = {}
    evaluated: list[tuple[dict[str, Any], dict[str, Any] | None]] = []
    with conn.transaction():
        for raw in parsed_rows:
            evaluated.append(_evaluate_row(conn, mediator_id, raw, seen, today))
        matched = sum(1 for r, _ in evaluated if r["match_status"] == "matched")
        total = len(evaluated)
        conflicts = total - matched
        imp = conn.execute(
            """
            INSERT INTO sheet_imports
                (mediator_id, seller_id, filename, source_type, status, total_rows, matched_rows, conflict_rows, created_by_user_id)
            VALUES (%s, %s, %s, %s, 'dry_run', %s, %s, %s, %s)
            RETURNING *
            """,
            (mediator_id, seller_id, filename[:200] or "pasted-rows.csv", source_type, total, matched, conflicts, principal.sub),
        ).fetchone()

        out_rows: list[dict[str, Any]] = []
        summary: dict[str, int] = {}
        for db_row, order_info in evaluated:
            inserted = conn.execute(
                """
                INSERT INTO sheet_import_rows
                    (import_id, mediator_id, row_index, raw_order_id, normalized_order_id, parsed_paid_date,
                     parsed_amount_paise, parsed_upi_ref, match_status, conflict_reason)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                RETURNING id
                """,
                (
                    imp["id"],
                    mediator_id,
                    db_row["row_index"],
                    db_row["raw_order_id"],
                    db_row["normalized_order_id"],
                    db_row["parsed_paid_date"],
                    db_row["parsed_amount_paise"],
                    db_row["parsed_upi_ref"],
                    db_row["match_status"],
                    db_row["conflict_reason"],
                ),
            ).fetchone()
            summary[db_row["match_status"]] = summary.get(db_row["match_status"], 0) + 1
            item = {"id": inserted["id"], **db_row, "force_override": False}
            if order_info:
                item.update(order_info)
            out_rows.append(item)

        write_audit(
            conn,
            mediator_id=mediator_id,
            actor_type="mediator_user",
            actor_id=principal.sub,
            entity_type="sheet_import",
            entity_id=imp["id"],
            action="SHEET_IMPORT_DRY_RUN",
            source="SHEET_SYNC",
            after={
                "filename": imp["filename"],
                "total_rows": total,
                "matched_rows": matched,
                "conflict_rows": conflicts,
                "summary": summary,
            },
        )

    return {
        "import_id": imp["id"],
        "filename": imp["filename"],
        "source_type": imp["source_type"],
        "seller_id": imp["seller_id"],
        "status": "dry_run",
        "total_rows": total,
        "matched_rows": matched,
        "conflict_rows": conflicts,
        "applied_rows": 0,
        "conflict_summary": summary,
        "rows": out_rows,
        "created_at": imp["created_at"],
    }


def _order_snapshot(order: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": str(order["id"]),
        "status": order["status"],
        "paid_at": str(order["paid_at"]) if order["paid_at"] else None,
        "payout_method": order["payout_method"],
        "payout_ref": order["payout_ref"],
        "version": order["version"],
    }


def apply_import(
    conn: psycopg.Connection,
    principal: Principal,
    import_id: UUID,
    force_override_row_ids: list[UUID] | None = None,
) -> dict[str, Any]:
    assert principal.mediator_id is not None
    mediator_id = principal.mediator_id
    force_ids = set(force_override_row_ids or [])
    today = today_ist()

    with conn.transaction():
        imp = conn.execute(
            "SELECT * FROM sheet_imports WHERE id = %s AND mediator_id = %s FOR UPDATE",
            (import_id, mediator_id),
        ).fetchone()
        if not imp:
            raise api_error(404, "NOT_FOUND", "Import not found")
        if imp["status"] == "applied":
            raise api_error(
                409,
                "IMPORT_ALREADY_APPLIED",
                "This import has already been applied",
                applied_rows=imp["applied_rows"],
            )
        if imp["status"] != "dry_run":
            raise api_error(409, "IMPORT_NOT_APPLICABLE", f"Import status is {imp['status']}")

        rows = conn.execute(
            "SELECT * FROM sheet_import_rows WHERE import_id = %s AND mediator_id = %s ORDER BY row_index FOR UPDATE",
            (import_id, mediator_id),
        ).fetchall()

        results: list[dict[str, Any]] = []
        applied_count = 0
        for row in rows:
            force = row["id"] in force_ids
            if row["match_status"] == "matched":
                pass
            elif force and row["match_status"] == "amount_mismatch":
                pass
            else:
                results.append(
                    {
                        "row_id": row["id"],
                        "row_index": row["row_index"],
                        "normalized_order_id": row["normalized_order_id"],
                        "match_status": row["match_status"],
                        "outcome": "skipped",
                        "reason": row["conflict_reason"] or f"Row status {row['match_status']} is not applicable",
                    }
                )
                continue

            if row["parsed_paid_date"] is None:
                results.append(
                    {
                        "row_id": row["id"],
                        "row_index": row["row_index"],
                        "normalized_order_id": row["normalized_order_id"],
                        "match_status": row["match_status"],
                        "outcome": "skipped",
                        "reason": "paid_date is required to transition to PAID",
                    }
                )
                continue

            order = conn.execute(
                "SELECT * FROM orders WHERE mediator_id = %s AND normalized_order_id = %s FOR UPDATE",
                (mediator_id, row["normalized_order_id"]),
            ).fetchone()
            if not order:
                results.append(
                    {
                        "row_id": row["id"],
                        "row_index": row["row_index"],
                        "normalized_order_id": row["normalized_order_id"],
                        "match_status": row["match_status"],
                        "outcome": "skipped",
                        "reason": "Order no longer exists",
                    }
                )
                continue
            if order["status"] == "PAID":
                results.append(
                    {
                        "row_id": row["id"],
                        "row_index": row["row_index"],
                        "normalized_order_id": row["normalized_order_id"],
                        "match_status": row["match_status"],
                        "outcome": "skipped",
                        "reason": "Order was already paid before apply",
                    }
                )
                continue

            before = _order_snapshot(dict(order))
            payout_ref = row["parsed_upi_ref"] or f"SHEET-{str(import_id)[:8]}-{row['row_index']}"
            updated = conn.execute(
                """
                UPDATE orders
                SET status = 'PAID',
                    paid_at = %s,
                    payout_method = 'SHEET_SYNC',
                    payout_ref = %s,
                    version = version + 1,
                    updated_at = now()
                WHERE id = %s AND mediator_id = %s
                RETURNING *
                """,
                (row["parsed_paid_date"], payout_ref, order["id"], mediator_id),
            ).fetchone()
            ledger = record_billing_entry(conn, mediator_id, order["id"])
            conn.execute(
                "UPDATE sheet_import_rows SET applied_order_id = %s, force_override = %s WHERE id = %s",
                (order["id"], force, row["id"]),
            )
            write_audit(
                conn,
                mediator_id=mediator_id,
                actor_type="mediator_user",
                actor_id=principal.sub,
                entity_type="order",
                entity_id=order["id"],
                action="ORDER_PAID_VIA_SHEET",
                source="SHEET_SYNC",
                before=before,
                after={
                    **_order_snapshot(dict(updated)),
                    "import_id": str(import_id),
                    "row_index": row["row_index"],
                    "force_override": force,
                    "billing_entry_id": str(ledger["id"]),
                },
            )
            applied_count += 1
            results.append(
                {
                    "row_id": row["id"],
                    "row_index": row["row_index"],
                    "normalized_order_id": row["normalized_order_id"],
                    "match_status": row["match_status"],
                    "outcome": "applied",
                    "order_id": order["id"],
                    "paid_at": row["parsed_paid_date"],
                    "payout_ref": payout_ref,
                    "force_override": force,
                    "billing_entry_id": ledger["id"],
                }
            )

        updated_imp = conn.execute(
            """
            UPDATE sheet_imports
            SET status = 'applied', applied_rows = %s, applied_at = now()
            WHERE id = %s
            RETURNING *
            """,
            (applied_count, import_id),
        ).fetchone()

        write_audit(
            conn,
            mediator_id=mediator_id,
            actor_type="mediator_user",
            actor_id=principal.sub,
            entity_type="sheet_import",
            entity_id=import_id,
            action="SHEET_IMPORT_APPLIED",
            source="SHEET_SYNC",
            before={"status": "dry_run", "matched_rows": imp["matched_rows"], "conflict_rows": imp["conflict_rows"]},
            after={
                "status": "applied",
                "applied_rows": applied_count,
                "skipped_rows": len(results) - applied_count,
                "force_override_row_ids": [str(i) for i in force_ids],
            },
        )

    return {
        "import_id": import_id,
        "status": "applied",
        "filename": updated_imp["filename"],
        "total_rows": updated_imp["total_rows"],
        "matched_rows": updated_imp["matched_rows"],
        "conflict_rows": updated_imp["conflict_rows"],
        "applied_rows": applied_count,
        "skipped_rows": len(results) - applied_count,
        "applied_at": updated_imp["applied_at"],
        "results": results,
        "today": today,
    }


def get_import(conn: psycopg.Connection, mediator_id: UUID, import_id: UUID) -> dict[str, Any]:
    imp = conn.execute(
        "SELECT * FROM sheet_imports WHERE id = %s AND mediator_id = %s", (import_id, mediator_id)
    ).fetchone()
    if not imp:
        raise api_error(404, "NOT_FOUND", "Import not found")
    rows = conn.execute(
        """
        SELECT r.*, o.status AS order_status, o.marketplace_order_id, o.expected_refund_paise
        FROM sheet_import_rows r
        LEFT JOIN orders o ON o.id = r.applied_order_id
        WHERE r.import_id = %s AND r.mediator_id = %s
        ORDER BY r.row_index
        """,
        (import_id, mediator_id),
    ).fetchall()
    data = dict(imp)
    data["import_id"] = data["id"]
    data["rows"] = [dict(r) for r in rows]
    return data


def list_imports(conn: psycopg.Connection, mediator_id: UUID, limit: int = 50) -> list[dict[str, Any]]:
    rows = conn.execute(
        "SELECT * FROM sheet_imports WHERE mediator_id = %s ORDER BY created_at DESC LIMIT %s",
        (mediator_id, min(max(limit, 1), 200)),
    ).fetchall()
    out: list[dict[str, Any]] = []
    for r in rows:
        d = dict(r)
        d["import_id"] = d["id"]
        out.append(d)
    return out
