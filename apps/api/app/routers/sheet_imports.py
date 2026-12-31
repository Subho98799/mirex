from __future__ import annotations

import csv
import io
from typing import Any
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field

from ..db import get_db
from ..errors import api_error, not_found
from ..idempotency import run_idempotent
from ..security import Principal
from ..services.sheet_sync_service import (
    apply_import,
    dry_run_import,
    get_import,
    list_imports,
)
from ..services.tenant_guard import (
    assert_mediator_unlocked,
    mediator_permission,
    write_audit,
)
from ..services.xlsx_reader import xlsx_bytes_to_rows

router = APIRouter(prefix="/api/mediator/imports", tags=["sheet_imports"])

MAX_UPLOAD_TEXT_BYTES = 1_000_000


class ApplyBody(BaseModel):
    force_override_row_ids: list[UUID] = Field(default_factory=list)


def _parse_uuid_opt(value: Any, field: str) -> UUID | None:
    if value is None or value == "":
        return None
    try:
        return UUID(str(value))
    except (ValueError, TypeError):
        raise api_error(422, "INVALID_UUID", f"{field} must be a valid UUID")


@router.post("/dry-run", status_code=201)
async def import_dry_run(
    request: Request,
    principal: Principal = Depends(mediator_permission("imports.write")),
    conn: psycopg.Connection = Depends(get_db),
):
    assert_mediator_unlocked(conn, principal.mediator_id, scope="hard")
    content_type = (request.headers.get("content-type") or "").lower()
    filename = "pasted-rows.csv"
    source_type = "csv"
    seller_id: UUID | None = None
    text: str

    if "multipart/form-data" in content_type or "application/x-www-form-urlencoded" in content_type:
        form = await request.form()
        upload = form.get("file")
        seller_id = _parse_uuid_opt(form.get("seller_id"), "seller_id")
        source_type = str(form.get("source_type") or "csv")
        if upload is not None and hasattr(upload, "read"):
            raw = await upload.read()
            filename = getattr(upload, "filename", None) or "upload.csv"
            if len(raw) > MAX_UPLOAD_TEXT_BYTES:
                raise api_error(413, "IMPORT_TOO_LARGE", "Import file exceeds 1 MB")
            is_xlsx = raw.startswith(b"PK") and (filename.lower().endswith(".xlsx") or not filename.lower().endswith((".csv", ".tsv", ".txt")))
            if is_xlsx:
                rows = xlsx_bytes_to_rows(raw)
                if not rows:
                    raise api_error(422, "EMPTY_IMPORT", "No rows were provided")
                buf = io.StringIO()
                csv.writer(buf).writerows(rows)
                text = buf.getvalue()
            else:
                try:
                    text = raw.decode("utf-8-sig")
                except UnicodeDecodeError:
                    raise api_error(422, "INVALID_ENCODING", "CSV file must be UTF-8 encoded")
        else:
            text = str(form.get("text") or form.get("rows_text") or "")
    elif "application/json" in content_type:
        try:
            payload = await request.json()
        except Exception:
            raise api_error(422, "INVALID_JSON", "Request body must be valid JSON")
        if not isinstance(payload, dict):
            raise api_error(422, "INVALID_JSON", "Request body must be a JSON object")
        text = str(payload.get("csv_text") or payload.get("rows_text") or payload.get("text") or "")
        filename = str(payload.get("filename") or "pasted-rows.csv")
        source_type = str(payload.get("source_type") or "csv")
        seller_id = _parse_uuid_opt(payload.get("seller_id"), "seller_id")
    else:
        raise api_error(415, "UNSUPPORTED_MEDIA_TYPE", "Send multipart/form-data with a file or application/json with rows_text")

    if len(text.encode("utf-8")) > MAX_UPLOAD_TEXT_BYTES:
        raise api_error(413, "IMPORT_TOO_LARGE", "Import text exceeds 1 MB")

    payload_key = {
        "filename": filename,
        "source_type": source_type,
        "seller_id": str(seller_id) if seller_id else None,
        "text_sha256": __import__("hashlib").sha256(text.encode("utf-8")).hexdigest(),
    }

    def action():
        result = dry_run_import(
            conn,
            principal,
            filename=filename,
            source_type=source_type,
            text=text,
            seller_id=seller_id,
        )
        return 201, result

    return run_idempotent(conn, principal, request, "POST /api/mediator/imports/dry-run", payload_key, action)


@router.post("/{import_id}/apply")
def import_apply(
    import_id: UUID,
    request: Request,
    body: ApplyBody | None = None,
    principal: Principal = Depends(mediator_permission("imports.write")),
    conn: psycopg.Connection = Depends(get_db),
):
    assert_mediator_unlocked(conn, principal.mediator_id, scope="hard")
    force_ids = list(body.force_override_row_ids) if body else []

    def action():
        result = apply_import(conn, principal, import_id, force_override_row_ids=force_ids)
        return 200, result

    return run_idempotent(
        conn,
        principal,
        request,
        f"POST /api/mediator/imports/{import_id}/apply",
        {"force_override_row_ids": [str(i) for i in force_ids]},
        action,
    )


@router.get("")
def imports_list(
    limit: int = 50,
    principal: Principal = Depends(mediator_permission("imports.write")),
    conn: psycopg.Connection = Depends(get_db),
):
    return {"imports": list_imports(conn, principal.mediator_id, limit=limit)}


@router.get("/{import_id}")
def import_detail(
    import_id: UUID,
    principal: Principal = Depends(mediator_permission("imports.write")),
    conn: psycopg.Connection = Depends(get_db),
):
    imp = get_import(conn, principal.mediator_id, import_id)
    return {"import": imp}
