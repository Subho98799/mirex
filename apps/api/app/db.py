from __future__ import annotations

from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterator

import psycopg
from psycopg.rows import dict_row

from .config import REPO_ROOT, get_settings

MIGRATIONS_DIR = REPO_ROOT / "infra" / "migrations"

# Ordered for dependency-safe truncation in tests/seed resets.
ALL_TABLES = [
    "auth_rate_limits",
    "idempotency_keys",
    "otp_challenges",
    "audit_logs",
    "billing_ledger_entries",
    "billing_periods",
    "sheet_import_rows",
    "sheet_imports",
    "appeals",
    "order_proofs",
    "orders",
    "slot_requests",
    "campaigns",
    "sellers",
    "buyer_mediator_memberships",
    "buyers",
    "platform_admins",
    "mediator_users",
    "mediators",
]


def get_dsn() -> str:
    return get_settings().database_url


def connect(dsn: str | None = None) -> psycopg.Connection:
    return psycopg.connect(dsn or get_dsn(), row_factory=dict_row, connect_timeout=10)


def get_db() -> Iterator[psycopg.Connection]:
    """FastAPI dependency: one connection per request, commit/rollback on exit."""
    with connect() as conn:
        yield conn


@contextmanager
def db_connection(dsn: str | None = None) -> Iterator[psycopg.Connection]:
    with connect(dsn) as conn:
        yield conn


def apply_migration_file(conn: psycopg.Connection, path: Path) -> None:
    sql = path.read_text(encoding="utf-8")
    previous_autocommit = conn.autocommit
    # Close any implicit transaction so autocommit mode can be toggled safely.
    if not previous_autocommit and conn.info.transaction_status != psycopg.pq.TransactionStatus.IDLE:
        conn.commit()
    conn.autocommit = True
    try:
        conn.execute(sql)
    except Exception:
        try:
            conn.rollback()
        except Exception:
            pass
        raise
    finally:
        try:
            conn.autocommit = previous_autocommit
        except Exception:
            pass


def apply_migrations(conn: psycopg.Connection, include_down: bool = False) -> None:
    files = sorted(MIGRATIONS_DIR.glob("*.sql"))
    if not include_down:
        files = [f for f in files if not f.name.endswith(".down.sql")]
    for path in files:
        apply_migration_file(conn, path)


def reset_database(conn: psycopg.Connection) -> None:
    """Truncate every application table. Used by seed --reset and tests only."""
    conn.execute("TRUNCATE TABLE " + ", ".join(ALL_TABLES) + " RESTART IDENTITY CASCADE")
    conn.commit()


def row_to_dict(row: Any) -> dict[str, Any] | None:
    if row is None:
        return None
    return dict(row)


def rows_to_dicts(rows: Any) -> list[dict[str, Any]]:
    return [dict(r) for r in rows]
