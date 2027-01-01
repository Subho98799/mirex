from __future__ import annotations

import logging

from fastapi import FastAPI, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from .config import get_settings
from .db import connect
from .routers import (
    admin,
    appeals,
    auth,
    billing,
    campaigns,
    exports,
    followups,
    mediators,
    orders,
    proofs,
    sheet_imports,
)
from .state_machine import InvalidTransition

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("mirex.api")

settings = get_settings()

_DEV_ORIGIN_REGEX = (
    r"^https?://(?:localhost|127\.0\.0\.1|\[::1\]|"
    r"10\.\d{1,3}\.\d{1,3}\.\d{1,3}|"
    r"192\.168\.\d{1,3}\.\d{1,3}|"
    r"172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})(?::\d{1,5})?$"
)

app = FastAPI(
    title="MIREX API",
    version="1.0.0",
    description="Multi-mediator deal tracking, proof verification, sheet-to-portal payout reconciliation and unit-billed SaaS platform.",
    docs_url="/api/docs",
    openapi_url="/api/openapi.json",
)

@app.middleware("http")
async def catch_unhandled_errors(request: Request, call_next):
    # Runs inside CORSMiddleware so unexpected 500s still carry CORS headers
    # and the browser shows the real error message instead of a CORS block.
    try:
        return await call_next(request)
    except Exception:
        logger.exception("unhandled error on %s %s", request.method, request.url.path)
        return JSONResponse(
            status_code=500,
            content={
                "detail": {
                    "code": "INTERNAL_ERROR",
                    "message": "The Mirex API hit an internal error. Check the API logs.",
                }
            },
        )


app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.web_origins,
    allow_origin_regex=None if settings.is_production else _DEV_ORIGIN_REGEX,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Content-Disposition", "Idempotent-Replayed"],
    max_age=600,
)


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    return JSONResponse(
        status_code=422,
        content={
            "detail": {
                "code": "VALIDATION_ERROR",
                "message": "Request validation failed",
                "errors": jsonable_encoder(exc.errors()),
            }
        },
    )


@app.exception_handler(InvalidTransition)
async def invalid_transition_handler(request: Request, exc: InvalidTransition):
    return JSONResponse(
        status_code=409,
        content={"detail": {"code": "INVALID_TRANSITION", "message": str(exc)}},
    )


@app.get("/health", tags=["meta"], include_in_schema=False)
@app.get("/api/health", tags=["meta"])
def health():
    try:
        with connect() as conn:
            conn.execute("SELECT 1")
    except Exception as exc:  # pragma: no cover - exercised only when DB is down
        logger.exception("health check failed")
        return JSONResponse(status_code=503, content={"status": "error", "database": "unavailable", "detail": str(exc)})
    return {
        "status": "ok",
        "service": "mirex-api",
        "environment": settings.app_env,
        "database": "ok",
        "storage_backend": settings.storage_backend,
    }


@app.get("/", tags=["meta"])
def root():
    return {"service": "MIREX API", "docs": "/api/docs", "health": "/api/health"}


for r in (
    auth.router,
    mediators.router,
    campaigns.router,
    # Exports must be registered before /orders/{order_id} so "export.csv" is not parsed as a UUID.
    exports.router,
    orders.router,
    proofs.router,
    appeals.router,
    sheet_imports.router,
    billing.router,
    followups.router,
    admin.router,
):
    app.include_router(r)
