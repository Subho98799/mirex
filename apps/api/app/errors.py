from __future__ import annotations

from typing import Any

from fastapi import HTTPException


def api_error(status_code: int, code: str, message: str, **extra: Any) -> HTTPException:
    detail: dict[str, Any] = {"code": code, "message": message}
    if extra:
        detail.update(extra)
    return HTTPException(status_code=status_code, detail=detail)


def not_found(entity: str = "Resource") -> HTTPException:
    # Deliberately generic: never reveal whether a cross-tenant id exists.
    return api_error(404, "NOT_FOUND", f"{entity} not found")
