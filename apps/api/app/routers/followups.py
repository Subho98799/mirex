from __future__ import annotations

import psycopg
from fastapi import APIRouter, Depends

from ..db import get_db
from ..errors import api_error
from ..security import Principal
from ..services.followup_service import list_followups, today_ist
from ..services.tenant_guard import mediator_permission

router = APIRouter(prefix="/api/mediator/followups", tags=["followups"])

BUCKETS = ("all", "due_today", "overdue", "missing_proof", "missing_upi")


@router.get("")
def get_followups(
    bucket: str = "all",
    principal: Principal = Depends(mediator_permission("followups.read")),
    conn: psycopg.Connection = Depends(get_db),
):
    if bucket not in BUCKETS:
        raise api_error(422, "INVALID_BUCKET", f"bucket must be one of {BUCKETS}")
    mediator = conn.execute("SELECT name FROM mediators WHERE id = %s", (principal.mediator_id,)).fetchone()
    items = list_followups(conn, principal.mediator_id, mediator_name=mediator["name"], bucket=bucket)
    return {"followups": items, "count": len(items), "bucket": bucket, "today": today_ist()}
