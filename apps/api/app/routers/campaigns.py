from __future__ import annotations

import re
from typing import Any, Literal
from uuid import UUID, uuid4

import psycopg
from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field
from psycopg.types.json import Jsonb

from ..db import get_db
from ..errors import api_error, not_found
from ..idempotency import run_idempotent
from ..security import Principal
from ..services.campaign_config import normalize_proof_requirements, validate_custom_fields
from ..services.tenant_guard import (
    assert_mediator_unlocked,
    mediator_permission,
    require_buyer,
    require_mediator,
    write_audit,
)
from ..state_machine import assert_transition

router = APIRouter(prefix="/api", tags=["campaigns"])

ReviewType = Literal["rating", "text", "image", "video", "exchange", "order_only", "negative_review", "one_star"]


def _seller_code(conn: psycopg.Connection, mediator_id: UUID, name: str) -> str:
    base = re.sub(r"[^A-Za-z0-9]+", "", name).upper()[:12] or "SELLER"
    code = base
    for _ in range(10):
        exists = conn.execute(
            "SELECT 1 FROM sellers WHERE mediator_id = %s AND code = %s",
            (mediator_id, code),
        ).fetchone()
        if not exists:
            return code
        code = f"{base}-{uuid4().hex[:4].upper()}"
    return f"{base}-{uuid4().hex[:8].upper()}"


def _resolve_seller_id(conn: psycopg.Connection, mediator_id: UUID, seller_id: UUID | None, seller_name: str | None) -> UUID:
    if seller_id is not None:
        seller = conn.execute(
            "SELECT id FROM sellers WHERE id = %s AND mediator_id = %s",
            (seller_id, mediator_id),
        ).fetchone()
        if not seller:
            raise not_found("Seller")
        return seller["id"]
    name = (seller_name or "").strip()
    if not name:
        raise api_error(422, "SELLER_REQUIRED", "Provide a seller name")
    existing = conn.execute(
        "SELECT id FROM sellers WHERE mediator_id = %s AND lower(name) = lower(%s) ORDER BY created_at LIMIT 1",
        (mediator_id, name),
    ).fetchone()
    if existing:
        return existing["id"]
    created = conn.execute(
        "INSERT INTO sellers (mediator_id, name, code) VALUES (%s, %s, %s) RETURNING id",
        (mediator_id, name, _seller_code(conn, mediator_id, name)),
    ).fetchone()
    return created["id"]


class CampaignCreate(BaseModel):
    seller_id: UUID | None = None
    seller_name: str | None = Field(default=None, min_length=1, max_length=160)
    title: str = Field(min_length=2, max_length=200)
    platform: str = Field(min_length=2, max_length=60)
    review_type: ReviewType
    mrp_paise: int = Field(ge=0)
    user_less_paise: int = Field(ge=0)
    refund_paise: int = Field(ge=0)
    return_window_days: int = Field(default=30, ge=0, le=365)
    product_link: str | None = Field(default=None, max_length=2000)
    review_min_days: int | None = Field(default=None, ge=0, le=365)
    review_max_days: int | None = Field(default=None, ge=0, le=365)
    refund_timeline: str | None = Field(default=None, max_length=200)
    total_slots: int = Field(ge=1, le=100000)
    remaining_slots: int | None = Field(default=None, ge=0)
    rules_text: str | None = Field(default=None, max_length=4000)
    custom_fields: list[dict[str, Any]] | None = None
    proof_requirements: dict[str, Any] | None = None
    is_active: bool = True


class CampaignPatch(BaseModel):
    is_active: bool | None = None
    rules_text: str | None = Field(default=None, max_length=4000)
    custom_fields: list[dict[str, Any]] | None = None
    proof_requirements: dict[str, Any] | None = None


class SlotRequestBody(BaseModel):
    campaign_id: UUID
    reviewer_name: str | None = Field(default=None, max_length=120)
    note: str | None = Field(default=None, max_length=1000)


class SlotDecisionBody(BaseModel):
    decision: str = Field(min_length=6, max_length=10)
    note: str | None = Field(default=None, max_length=1000)


def _campaign_snapshot(c: dict) -> dict:
    return {
        "id": str(c["id"]),
        "seller_id": str(c["seller_id"]),
        "title": c["title"],
        "platform": c["platform"],
        "review_type": c["review_type"],
        "mrp_paise": c["mrp_paise"],
        "user_less_paise": c["user_less_paise"],
        "refund_paise": c["refund_paise"],
        "return_window_days": c["return_window_days"],
        "product_link": c.get("product_link"),
        "review_min_days": c.get("review_min_days"),
        "review_max_days": c.get("review_max_days"),
        "refund_timeline": c.get("refund_timeline"),
        "total_slots": c["total_slots"],
        "remaining_slots": c["remaining_slots"],
        "custom_fields": c.get("custom_fields") or [],
        "proof_requirements": normalize_proof_requirements(c.get("proof_requirements")),
        "is_active": c["is_active"],
    }


@router.get("/campaigns")
def buyer_campaign_catalog(
    principal: Principal = Depends(require_buyer),
    conn: psycopg.Connection = Depends(get_db),
):
    rows = conn.execute(
        """
        SELECT c.id, c.mediator_id, m.name AS mediator_name, m.slug AS mediator_slug,
               c.title, c.platform, c.review_type, c.mrp_paise, c.user_less_paise, c.refund_paise,
               c.return_window_days, c.product_link, c.review_min_days, c.review_max_days, c.refund_timeline,
               c.total_slots, c.remaining_slots, c.rules_text,
               c.custom_fields, c.proof_requirements, c.is_active, c.created_at
        FROM campaigns c
        JOIN mediators m ON m.id = c.mediator_id
        WHERE c.is_active = TRUE
          AND m.status = 'active'
          AND c.remaining_slots > 0
          AND (
              EXISTS (
                  SELECT 1 FROM buyer_mediator_memberships bm
                  WHERE bm.buyer_id = %s AND bm.mediator_id = c.mediator_id
              )
              OR EXISTS (
                  SELECT 1 FROM slot_requests sr
                  WHERE sr.buyer_id = %s AND sr.mediator_id = c.mediator_id
              )
          )
        ORDER BY c.created_at DESC
        """,
        (principal.buyer_id, principal.buyer_id),
    ).fetchall()
    return {"campaigns": [dict(r) for r in rows]}


@router.get("/mediator/campaigns")
def mediator_campaigns(
    principal: Principal = Depends(require_mediator),
    conn: psycopg.Connection = Depends(get_db),
):
    rows = conn.execute(
        """
        SELECT c.*, s.name AS seller_name,
               (SELECT COUNT(*)::int FROM slot_requests sr
                WHERE sr.campaign_id = c.id AND sr.status = 'pending') AS pending_slot_requests
        FROM campaigns c
        JOIN sellers s ON s.id = c.seller_id
        WHERE c.mediator_id = %s
        ORDER BY c.created_at DESC
        """,
        (principal.mediator_id,),
    ).fetchall()
    return {"campaigns": [dict(r) for r in rows]}


@router.post("/mediator/campaigns", status_code=201)
def create_campaign(
    body: CampaignCreate,
    request: Request,
    principal: Principal = Depends(mediator_permission("campaigns.write")),
    conn: psycopg.Connection = Depends(get_db),
):
    assert_mediator_unlocked(conn, principal.mediator_id, scope="soft")
    remaining = body.total_slots if body.remaining_slots is None else body.remaining_slots
    if remaining > body.total_slots:
        raise api_error(422, "INVALID_SLOTS", "remaining_slots cannot exceed total_slots")
    if body.review_min_days is not None and body.review_max_days is not None and body.review_max_days < body.review_min_days:
        raise api_error(422, "INVALID_REVIEW_TIMELINE", "review_max_days cannot be less than review_min_days")
    try:
        custom_fields = validate_custom_fields(body.custom_fields)
    except ValueError as exc:
        raise api_error(422, "INVALID_CUSTOM_FIELDS", str(exc))
    proof_requirements = normalize_proof_requirements(body.proof_requirements)
    platform = body.platform.strip()
    product_link = (body.product_link or "").strip() or None
    refund_timeline = (body.refund_timeline or "").strip() or None

    def action():
        seller_id = _resolve_seller_id(conn, principal.mediator_id, body.seller_id, body.seller_name)
        row = conn.execute(
            """
            INSERT INTO campaigns
                (mediator_id, seller_id, title, platform, review_type, mrp_paise, user_less_paise,
                 refund_paise, return_window_days, product_link, review_min_days, review_max_days,
                 refund_timeline, total_slots, remaining_slots, rules_text,
                 custom_fields, proof_requirements, is_active)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            RETURNING *
            """,
            (
                principal.mediator_id,
                seller_id,
                body.title.strip(),
                platform,
                body.review_type,
                body.mrp_paise,
                body.user_less_paise,
                body.refund_paise,
                body.return_window_days,
                product_link,
                body.review_min_days,
                body.review_max_days,
                refund_timeline,
                body.total_slots,
                remaining,
                (body.rules_text or "").strip() or None,
                Jsonb(custom_fields),
                Jsonb(proof_requirements),
                body.is_active,
            ),
        ).fetchone()
        write_audit(
            conn,
            mediator_id=principal.mediator_id,
            actor_type="mediator_user",
            actor_id=principal.sub,
            entity_type="campaign",
            entity_id=row["id"],
            action="CAMPAIGN_CREATED",
            source="portal",
            after=_campaign_snapshot(dict(row)),
        )
        return 201, {"campaign": dict(row)}

    return run_idempotent(conn, principal, request, "POST /api/mediator/campaigns", body.model_dump(mode="json"), action)


@router.patch("/mediator/campaigns/{campaign_id}")
def patch_campaign(
    campaign_id: UUID,
    body: CampaignPatch,
    request: Request,
    principal: Principal = Depends(mediator_permission("campaigns.write")),
    conn: psycopg.Connection = Depends(get_db),
):
    assert_mediator_unlocked(conn, principal.mediator_id, scope="hard")
    custom_fields = None
    if "custom_fields" in body.model_fields_set and body.custom_fields is not None:
        try:
            custom_fields = validate_custom_fields(body.custom_fields)
        except ValueError as exc:
            raise api_error(422, "INVALID_CUSTOM_FIELDS", str(exc))
    proof_requirements = None
    if "proof_requirements" in body.model_fields_set and body.proof_requirements is not None:
        proof_requirements = normalize_proof_requirements(body.proof_requirements)

    def action():
        before = conn.execute(
            "SELECT * FROM campaigns WHERE id = %s AND mediator_id = %s FOR UPDATE",
            (campaign_id, principal.mediator_id),
        ).fetchone()
        if not before:
            raise not_found("Campaign")
        new_active = before["is_active"] if body.is_active is None else body.is_active
        new_rules = before["rules_text"] if body.rules_text is None else (body.rules_text.strip() or None)
        new_custom = before["custom_fields"] if custom_fields is None else custom_fields
        new_proof = before["proof_requirements"] if proof_requirements is None else proof_requirements
        after = conn.execute(
            "UPDATE campaigns SET is_active = %s, rules_text = %s, custom_fields = %s, proof_requirements = %s WHERE id = %s RETURNING *",
            (new_active, new_rules, Jsonb(new_custom or []), Jsonb(new_proof or {}), campaign_id),
        ).fetchone()
        write_audit(
            conn,
            mediator_id=principal.mediator_id,
            actor_type="mediator_user",
            actor_id=principal.sub,
            entity_type="campaign",
            entity_id=campaign_id,
            action="CAMPAIGN_UPDATED",
            source="portal",
            before=_campaign_snapshot(dict(before)),
            after=_campaign_snapshot(dict(after)),
        )
        return 200, {"campaign": dict(after)}

    return run_idempotent(conn, principal, request, f"PATCH /api/mediator/campaigns/{campaign_id}", body.model_dump(mode="json"), action)


@router.post("/slot-requests", status_code=201)
def request_slot(
    body: SlotRequestBody,
    request: Request,
    principal: Principal = Depends(require_buyer),
    conn: psycopg.Connection = Depends(get_db),
):
    def action():
        campaign = conn.execute(
            """
            SELECT c.*, m.status AS mediator_status
            FROM campaigns c JOIN mediators m ON m.id = c.mediator_id
            WHERE c.id = %s
            """,
            (body.campaign_id,),
        ).fetchone()
        if not campaign or not campaign["is_active"] or campaign["mediator_status"] != "active":
            raise not_found("Campaign")
        member = conn.execute(
            "SELECT 1 FROM buyer_mediator_memberships WHERE buyer_id = %s AND mediator_id = %s",
            (principal.buyer_id, campaign["mediator_id"]),
        ).fetchone()
        if not member:
            # Buyers only see/request campaigns from mediators they joined via invite.
            raise not_found("Campaign")
        if int(campaign["remaining_slots"]) <= 0:
            raise api_error(409, "SLOT_UNAVAILABLE", "No slots remaining in this campaign")

        sr = conn.execute(
            """
            INSERT INTO slot_requests (campaign_id, mediator_id, buyer_id, reviewer_name, note)
            VALUES (%s, %s, %s, %s, %s)
            RETURNING *
            """,
            (
                campaign["id"],
                campaign["mediator_id"],
                principal.buyer_id,
                (body.reviewer_name or "").strip() or None,
                (body.note or "").strip() or None,
            ),
        ).fetchone()
        order = conn.execute(
            """
            INSERT INTO orders
                (mediator_id, campaign_id, seller_id, buyer_id, slot_request_id, reviewer_name,
                 expected_refund_paise, whatsapp_number, status)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, 'REQUESTED')
            RETURNING *
            """,
            (
                campaign["mediator_id"],
                campaign["id"],
                campaign["seller_id"],
                principal.buyer_id,
                sr["id"],
                sr["reviewer_name"],
                campaign["refund_paise"],
                principal.whatsapp_number or principal.phone,
            ),
        ).fetchone()
        write_audit(
            conn,
            mediator_id=campaign["mediator_id"],
            actor_type="buyer",
            actor_id=principal.buyer_id,
            entity_type="slot_request",
            entity_id=sr["id"],
            action="SLOT_REQUESTED",
            source="portal",
            after={
                "campaign_id": str(campaign["id"]),
                "order_id": str(order["id"]),
                "reviewer_name": sr["reviewer_name"],
                "note": sr["note"],
                "status": "pending",
            },
        )
        return 201, {"slot_request": dict(sr), "order_id": order["id"], "order_status": order["status"]}

    return run_idempotent(conn, principal, request, "POST /api/slot-requests", body.model_dump(mode="json"), action)


@router.get("/buyer/slot-requests")
def buyer_slot_requests(
    principal: Principal = Depends(require_buyer),
    conn: psycopg.Connection = Depends(get_db),
):
    rows = conn.execute(
        """
        SELECT sr.*, c.title AS campaign_title, c.platform, c.refund_paise,
               m.name AS mediator_name, o.id AS order_id, o.status AS order_status
        FROM slot_requests sr
        JOIN campaigns c ON c.id = sr.campaign_id
        JOIN mediators m ON m.id = sr.mediator_id
        LEFT JOIN orders o ON o.slot_request_id = sr.id
        WHERE sr.buyer_id = %s
        ORDER BY sr.created_at DESC
        """,
        (principal.buyer_id,),
    ).fetchall()
    return {"slot_requests": [dict(r) for r in rows]}


@router.get("/mediator/slot-requests")
def mediator_slot_requests(
    status: str | None = None,
    principal: Principal = Depends(require_mediator),
    conn: psycopg.Connection = Depends(get_db),
):
    if status and status not in ("pending", "approved", "rejected", "expired"):
        raise api_error(422, "INVALID_STATUS", "Invalid slot request status filter")
    rows = conn.execute(
        """
        SELECT sr.*, c.title AS campaign_title, c.platform, c.refund_paise, c.remaining_slots,
               COALESCE(b.display_name, b.email) AS buyer_name,
               COALESCE(b.phone_e164, b.whatsapp_number, b.email) AS buyer_phone,
               o.id AS order_id, o.status AS order_status, o.version AS order_version
        FROM slot_requests sr
        JOIN campaigns c ON c.id = sr.campaign_id
        JOIN buyers b ON b.id = sr.buyer_id
        LEFT JOIN orders o ON o.slot_request_id = sr.id
        WHERE sr.mediator_id = %s
          AND (%s::text IS NULL OR sr.status = %s)
        ORDER BY (sr.status = 'pending') DESC, sr.created_at DESC
        LIMIT 300
        """,
        (principal.mediator_id, status, status),
    ).fetchall()
    return {"slot_requests": [dict(r) for r in rows]}


@router.post("/slot-requests/{slot_request_id}/decide")
def decide_slot_request(
    slot_request_id: UUID,
    body: SlotDecisionBody,
    request: Request,
    principal: Principal = Depends(mediator_permission("slots.decide")),
    conn: psycopg.Connection = Depends(get_db),
):
    decision = body.decision.strip().lower()
    if decision in ("approved", "approve"):
        approve = True
    elif decision in ("rejected", "reject"):
        approve = False
    else:
        raise api_error(422, "INVALID_DECISION", "decision must be approve or reject")

    def action():
        row = conn.execute(
            """
            SELECT sr.*, c.remaining_slots, c.total_slots,
                   o.id AS order_id, o.status AS order_status, o.version AS order_version
            FROM slot_requests sr
            JOIN campaigns c ON c.id = sr.campaign_id
            JOIN orders o ON o.slot_request_id = sr.id
            WHERE sr.id = %s AND sr.mediator_id = %s
            FOR UPDATE OF sr, c, o
            """,
            (slot_request_id, principal.mediator_id),
        ).fetchone()
        if not row:
            raise not_found("Slot request")
        if row["status"] != "pending":
            raise api_error(409, "ALREADY_DECIDED", f"Slot request is already {row['status']}")
        assert_mediator_unlocked(conn, principal.mediator_id, scope="soft")

        before = {
            "slot_request_status": row["status"],
            "order_status": row["order_status"],
            "order_version": row["order_version"],
            "remaining_slots": row["remaining_slots"],
        }
        if approve:
            dec = conn.execute(
                """
                UPDATE campaigns SET remaining_slots = remaining_slots - 1
                WHERE id = %s AND mediator_id = %s AND remaining_slots > 0
                RETURNING remaining_slots
                """,
                (row["campaign_id"], principal.mediator_id),
            ).fetchone()
            if not dec:
                raise api_error(409, "SLOT_UNAVAILABLE", "No slots remaining in this campaign")
            sr = conn.execute(
                """
                UPDATE slot_requests
                SET status = 'approved', decided_by_user_id = %s, decided_at = now(),
                    note = COALESCE(%s, note)
                WHERE id = %s RETURNING *
                """,
                (principal.sub, (body.note or "").strip() or None, slot_request_id),
            ).fetchone()
            assert_transition(row["order_status"], "SLOT_APPROVED")
            order = conn.execute(
                """
                UPDATE orders SET status = 'SLOT_APPROVED', version = version + 1, updated_at = now()
                WHERE id = %s AND mediator_id = %s RETURNING *
                """,
                (row["order_id"], principal.mediator_id),
            ).fetchone()
            action_name = "SLOT_APPROVED"
        else:
            sr = conn.execute(
                """
                UPDATE slot_requests
                SET status = 'rejected', decided_by_user_id = %s, decided_at = now(),
                    note = COALESCE(%s, note)
                WHERE id = %s RETURNING *
                """,
                (principal.sub, (body.note or "").strip() or None, slot_request_id),
            ).fetchone()
            assert_transition(row["order_status"], "REJECTED")
            order = conn.execute(
                """
                UPDATE orders SET status = 'REJECTED', version = version + 1, updated_at = now()
                WHERE id = %s AND mediator_id = %s RETURNING *
                """,
                (row["order_id"], principal.mediator_id),
            ).fetchone()
            dec = {"remaining_slots": row["remaining_slots"]}
            action_name = "SLOT_REJECTED"

        write_audit(
            conn,
            mediator_id=principal.mediator_id,
            actor_type="mediator_user",
            actor_id=principal.sub,
            entity_type="slot_request",
            entity_id=slot_request_id,
            action=action_name,
            source="portal",
            before=before,
            after={
                "slot_request_status": sr["status"],
                "order_status": order["status"],
                "order_version": order["version"],
                "remaining_slots": dec["remaining_slots"],
                "note": body.note,
            },
        )
        return 200, {
            "slot_request": dict(sr),
            "order": dict(order),
            "remaining_slots": dec["remaining_slots"],
        }

    return run_idempotent(conn, principal, request, f"POST /api/slot-requests/{slot_request_id}/decide", body.model_dump(mode="json"), action)
