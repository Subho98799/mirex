from __future__ import annotations

import re
from typing import Any
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from ..config import get_settings
from ..db import get_db
from ..errors import api_error, not_found
from ..idempotency import require_version_or_idempotency, run_idempotent
from ..security import Principal
from ..services.campaign_config import normalize_proof_requirements
from ..services.dedup_service import proof_dedup_flags
from ..services.followup_service import today_ist
from ..services.tenant_guard import (
    assert_mediator_unlocked,
    mediator_permission,
    require_buyer,
    require_mediator,
    write_audit,
)
from ..state_machine import (
    InvalidTransition,
    assert_transition,
    next_status_for_proof_approval,
    next_status_for_proof_commit,
)
from ..storage_r2 import (
    ALLOWED_MIME_TYPES,
    LocalDevStorage,
    StorageError,
    get_storage,
    proof_object_key,
    sniff_image_mime,
    validate_object_key,
)
from .orders import _order_snapshot, _proof_public, get_mediator_order_detail

router = APIRouter(prefix="/api", tags=["proofs"])

PROOF_STAGES = ("order", "review", "final_no_return", "seller_feedback", "appeal")
SHA256_RE = re.compile(r"^[0-9a-f]{64}$")


class PresignBody(BaseModel):
    order_id: UUID
    stage: str = Field(min_length=2, max_length=30)
    mime_type: str = Field(min_length=3, max_length=64)
    size_bytes: int = Field(ge=1, le=3_145_728)


class CommitBody(BaseModel):
    order_id: UUID
    stage: str = Field(min_length=2, max_length=30)
    object_key: str = Field(min_length=5, max_length=300)
    mime_type: str = Field(min_length=3, max_length=64)
    size_bytes: int = Field(ge=1, le=3_145_728)
    sha256_hex: str = Field(min_length=64, max_length=64)
    review_url: str | None = Field(default=None, max_length=500)
    expected_version: int | None = Field(default=None, ge=1)


class ReviewBody(BaseModel):
    decision: str = Field(min_length=7, max_length=8)
    reviewer_note: str | None = Field(default=None, max_length=1000)
    expected_version: int | None = Field(default=None, ge=1)


def _validate_stage_mime_size(stage: str, mime_type: str, size_bytes: int) -> None:
    if stage not in PROOF_STAGES:
        raise api_error(422, "INVALID_STAGE", f"stage must be one of {PROOF_STAGES}")
    if mime_type not in ALLOWED_MIME_TYPES:
        raise api_error(415, "UNSUPPORTED_MEDIA_TYPE", "Only image/jpeg, image/png, image/webp are allowed")
    if size_bytes < 1 or size_bytes > get_settings().proof_max_bytes:
        raise api_error(413, "FILE_TOO_LARGE", f"Proof must be between 1 and {get_settings().proof_max_bytes} bytes")


def _assert_delivered_for_stage(order: dict[str, Any], stage: str) -> None:
    """Review/rating and seller feedback are collected only after delivery."""
    if stage not in ("review", "seller_feedback"):
        return
    delivered_at = order.get("delivered_at")
    if delivered_at is None or delivered_at > today_ist():
        raise api_error(
            409,
            "ORDER_NOT_DELIVERED",
            "Mark the order as delivered before uploading review/rating or seller feedback.",
        )


def _assert_stage_enabled(conn: psycopg.Connection, campaign_id: Any, stage: str) -> None:
    """Block uploads for proof stages the mediator has switched off for this campaign."""
    if stage == "appeal":
        return
    row = conn.execute("SELECT proof_requirements FROM campaigns WHERE id = %s", (campaign_id,)).fetchone()
    req = normalize_proof_requirements(row["proof_requirements"] if row else None)
    cfg = req.get(stage)
    if cfg is not None and not cfg["enabled"]:
        raise api_error(409, "PROOF_STAGE_DISABLED", f"Proof stage {stage!r} is disabled for this campaign")


@router.post("/proofs/presign")
def presign_proof(
    body: PresignBody,
    principal: Principal = Depends(require_buyer),
    conn: psycopg.Connection = Depends(get_db),
):
    settings = get_settings()
    _validate_stage_mime_size(body.stage, body.mime_type, body.size_bytes)
    order = conn.execute(
        "SELECT * FROM orders WHERE id = %s AND buyer_id = %s",
        (body.order_id, principal.buyer_id),
    ).fetchone()
    if not order:
        raise not_found("Order")
    _assert_stage_enabled(conn, order["campaign_id"], body.stage)
    try:
        next_status_for_proof_commit(order["status"], body.stage)
    except InvalidTransition as exc:
        raise api_error(409, "INVALID_STATE", str(exc), current_status=order["status"])
    _assert_delivered_for_stage(dict(order), body.stage)
    if body.stage == "appeal":
        open_appeal = conn.execute(
            "SELECT 1 FROM appeals WHERE order_id = %s AND buyer_id = %s AND status IN ('open', 'under_review')",
            (body.order_id, principal.buyer_id),
        ).fetchone()
        if not open_appeal:
            raise api_error(409, "NO_OPEN_APPEAL", "An open appeal is required before uploading appeal proof")

    object_key = proof_object_key(str(order["mediator_id"]), str(order["id"]), body.stage, body.mime_type)
    try:
        presigned = get_storage().presign_put(object_key, body.mime_type, body.size_bytes, settings.proof_presign_ttl_seconds)
    except StorageError as exc:
        raise api_error(503, "STORAGE_UNAVAILABLE", str(exc))
    return {
        "object_key": object_key,
        "mime_type": body.mime_type,
        "max_bytes": settings.proof_max_bytes,
        **presigned,
    }


@router.put("/storage/local/{object_key:path}")
async def local_storage_put(object_key: str, request: Request, exp: str = "", mime: str = "", sig: str = ""):
    """Local dev/test double for an R2 presigned PUT. Never available in production."""
    settings = get_settings()
    storage = get_storage()
    if not isinstance(storage, LocalDevStorage):
        raise not_found("Endpoint")
    try:
        storage.verify_signature("PUT", object_key, exp, mime, sig)
    except StorageError as exc:
        raise api_error(403, "INVALID_UPLOAD_SIGNATURE", str(exc))
    if mime not in ALLOWED_MIME_TYPES:
        raise api_error(415, "UNSUPPORTED_MEDIA_TYPE", "Only image/jpeg, image/png, image/webp are allowed")
    content_type = (request.headers.get("content-type") or "").split(";")[0].strip().lower()
    if content_type != mime:
        raise api_error(415, "CONTENT_TYPE_MISMATCH", "Content-Type must match the presigned MIME type")
    content_length = request.headers.get("content-length")
    if content_length and content_length.isdigit() and int(content_length) > settings.proof_max_bytes:
        raise api_error(413, "FILE_TOO_LARGE", "Proof exceeds the maximum allowed size")
    data = await request.body()
    if len(data) == 0:
        raise api_error(422, "EMPTY_FILE", "Uploaded file is empty")
    if len(data) > settings.proof_max_bytes:
        raise api_error(413, "FILE_TOO_LARGE", "Proof exceeds the maximum allowed size")
    if sniff_image_mime(data) != mime:
        raise api_error(415, "INVALID_FILE_CONTENT", "File content does not match the declared image MIME type")
    try:
        result = storage.write_object(object_key, data)
    except StorageError as exc:
        raise api_error(400, "INVALID_OBJECT_KEY", str(exc))
    return {"ok": True, "object_key": object_key, **result}


@router.get("/storage/local/{object_key:path}")
def local_storage_get(object_key: str, exp: str = "", mime: str = "", sig: str = ""):
    storage = get_storage()
    if not isinstance(storage, LocalDevStorage):
        raise not_found("Endpoint")
    try:
        storage.verify_signature("GET", object_key, exp, mime, sig)
        path = storage._path(object_key)
    except StorageError as exc:
        raise api_error(403, "INVALID_DOWNLOAD_SIGNATURE", str(exc))
    if not path.is_file():
        raise not_found("Object")
    detected = sniff_image_mime(path.read_bytes()[:16]) or "application/octet-stream"
    safe_name = path.name.replace('"', "")
    return FileResponse(
        path,
        media_type=detected,
        headers={
            "Content-Disposition": f'inline; filename="{safe_name}"',
            "Cache-Control": "private, max-age=60",
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.post("/proofs/commit", status_code=201)
def commit_proof(
    body: CommitBody,
    request: Request,
    principal: Principal = Depends(require_buyer),
    conn: psycopg.Connection = Depends(get_db),
):
    settings = get_settings()
    _validate_stage_mime_size(body.stage, body.mime_type, body.size_bytes)
    sha = body.sha256_hex.strip().lower()
    if not SHA256_RE.match(sha):
        raise api_error(422, "INVALID_SHA256", "sha256_hex must be 64 lowercase hex characters")
    if body.review_url:
        if not re.match(r"^https?://", body.review_url.strip(), flags=re.IGNORECASE):
            raise api_error(422, "INVALID_REVIEW_URL", "review_url must be an http(s) URL")
    require_version_or_idempotency(request, body.expected_version)

    def action():
        order = conn.execute(
            "SELECT * FROM orders WHERE id = %s AND buyer_id = %s FOR UPDATE",
            (body.order_id, principal.buyer_id),
        ).fetchone()
        if not order:
            raise not_found("Order")
        if body.expected_version is not None and int(order["version"]) != body.expected_version:
            raise api_error(409, "VERSION_CONFLICT", "Order was updated by another request; reload and retry", current_version=order["version"])
        _assert_stage_enabled(conn, order["campaign_id"], body.stage)
        try:
            new_status = next_status_for_proof_commit(order["status"], body.stage)
        except InvalidTransition as exc:
            raise api_error(409, "INVALID_STATE", str(exc), current_status=order["status"])
        _assert_delivered_for_stage(dict(order), body.stage)
        if body.stage == "appeal":
            open_appeal = conn.execute(
                "SELECT 1 FROM appeals WHERE order_id = %s AND buyer_id = %s AND status IN ('open', 'under_review')",
                (body.order_id, principal.buyer_id),
            ).fetchone()
            if not open_appeal:
                raise api_error(409, "NO_OPEN_APPEAL", "An open appeal is required before uploading appeal proof")

        expected_prefix = f"proofs/{order['mediator_id']}/{order['id']}/{body.stage}/"
        if not body.object_key.startswith(expected_prefix):
            raise api_error(422, "INVALID_OBJECT_KEY", "object_key does not belong to this order/stage")
        try:
            validate_object_key(body.object_key)
        except StorageError as exc:
            raise api_error(422, "INVALID_OBJECT_KEY", str(exc))

        storage = get_storage()
        try:
            stat = storage.stat(body.object_key)
        except StorageError as exc:
            raise api_error(503, "STORAGE_UNAVAILABLE", str(exc))
        if not stat:
            raise api_error(422, "OBJECT_NOT_UPLOADED", "Proof object has not been uploaded")
        if int(stat["size_bytes"]) != body.size_bytes:
            raise api_error(422, "SIZE_MISMATCH", "Uploaded object size does not match size_bytes")
        if int(stat["size_bytes"]) > settings.proof_max_bytes:
            raise api_error(413, "FILE_TOO_LARGE", "Proof exceeds the maximum allowed size")
        prefix = storage.read_prefix(body.object_key, 64) or b""
        if sniff_image_mime(prefix) != body.mime_type:
            raise api_error(422, "INVALID_FILE_CONTENT", "Stored object magic bytes do not match mime_type")
        actual_sha = storage.compute_sha256(body.object_key)
        if actual_sha is None:
            raise api_error(422, "OBJECT_NOT_UPLOADED", "Proof object has not been uploaded")
        if actual_sha.lower() != sha:
            raise api_error(422, "CHECKSUM_MISMATCH", "sha256_hex does not match the stored object")

        proof = conn.execute(
            """
            INSERT INTO order_proofs
                (order_id, mediator_id, stage, object_key, mime_type, size_bytes, sha256_hex,
                 review_url, verified_status, uploaded_by_buyer_id)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, 'pending', %s)
            RETURNING *
            """,
            (
                order["id"],
                order["mediator_id"],
                body.stage,
                body.object_key,
                body.mime_type,
                body.size_bytes,
                sha,
                (body.review_url or "").strip() or None,
                principal.buyer_id,
            ),
        ).fetchone()

        before = _order_snapshot(dict(order))
        if new_status and new_status != order["status"]:
            assert_transition(order["status"], new_status)
            updated_order = conn.execute(
                """
                UPDATE orders SET status = %s, version = version + 1, updated_at = now()
                WHERE id = %s RETURNING *
                """,
                (new_status, order["id"]),
            ).fetchone()
        else:
            updated_order = order

        write_audit(
            conn,
            mediator_id=order["mediator_id"],
            actor_type="buyer",
            actor_id=principal.buyer_id,
            entity_type="order",
            entity_id=order["id"],
            action="PROOF_UPLOADED",
            source="portal",
            before=before,
            after={
                **_order_snapshot(dict(updated_order)),
                "proof_id": str(proof["id"]),
                "stage": body.stage,
                "sha256_hex": sha,
                "size_bytes": body.size_bytes,
            },
        )
        dedup = proof_dedup_flags(conn, order["mediator_id"], sha, exclude_proof_id=proof["id"])
        return 201, {
            "proof": dict(proof),
            "dedup": dedup,
            "order_status": updated_order["status"],
            "order_version": updated_order["version"],
        }

    return run_idempotent(conn, principal, request, "POST /api/proofs/commit", body.model_dump(mode="json"), action)


@router.post("/proofs/{proof_id}/review")
def review_proof(
    proof_id: UUID,
    body: ReviewBody,
    request: Request,
    principal: Principal = Depends(mediator_permission("proofs.review")),
    conn: psycopg.Connection = Depends(get_db),
):
    decision = body.decision.strip().lower()
    if decision in ("approve", "approved"):
        approve = True
    elif decision in ("reject", "rejected"):
        approve = False
    else:
        raise api_error(422, "INVALID_DECISION", "decision must be approve or reject")
    require_version_or_idempotency(request, body.expected_version)
    assert_mediator_unlocked(conn, principal.mediator_id, scope="hard")

    def action():
        row = conn.execute(
            """
            SELECT p.*, o.status AS order_status, o.version AS order_version, o.buyer_id, o.campaign_id,
                   o.marketplace_order_id, o.normalized_order_id
            FROM order_proofs p
            JOIN orders o ON o.id = p.order_id
            WHERE p.id = %s AND p.mediator_id = %s
            FOR UPDATE OF p, o
            """,
            (proof_id, principal.mediator_id),
        ).fetchone()
        if not row:
            raise not_found("Proof")
        if row["verified_status"] != "pending":
            raise api_error(409, "ALREADY_REVIEWED", f"Proof is already {row['verified_status']}")
        if body.expected_version is not None and int(row["order_version"]) != body.expected_version:
            raise api_error(409, "VERSION_CONFLICT", "Order was updated by another request; reload and retry", current_version=row["order_version"])

        new_verified = "approved" if approve else "rejected"
        proof = conn.execute(
            """
            UPDATE order_proofs
            SET verified_status = %s, reviewer_note = %s
            WHERE id = %s RETURNING *
            """,
            (new_verified, (body.reviewer_note or "").strip() or None, proof_id),
        ).fetchone()

        new_status = next_status_for_proof_approval(row["order_status"], row["stage"]) if approve else None
        if new_status and new_status != row["order_status"]:
            assert_transition(row["order_status"], new_status)
            order = conn.execute(
                "UPDATE orders SET status = %s, version = version + 1, updated_at = now() WHERE id = %s RETURNING *",
                (new_status, row["order_id"]),
            ).fetchone()
        else:
            order = conn.execute("SELECT * FROM orders WHERE id = %s", (row["order_id"],)).fetchone()

        write_audit(
            conn,
            mediator_id=principal.mediator_id,
            actor_type="mediator_user",
            actor_id=principal.sub,
            entity_type="order",
            entity_id=row["order_id"],
            action="PROOF_APPROVED" if approve else "PROOF_REJECTED",
            source="portal",
            before={"proof_id": str(proof_id), "verified_status": "pending", "order_status": row["order_status"], "order_version": row["order_version"]},
            after={
                "proof_id": str(proof_id),
                "stage": row["stage"],
                "verified_status": new_verified,
                "reviewer_note": body.reviewer_note,
                "order_status": order["status"],
                "order_version": order["version"],
            },
        )
        return 200, {
            "proof": dict(proof),
            "order_status": order["status"],
            "order_version": order["version"],
        }

    return run_idempotent(conn, principal, request, f"POST /api/proofs/{proof_id}/review", body.model_dump(mode="json"), action)


_STAGE_ORDER = ("order", "review", "final_no_return", "seller_feedback", "appeal")


def _pending_stages(proofs: list[dict[str, Any]], has_open_appeal: bool) -> list[str]:
    """Distinct proof stages waiting for mediator review, in workflow order.

    Appeal-stage proofs only count while the deal has an open appeal; once the appeal
    is resolved the proof stays as history and leaves the action queue.
    """
    stages = {str(p["stage"]) for p in proofs if p.get("verified_status") == "pending"}
    if not has_open_appeal:
        stages.discard("appeal")
    return sorted(stages, key=lambda s: (_STAGE_ORDER.index(s) if s in _STAGE_ORDER else len(_STAGE_ORDER), s))


@router.get("/mediator/queue")
def mediator_queue(
    limit: int = 60,
    principal: Principal = Depends(require_mediator),
    conn: psycopg.Connection = Depends(get_db),
):
    limit = min(max(limit, 1), 100)
    ids = conn.execute(
        """
        SELECT o.id,
               (SELECT COUNT(*) FROM order_proofs p WHERE p.order_id = o.id AND p.verified_status = 'pending') AS pending_count
        FROM orders o
        WHERE o.mediator_id = %s
        ORDER BY pending_count DESC, o.updated_at DESC
        LIMIT %s
        """,
        (principal.mediator_id, limit),
    ).fetchall()
    items = []
    for r in ids:
        detail = get_mediator_order_detail(conn, principal.mediator_id, r["id"])
        detail["pending_proof_count"] = int(r["pending_count"] or 0)
        has_open_appeal = any(a.get("status") in ("open", "under_review") for a in (detail.get("appeals") or []))
        detail["pending_stages"] = _pending_stages(detail.get("proofs") or [], has_open_appeal)
        items.append(detail)
    return {"queue": items}


@router.get("/mediator/proofs/{proof_id}/url")
def mediator_proof_url(
    proof_id: UUID,
    principal: Principal = Depends(require_mediator),
    conn: psycopg.Connection = Depends(get_db),
):
    row = conn.execute(
        "SELECT * FROM order_proofs WHERE id = %s AND mediator_id = %s",
        (proof_id, principal.mediator_id),
    ).fetchone()
    if not row:
        raise not_found("Proof")
    try:
        url = get_storage().presign_get(row["object_key"], ttl=300)
    except StorageError as exc:
        raise api_error(503, "STORAGE_UNAVAILABLE", str(exc))
    return {"proof_id": proof_id, "preview_url": url, "expires_in": 300}
