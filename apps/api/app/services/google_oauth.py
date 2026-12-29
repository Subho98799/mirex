"""Google OAuth verification (ID token or authorization code exchange).

Production:
  - ID token: verified server-side with Google's JWKS via google-auth (signature, issuer,
    audience == GOOGLE_CLIENT_ID, expiry) and requires email_verified == true.
  - Code: exchanged server-side at Google's token endpoint using GOOGLE_CLIENT_SECRET,
    then the returned id_token is verified the same way.

Local/dev/test double:
  - Only when APP_ENV != production AND AUTH_GOOGLE_DEV_MODE=true, the literal credential
    "dev-mode-google" resolves to a server-configured fixed identity (AUTH_GOOGLE_DEV_EMAIL /
    AUTH_GOOGLE_DEV_SUB). Client-supplied email/user fields are never trusted.
  - Production config guard rejects AUTH_GOOGLE_DEV_MODE=true.
"""
from __future__ import annotations

import secrets
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from urllib.parse import urlencode

import httpx
import jwt

from ..config import get_settings
from ..security import normalize_email

GOOGLE_AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token"
GOOGLE_ISSUERS = frozenset({"accounts.google.com", "https://accounts.google.com"})
DEV_GOOGLE_CREDENTIAL = "dev-mode-google"
OAUTH_STATE_COOKIE = "mirex_oauth_state"
OAUTH_STATE_TTL_MINUTES = 10


class GoogleAuthError(RuntimeError):
    pass


@dataclass(frozen=True)
class GoogleIdentity:
    sub: str
    email: str
    name: str | None
    picture: str | None
    email_verified: bool


def _dev_identity() -> GoogleIdentity:
    settings = get_settings()
    try:
        email = normalize_email(settings.auth_google_dev_email)
    except ValueError as exc:
        raise GoogleAuthError("AUTH_GOOGLE_DEV_EMAIL is not a valid email") from exc
    sub = (settings.auth_google_dev_sub or "").strip()
    if not sub:
        raise GoogleAuthError("AUTH_GOOGLE_DEV_SUB is empty")
    return GoogleIdentity(
        sub=sub,
        email=email,
        name=(settings.auth_google_dev_name or "").strip() or None,
        picture=None,
        email_verified=True,
    )


def verify_google_id_token(id_token: str) -> GoogleIdentity:
    settings = get_settings()
    token = (id_token or "").strip()
    if not token:
        raise GoogleAuthError("Missing Google credential")
    if settings.auth_google_dev_mode and not settings.is_production and token == DEV_GOOGLE_CREDENTIAL:
        return _dev_identity()
    if not settings.google_client_id:
        raise GoogleAuthError("Google OAuth is not configured")

    try:
        from google.auth.transport.requests import Request as GoogleRequest
        from google.oauth2 import id_token as google_id_token
    except ImportError as exc:  # pragma: no cover - dependency is pinned in pyproject
        raise GoogleAuthError("google-auth is not installed on this server") from exc

    try:
        claims = google_id_token.verify_oauth2_token(token, GoogleRequest(), settings.google_client_id)
    except Exception as exc:
        raise GoogleAuthError("Invalid Google ID token") from exc

    if claims.get("iss") not in GOOGLE_ISSUERS:
        raise GoogleAuthError("Unexpected Google token issuer")
    email_verified = claims.get("email_verified")
    if not (email_verified is True or str(email_verified).lower() == "true"):
        raise GoogleAuthError("Google account email is not verified")
    raw_email = claims.get("email")
    if not isinstance(raw_email, str) or not raw_email:
        raise GoogleAuthError("Google token did not include an email")
    try:
        email = normalize_email(raw_email)
    except ValueError as exc:
        raise GoogleAuthError("Google token email is invalid") from exc
    sub = claims.get("sub")
    if not isinstance(sub, str) or not sub.strip():
        raise GoogleAuthError("Google token did not include a subject")
    name = claims.get("name") if isinstance(claims.get("name"), str) else None
    picture = claims.get("picture") if isinstance(claims.get("picture"), str) else None
    return GoogleIdentity(sub=sub.strip(), email=email, name=name, picture=picture, email_verified=True)


def exchange_google_code(code: str) -> str:
    """Exchange an OAuth authorization code server-side and return the verified id_token."""
    settings = get_settings()
    value = (code or "").strip()
    if not value:
        raise GoogleAuthError("Missing Google authorization code")
    if settings.auth_google_dev_mode and not settings.is_production and value == DEV_GOOGLE_CREDENTIAL:
        return DEV_GOOGLE_CREDENTIAL
    if not (settings.google_client_id and settings.google_client_secret and settings.google_redirect_uri):
        raise GoogleAuthError("Google OAuth is not configured")
    try:
        resp = httpx.post(
            GOOGLE_TOKEN_ENDPOINT,
            data={
                "code": value,
                "client_id": settings.google_client_id,
                "client_secret": settings.google_client_secret,
                "redirect_uri": settings.google_redirect_uri,
                "grant_type": "authorization_code",
            },
            timeout=10.0,
        )
        resp.raise_for_status()
        payload = resp.json()
    except (httpx.HTTPError, ValueError) as exc:
        raise GoogleAuthError("Google token exchange failed") from exc
    id_token = payload.get("id_token") if isinstance(payload, dict) else None
    if not isinstance(id_token, str) or not id_token:
        raise GoogleAuthError("Google did not return an ID token")
    return id_token


def resolve_google_identity(*, credential: str | None = None, code: str | None = None) -> GoogleIdentity:
    if credential:
        return verify_google_id_token(credential)
    if code:
        return verify_google_id_token(exchange_google_code(code))
    raise GoogleAuthError("Provide a Google credential or authorization code")


def create_oauth_state(next_path: str | None = None) -> str:
    settings = get_settings()
    safe_next = next_path if isinstance(next_path, str) and next_path.startswith("/") and not next_path.startswith("//") else "/deals"
    now = datetime.now(timezone.utc)
    payload = {
        "typ": "oauth_state",
        "nonce": secrets.token_urlsafe(16),
        "next": safe_next,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(minutes=OAUTH_STATE_TTL_MINUTES)).timestamp()),
    }
    return jwt.encode(payload, settings.jwt_secret, algorithm=settings.jwt_algorithm)


def verify_oauth_state(state: str | None) -> dict:
    settings = get_settings()
    if not state:
        raise GoogleAuthError("Missing OAuth state")
    try:
        payload = jwt.decode(state, settings.jwt_secret, algorithms=[settings.jwt_algorithm])
    except jwt.PyJWTError as exc:
        raise GoogleAuthError("Invalid or expired OAuth state") from exc
    if payload.get("typ") != "oauth_state":
        raise GoogleAuthError("Invalid OAuth state")
    nxt = payload.get("next") or "/deals"
    if not isinstance(nxt, str) or not nxt.startswith("/") or nxt.startswith("//"):
        nxt = "/deals"
    return {"next": nxt, "nonce": payload.get("nonce")}


def build_google_auth_url(state: str) -> str:
    settings = get_settings()
    if not settings.google_client_id or not settings.google_redirect_uri:
        raise GoogleAuthError("Google OAuth is not configured")
    query = urlencode(
        {
            "client_id": settings.google_client_id,
            "redirect_uri": settings.google_redirect_uri,
            "response_type": "code",
            "scope": "openid email profile",
            "state": state,
            "access_type": "online",
            "prompt": "select_account",
        }
    )
    return f"{GOOGLE_AUTH_ENDPOINT}?{query}"
