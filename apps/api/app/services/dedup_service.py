from __future__ import annotations

import re
from typing import Any
from uuid import UUID

import psycopg

MAX_ORDER_ID_LEN = 128


def normalize_order_id(raw: str) -> str:
    """Canonical match key for marketplace order ids.

    Trims, drops a leading spreadsheet-neutralization apostrophe, removes all
    whitespace, and uppercases. Hyphens/underscores are preserved.
    """
    text = (raw or "").strip()
    if text.startswith("'"):
        text = text[1:].strip()
    text = re.sub(r"\s+", "", text).upper()
    if not text:
        raise ValueError("Order ID is empty")
    if len(text) > MAX_ORDER_ID_LEN:
        raise ValueError("Order ID is too long")
    if not re.fullmatch(r"[A-Z0-9._/#:+-]+", text):
        raise ValueError("Order ID contains unsupported characters")
    return text


def _bucket(count: int) -> str:
    if count <= 0:
        return "0"
    if count == 1:
        return "1"
    return "2+"


def _flags(in_tenant_count: int, cross_mediator: bool) -> dict[str, Any]:
    # IMPORTANT: exactly these three keys. Never add competitor names, ids, or PII.
    return {
        "duplicate_in_tenant": in_tenant_count > 0,
        "cross_mediator_collision_detected": bool(cross_mediator),
        "match_count_bucket": _bucket(in_tenant_count),
    }


def order_dedup_flags(
    conn: psycopg.Connection,
    mediator_id: UUID,
    normalized_order_id: str | None,
    exclude_order_id: UUID | None = None,
) -> dict[str, Any]:
    if not normalized_order_id:
        return _flags(0, False)
    row = conn.execute(
        """
        SELECT
            COUNT(*) FILTER (WHERE mediator_id = %s AND (%s::uuid IS NULL OR id <> %s::uuid)) AS in_tenant,
            COALESCE(BOOL_OR(mediator_id <> %s), FALSE) AS cross_tenant
        FROM orders
        WHERE normalized_order_id = %s
        """,
        (mediator_id, exclude_order_id, exclude_order_id, mediator_id, normalized_order_id),
    ).fetchone()
    return _flags(int(row["in_tenant"] or 0), bool(row["cross_tenant"]))


def proof_dedup_flags(
    conn: psycopg.Connection,
    mediator_id: UUID,
    sha256_hex: str,
    exclude_proof_id: UUID | None = None,
) -> dict[str, Any]:
    if not sha256_hex:
        return _flags(0, False)
    row = conn.execute(
        """
        SELECT
            COUNT(*) FILTER (WHERE mediator_id = %s AND (%s::uuid IS NULL OR id <> %s::uuid)) AS in_tenant,
            COALESCE(BOOL_OR(mediator_id <> %s), FALSE) AS cross_tenant
        FROM order_proofs
        WHERE sha256_hex = %s
        """,
        (mediator_id, exclude_proof_id, exclude_proof_id, mediator_id, sha256_hex),
    ).fetchone()
    return _flags(int(row["in_tenant"] or 0), bool(row["cross_tenant"]))


def _merge_flags(flags_list: list[dict[str, Any]]) -> dict[str, Any]:
    dup = any(f["duplicate_in_tenant"] for f in flags_list)
    cross = any(f["cross_mediator_collision_detected"] for f in flags_list)
    max_bucket = max((f["match_count_bucket"] for f in flags_list), key=lambda b: {"0": 0, "1": 1, "2+": 2}[b], default="0")
    return {
        "duplicate_in_tenant": dup,
        "cross_mediator_collision_detected": cross,
        "match_count_bucket": max_bucket,
    }


def order_bundle_dedup_flags(
    conn: psycopg.Connection,
    mediator_id: UUID,
    order_id: UUID,
    normalized_order_id: str | None,
    sha256_hashes: list[str],
) -> dict[str, Any]:
    """Aggregated flags for a queue row (order-id collision OR any proof hash collision)."""
    flags = [order_dedup_flags(conn, mediator_id, normalized_order_id, exclude_order_id=order_id)]
    for sha in sha256_hashes:
        flags.append(proof_dedup_flags(conn, mediator_id, sha))
    return _merge_flags(flags)


def anonymized_collision_alerts(conn: psycopg.Connection) -> list[dict[str, Any]]:
    """Platform-admin view: cross-tenant collisions with zero names/ids/PII."""
    alerts: list[dict[str, Any]] = []
    order_rows = conn.execute(
        """
        SELECT normalized_order_id, COUNT(DISTINCT mediator_id) AS tenant_count, MIN(created_at) AS first_seen
        FROM orders
        WHERE normalized_order_id IS NOT NULL
        GROUP BY normalized_order_id
        HAVING COUNT(DISTINCT mediator_id) > 1
        ORDER BY first_seen DESC
        LIMIT 100
        """
    ).fetchall()
    for i, row in enumerate(order_rows):
        alerts.append(
            {
                "alert_ref": f"ORD-COLLISION-{i + 1:03d}",
                "alert_type": "order_id_collision",
                "tenant_count_bucket": "2+" if row["tenant_count"] > 2 else str(row["tenant_count"]),
                "match_count_bucket": "2+",
                "first_seen": row["first_seen"],
                # Intentionally no order id, mediator name/id, buyer info.
            }
        )
    proof_rows = conn.execute(
        """
        SELECT sha256_hex, COUNT(DISTINCT mediator_id) AS tenant_count, MIN(uploaded_at) AS first_seen
        FROM order_proofs
        GROUP BY sha256_hex
        HAVING COUNT(DISTINCT mediator_id) > 1
        ORDER BY first_seen DESC
        LIMIT 100
        """
    ).fetchall()
    for i, row in enumerate(proof_rows):
        alerts.append(
            {
                "alert_ref": f"PRF-COLLISION-{i + 1:03d}",
                "alert_type": "proof_hash_collision",
                "tenant_count_bucket": "2+" if row["tenant_count"] > 2 else str(row["tenant_count"]),
                "match_count_bucket": "2+",
                "first_seen": row["first_seen"],
            }
        )
    return alerts
