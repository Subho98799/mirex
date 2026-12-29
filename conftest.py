from __future__ import annotations

import os
import shutil
import sys
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))
if str(REPO_ROOT / "apps" / "api") not in sys.path:
    sys.path.insert(0, str(REPO_ROOT / "apps" / "api"))

# Environment defaults MUST be set before importing app modules.
os.environ.setdefault("APP_ENV", "test")
os.environ.setdefault("OTP_DEV_MODE", "true")
os.environ.setdefault("STORAGE_BACKEND", "local")
os.environ.setdefault("LOCAL_STORAGE_DIR", ".data/test-objects")
os.environ.setdefault("API_PUBLIC_URL", "http://testserver")
os.environ.setdefault("WEB_ORIGIN", "http://localhost:3000")
os.environ.setdefault("JWT_SECRET", "test-jwt-secret-that-is-long-enough-for-tests-123456")
os.environ.setdefault("OTP_PEPPER", "test-otp-pepper-long-enough")
os.environ.setdefault("DATABASE_URL", "postgresql://postgres:@127.0.0.1:1/unused")
os.environ.setdefault("SEED_MEDIATOR_PASSWORD", "Mediator#12345")
os.environ.setdefault("SEED_ADMIN_PASSWORD", "Admin#12345")

# Auth providers under test: legacy SMS OTP stays enabled for existing tests; Email OTP and
# Google OAuth (guarded dev double) are exercised by tests/test_auth_modes.py.
os.environ.setdefault("AUTH_ENABLE_SMS_OTP", "true")
os.environ.setdefault("AUTH_ENABLE_EMAIL_OTP", "true")
os.environ.setdefault("AUTH_ENABLE_GOOGLE_OAUTH", "true")
os.environ.setdefault("AUTH_GOOGLE_DEV_MODE", "true")
os.environ.setdefault("AUTH_GOOGLE_DEV_EMAIL", "google-demo@mirex.test")
os.environ.setdefault("AUTH_GOOGLE_DEV_SUB", "test-google-sub-001")
os.environ.setdefault("AUTH_GOOGLE_DEV_NAME", "Google Demo Buyer")
os.environ.setdefault("GOOGLE_CLIENT_ID", "test-google-client-id")
os.environ.setdefault("GOOGLE_CLIENT_SECRET", "test-google-client-secret")
os.environ.setdefault("GOOGLE_REDIRECT_URI", "http://testserver/api/auth/buyer/google/callback")


@pytest.fixture(scope="session")
def database_url():
    """Start project-local embedded Postgres once per pytest session (unless TEST_DATABASE_URL is set)."""
    from app.config import get_settings
    from app.db import apply_migrations, connect

    external = os.environ.get("TEST_DATABASE_URL")
    server = None
    if external:
        uri = external
    else:
        from embedded_postgres import get_server

        pgdata = REPO_ROOT / ".pgdata" / "pytest"
        pgdata.parent.mkdir(parents=True, exist_ok=True)
        server = get_server(pgdata, cleanup_mode="stop")
        uri = server.get_uri()

    os.environ["DATABASE_URL"] = uri
    get_settings.cache_clear()

    storage_dir = REPO_ROOT / ".data" / "test-objects"
    if storage_dir.exists():
        shutil.rmtree(storage_dir, ignore_errors=True)
    storage_dir.mkdir(parents=True, exist_ok=True)

    with connect(uri) as conn:
        apply_migrations(conn)
        conn.commit()

    yield uri

    if server is not None:
        try:
            server._cleanup()
        except Exception:
            pass


@pytest.fixture(scope="session")
def _app(database_url):
    from app.main import app

    return app


@pytest.fixture()
def seeded(database_url, _app):
    """Fresh seeded database for every test."""
    from app.db import connect
    from app.security import login_limiter, otp_ip_limiter
    from infra.seed.seed_demo import seed

    with connect(database_url) as conn:
        summary = seed(conn, reset=True)

    login_limiter._hits.clear()
    otp_ip_limiter._hits.clear()
    return summary


@pytest.fixture()
def client(seeded, _app):
    from fastapi.testclient import TestClient

    with TestClient(_app) as c:
        yield c


@pytest.fixture()
def db(database_url, seeded):
    from app.db import connect

    with connect(database_url) as conn:
        yield conn
