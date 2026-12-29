from __future__ import annotations

from typing import Any, Callable
from uuid import UUID

import psycopg
from fastapi import Depends, Request
from psycopg.types.json import Jsonb

from ..config import get_settings
from ..db import get_db
from ..errors import api_error
from ..security import Principal, decode_access_token, principal_from_claims

MEDIATOR_PERMISSIONS: dict[str, frozenset[str]] = {
    "campaigns.write": frozenset({"owner"}),
    "campaigns.read": frozenset({"owner", "verifier", "payout_ops"}),
    "slots.decide": frozenset({"owner", "verifier"}),
    "proofs.review": frozenset({"owner", "verifier"}),
    "orders.write": frozenset({"owner", "verifier", "payout_ops"}),
    "imports.write": frozenset({"owner", "payout_ops"}),
    "exports.read": frozenset({"owner", "payout_ops", "verifier"}),
    "billing.read": frozenset({"owner", "payout_ops"}),
    "followups.read": frozenset({"owner", "verifier", "payout_ops"}),
}


def extract_token(request: Request) -> str | None:
    auth = request.headers.get("authorization") or request.headers.get("Authorization")
    if auth and auth.lower().startswith("bearer "):
        token = auth[7:].strip()
        if token:
            return token
    settings = get_settings()
    cookie = request.cookies.get(settings.cookie_name)
    return cookie or None


def get_principal(request: Request, conn: psycopg.Connection = Depends(get_db)) -> Principal:
    token = extract_token(request)
    if not token:
        raise api_error(401, "UNAUTHENTICATED", "Authentication required")
    claims = decode_access_token(token)
    if not claims:
        raise api_error(401, "INVALID_TOKEN", "Session is invalid or expired")
    principal = principal_from_claims(claims)
    if not principal:
        raise api_error(401, "INVALID_TOKEN", "Session claims are invalid")

    if principal.role == "buyer":
        row = conn.execute(
            "SELECT id, phone_e164, whatsapp_number, display_name, email FROM buyers WHERE id = %s",
            (principal.sub,),
        ).fetchone()
        if not row:
            raise api_error(401, "ACCOUNT_NOT_FOUND", "Buyer account no longer exists")
        return Principal(
            sub=row["id"],
            role="buyer",
            buyer_id=row["id"],
            display_name=row["display_name"],
            phone=row["phone_e164"],
            whatsapp_number=row["whatsapp_number"],
            email=row["email"],
        )

    if principal.role == "mediator_user":
        row = conn.execute(
            """
            SELECT mu.id, mu.mediator_id, mu.email, mu.role AS user_role, mu.is_active,
                   m.name AS mediator_name, m.status AS mediator_status, m.lock_state
            FROM mediator_users mu
            JOIN mediators m ON m.id = mu.mediator_id
            WHERE mu.id = %s
            """,
            (principal.sub,),
        ).fetchone()
        if not row or not row["is_active"]:
            raise api_error(401, "ACCOUNT_INACTIVE", "Mediator user account is inactive")
        if row["mediator_status"] != "active":
            raise api_error(403, "MEDIATOR_SUSPENDED", "Mediator workspace is suspended")
        return Principal(
            sub=row["id"],
            role="mediator_user",
            mediator_id=row["mediator_id"],
            mediator_user_id=row["id"],
            email=row["email"],
            display_name=row["mediator_name"],
            user_role=row["user_role"],
        )

    if principal.role == "platform_admin":
        row = conn.execute("SELECT id, email FROM platform_admins WHERE id = %s", (principal.sub,)).fetchone()
        if not row:
            raise api_error(401, "ACCOUNT_NOT_FOUND", "Admin account no longer exists")
        return Principal(
            sub=row["id"],
            role="platform_admin",
            admin_id=row["id"],
            email=row["email"],
            display_name="Platform Admin",
        )

    raise api_error(401, "INVALID_TOKEN", "Unknown role")


def require_buyer(principal: Principal = Depends(get_principal)) -> Principal:
    if principal.role != "buyer" or principal.buyer_id is None:
        raise api_error(403, "BUYER_ONLY", "This endpoint is for buyers only")
    return principal


def require_mediator(principal: Principal = Depends(get_principal)) -> Principal:
    if principal.role != "mediator_user" or principal.mediator_id is None:
        raise api_error(403, "MEDIATOR_ONLY", "This endpoint is for mediator users only")
    return principal


def require_admin(principal: Principal = Depends(get_principal)) -> Principal:
    if principal.role != "platform_admin" or principal.admin_id is None:
        raise api_error(403, "ADMIN_ONLY", "This endpoint is for platform admins only")
    return principal


def mediator_permission(permission: str) -> Callable[..., Principal]:
    allowed = MEDIATOR_PERMISSIONS.get(permission)
    if not allowed:
        raise RuntimeError(f"Unknown mediator permission: {permission}")

    def dependency(principal: Principal = Depends(require_mediator)) -> Principal:
        if principal.user_role not in allowed:
            raise api_error(403, "FORBIDDEN_ROLE", f"Role {principal.user_role!r} lacks permission {permission!r}")
        return principal

    return dependency


def get_mediator_lock_state(conn: psycopg.Connection, mediator_id: UUID) -> str:
    row = conn.execute("SELECT lock_state FROM mediators WHERE id = %s", (mediator_id,)).fetchone()
    if not row:
        raise api_error(404, "NOT_FOUND", "Mediator not found")
    return row["lock_state"]


def assert_mediator_unlocked(conn: psycopg.Connection, mediator_id: UUID, scope: str = "soft") -> None:
    """Enforce billing locks.

    scope='soft': campaign creation, slot decisions, seller CSV exports (blocked by soft or hard lock)
    scope='hard': all other mediator write/import/export mutations (blocked by hard lock only)
    """
    state = get_mediator_lock_state(conn, mediator_id)
    if state == "hard_locked":
        raise api_error(
            423,
            "BILLING_HARD_LOCKED",
            "Mediator workspace is hard-locked for overdue billing. Contact platform admin.",
            lock_state=state,
        )
    if state == "soft_locked" and scope == "soft":
        raise api_error(
            423,
            "BILLING_SOFT_LOCKED",
            "Mediator workspace is soft-locked for overdue billing. New campaigns, slot approvals, and bulk exports are blocked.",
            lock_state=state,
        )


def write_audit(
    conn: psycopg.Connection,
    *,
    mediator_id: UUID | None,
    actor_type: str,
    actor_id: UUID | None,
    entity_type: str,
    entity_id: UUID | None,
    action: str,
    source: str = "portal",
    before: Any = None,
    after: Any = None,
) -> None:
    conn.execute(
        """
        INSERT INTO audit_logs (mediator_id, actor_type, actor_id, entity_type, entity_id, action, source, before_json, after_json)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
        """,
        (
            mediator_id,
            actor_type,
            actor_id,
            entity_type,
            entity_id,
            action,
            source,
            Jsonb(before) if before is not None else None,
            Jsonb(after) if after is not None else None,
        ),
    )
