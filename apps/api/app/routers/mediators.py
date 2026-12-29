from __future__ import annotations

import psycopg
from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field

from ..db import get_db
from ..errors import api_error, not_found
from ..idempotency import run_idempotent
from ..security import Principal
from ..services.tenant_guard import require_buyer, require_mediator, write_audit

router = APIRouter(prefix="/api", tags=["mediators"])


class JoinBody(BaseModel):
    invite_code: str = Field(min_length=2, max_length=64)


@router.get("/invites/{invite_code}")
def invite_preview(invite_code: str, conn: psycopg.Connection = Depends(get_db)):
    mediator = conn.execute(
        """
        SELECT id, name, slug, invite_code, status
        FROM mediators WHERE upper(invite_code) = upper(%s) AND status = 'active'
        """,
        (invite_code.strip(),),
    ).fetchone()
    if not mediator:
        raise not_found("Invite")
    campaigns = conn.execute(
        """
        SELECT id, title, platform, review_type, mrp_paise, user_less_paise, refund_paise,
               return_window_days, total_slots, remaining_slots, rules_text, is_active, created_at
        FROM campaigns
        WHERE mediator_id = %s AND is_active = TRUE AND remaining_slots > 0
        ORDER BY created_at DESC
        """,
        (mediator["id"],),
    ).fetchall()
    return {
        "mediator": {
            "id": mediator["id"],
            "name": mediator["name"],
            "slug": mediator["slug"],
            "invite_code": mediator["invite_code"],
        },
        "campaigns": [dict(c) for c in campaigns],
        "active_campaign_count": len(campaigns),
    }


@router.post("/buyer/join")
def join_mediator(
    body: JoinBody,
    request: Request,
    principal: Principal = Depends(require_buyer),
    conn: psycopg.Connection = Depends(get_db),
):
    def action():
        mediator = conn.execute(
            "SELECT id, name, slug, invite_code FROM mediators WHERE upper(invite_code) = upper(%s) AND status = 'active'",
            (body.invite_code.strip(),),
        ).fetchone()
        if not mediator:
            raise not_found("Invite")
        assert principal.buyer_id is not None
        existing = conn.execute(
            "SELECT 1 FROM buyer_mediator_memberships WHERE buyer_id = %s AND mediator_id = %s",
            (principal.buyer_id, mediator["id"]),
        ).fetchone()
        if not existing:
            conn.execute(
                """
                INSERT INTO buyer_mediator_memberships (buyer_id, mediator_id, joined_via_invite_code)
                VALUES (%s, %s, %s)
                """,
                (principal.buyer_id, mediator["id"], mediator["invite_code"]),
            )
            write_audit(
                conn,
                mediator_id=mediator["id"],
                actor_type="buyer",
                actor_id=principal.buyer_id,
                entity_type="buyer_mediator_membership",
                entity_id=principal.buyer_id,
                action="BUYER_JOINED",
                source="portal",
                after={"mediator_id": str(mediator["id"]), "invite_code": mediator["invite_code"]},
            )
        return 200, {
            "joined": True,
            "already_member": bool(existing),
            "mediator": {
                "id": mediator["id"],
                "name": mediator["name"],
                "slug": mediator["slug"],
            },
        }

    return run_idempotent(conn, principal, request, "POST /api/buyer/join", body.model_dump(), action)


@router.get("/buyer/memberships")
def buyer_memberships(
    principal: Principal = Depends(require_buyer),
    conn: psycopg.Connection = Depends(get_db),
):
    rows = conn.execute(
        """
        SELECT m.id AS mediator_id, m.name, m.slug, m.invite_code, bm.joined_at,
               (SELECT COUNT(*)::int FROM campaigns c
                WHERE c.mediator_id = m.id AND c.is_active = TRUE AND c.remaining_slots > 0) AS active_campaign_count
        FROM buyer_mediator_memberships bm
        JOIN mediators m ON m.id = bm.mediator_id
        WHERE bm.buyer_id = %s
        ORDER BY bm.joined_at DESC
        """,
        (principal.buyer_id,),
    ).fetchall()
    return {"memberships": [dict(r) for r in rows]}


@router.get("/mediator/sellers")
def list_sellers(
    principal: Principal = Depends(require_mediator),
    conn: psycopg.Connection = Depends(get_db),
):
    rows = conn.execute(
        "SELECT id, name, code, contact_masked, created_at FROM sellers WHERE mediator_id = %s ORDER BY name",
        (principal.mediator_id,),
    ).fetchall()
    return {"sellers": [dict(r) for r in rows]}
