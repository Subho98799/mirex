from __future__ import annotations

import psycopg
from fastapi import APIRouter, Depends

from ..db import get_db
from ..security import Principal
from ..services.billing_service import get_billing_summary
from ..services.tenant_guard import mediator_permission

router = APIRouter(prefix="/api/mediator/billing", tags=["billing"])


@router.get("/summary")
def billing_summary(
    principal: Principal = Depends(mediator_permission("billing.read")),
    conn: psycopg.Connection = Depends(get_db),
):
    return get_billing_summary(conn, principal.mediator_id)
