from __future__ import annotations

import hashlib
import json
from typing import Any, Callable

import psycopg
from fastapi.encoders import jsonable_encoder
from fastapi.responses import JSONResponse
from psycopg.types.json import Jsonb

from .errors import api_error
from .security import Principal

MAX_KEY_LEN = 128


def _request_hash(payload: Any) -> str:
    canonical = json.dumps(jsonable_encoder(payload), sort_keys=True, separators=(",", ":"), default=str)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def validate_idempotency_key(key: str) -> str:
    key = (key or "").strip()
    if not key or len(key) > MAX_KEY_LEN or any(ord(ch) < 33 or ord(ch) > 126 for ch in key):
        raise api_error(400, "INVALID_IDEMPOTENCY_KEY", "Idempotency-Key must be 1-128 printable ASCII characters")
    return key


def run_idempotent(
    conn: psycopg.Connection,
    principal: Principal,
    request,
    endpoint: str,
    payload: Any,
    action: Callable[[], tuple[int, Any]],
) -> JSONResponse:
    """Execute `action` at most once per (actor, endpoint, Idempotency-Key).

    The idempotency row is written in the same DB transaction as the action's
    mutations (get_db commits at request end), so retries can never double-apply.
    """
    raw_key = request.headers.get("idempotency-key") or request.headers.get("Idempotency-Key")
    if not raw_key:
        status, body = action()
        return JSONResponse(status_code=status, content=jsonable_encoder(body))

    key = validate_idempotency_key(raw_key)
    req_hash = _request_hash(payload)
    actor_key = principal.actor_key

    existing = conn.execute(
        """
        SELECT request_hash, status_code, response_json
        FROM idempotency_keys
        WHERE actor_key = %s AND endpoint = %s AND idempotency_key = %s
        """,
        (actor_key, endpoint, key),
    ).fetchone()
    if existing:
        if existing["request_hash"] != req_hash:
            raise api_error(409, "IDEMPOTENCY_KEY_REUSED", "Idempotency-Key was already used with a different payload")
        return JSONResponse(
            status_code=existing["status_code"],
            content=existing["response_json"],
            headers={"Idempotent-Replayed": "true"},
        )

    status, body = action()
    encoded = jsonable_encoder(body)
    inserted = conn.execute(
        """
        INSERT INTO idempotency_keys (actor_key, endpoint, idempotency_key, request_hash, status_code, response_json)
        VALUES (%s, %s, %s, %s, %s, %s)
        ON CONFLICT (actor_key, endpoint, idempotency_key) DO NOTHING
        RETURNING id
        """,
        (actor_key, endpoint, key, req_hash, status, Jsonb(encoded)),
    ).fetchone()
    if inserted is None:
        # Concurrent duplicate request won the race: replay its stored response.
        row = conn.execute(
            """
            SELECT request_hash, status_code, response_json
            FROM idempotency_keys
            WHERE actor_key = %s AND endpoint = %s AND idempotency_key = %s
            """,
            (actor_key, endpoint, key),
        ).fetchone()
        if row is None:
            raise api_error(409, "IDEMPOTENCY_CONFLICT", "Concurrent request could not be reconciled")
        if row["request_hash"] != req_hash:
            raise api_error(409, "IDEMPOTENCY_KEY_REUSED", "Idempotency-Key was already used with a different payload")
        return JSONResponse(status_code=row["status_code"], content=row["response_json"])
    return JSONResponse(status_code=status, content=encoded)


def require_version_or_idempotency(request, expected_version: int | None) -> None:
    """Order mutations must use optimistic concurrency or an Idempotency-Key."""
    has_key = bool(request.headers.get("idempotency-key"))
    if expected_version is None and not has_key:
        raise api_error(
            428,
            "PRECONDITION_REQUIRED",
            "Provide expected_version (optimistic lock) or an Idempotency-Key header",
        )
