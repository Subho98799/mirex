from __future__ import annotations

import hmac
from datetime import datetime, timedelta, timezone
from typing import Any
from urllib.parse import quote

import psycopg
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, Field

from ..config import get_settings
from ..db import get_db
from ..errors import api_error
from ..security import (
    Principal,
    clear_session_cookie,
    cookie_samesite,
    create_access_token,
    generate_otp,
    hash_otp,
    hash_password,
    normalize_email,
    normalize_phone_e164,
    set_session_cookie,
    verify_otp,
    verify_password,
)
from ..services.email_service import EmailDeliveryError, email_otp_dev_mode, get_email_otp_sender
from ..services.google_oauth import (
    OAUTH_STATE_COOKIE,
    GoogleAuthError,
    build_google_auth_url,
    create_oauth_state,
    resolve_google_identity,
    verify_oauth_state,
)
from ..services.rate_limit import (
    client_ip,
    hit as rate_hit,
    prune as prune_rate_limits,
    reset as reset_rate_limit,
)
from ..services.sms_service import get_otp_sender
from ..services.tenant_guard import get_principal, require_buyer, write_audit

router = APIRouter(prefix="/api/auth", tags=["auth"])


def _consume_rate_limit(
    conn: psycopg.Connection,
    key: str,
    limit: int,
    window_seconds: int,
    code: str,
    message: str,
) -> None:
    """Record a rate-limit hit in Postgres and fail with retry timing when over the cap.

    The hit is committed immediately so a raised 429 (or a later error) does not roll it back.
    """
    prune_rate_limits(conn)
    allowed, retry_after = rate_hit(conn, key, limit, window_seconds)
    conn.commit()
    if not allowed:
        raise api_error(429, code, message, retry_after_seconds=retry_after)


class OtpRequestBody(BaseModel):
    phone: str = Field(min_length=6, max_length=32)


class OtpVerifyBody(BaseModel):
    phone: str = Field(min_length=6, max_length=32)
    code: str = Field(min_length=4, max_length=10)
    display_name: str | None = Field(default=None, max_length=120)


class EmailOtpRequestBody(BaseModel):
    email: str = Field(min_length=5, max_length=320)


class EmailOtpVerifyBody(BaseModel):
    email: str = Field(min_length=5, max_length=320)
    code: str = Field(min_length=4, max_length=10)
    display_name: str | None = Field(default=None, max_length=120)


class GoogleLoginBody(BaseModel):
    credential: str | None = Field(default=None, max_length=8192)
    code: str | None = Field(default=None, max_length=4096)
    state: str | None = Field(default=None, max_length=4096)


class BuyerProfileBody(BaseModel):
    display_name: str | None = Field(default=None, max_length=120)
    whatsapp_number: str | None = Field(default=None, max_length=32)


class StaffLoginBody(BaseModel):
    email: str = Field(min_length=3, max_length=320)
    password: str = Field(min_length=1, max_length=256)


def _principal_payload(p: Principal) -> dict:
    return {
        "id": str(p.sub),
        "role": p.role,
        "buyer_id": str(p.buyer_id) if p.buyer_id else None,
        "mediator_id": str(p.mediator_id) if p.mediator_id else None,
        "mediator_user_id": str(p.mediator_user_id) if p.mediator_user_id else None,
        "admin_id": str(p.admin_id) if p.admin_id else None,
        "email": p.email,
        "display_name": p.display_name,
        "phone": p.phone,
        "whatsapp_number": p.whatsapp_number,
        "user_role": p.user_role,
    }


def _buyer_payload(buyer: dict) -> dict:
    return {
        "id": str(buyer["id"]),
        "email": buyer["email"],
        "phone_e164": buyer["phone_e164"],
        "whatsapp_number": buyer["whatsapp_number"],
        "display_name": buyer["display_name"],
    }


def _buyer_session_parts(buyer: dict) -> tuple[str, dict]:
    principal = Principal(
        sub=buyer["id"],
        role="buyer",
        buyer_id=buyer["id"],
        display_name=buyer["display_name"],
        phone=buyer["phone_e164"],
        whatsapp_number=buyer["whatsapp_number"],
        email=buyer["email"],
    )
    token = create_access_token(
        {
            "sub": str(buyer["id"]),
            "role": "buyer",
            "buyer_id": str(buyer["id"]),
            "email": buyer["email"],
            "phone": buyer["phone_e164"],
            "whatsapp_number": buyer["whatsapp_number"],
            "display_name": buyer["display_name"],
        }
    )
    payload = {
        "access_token": token,
        "token_type": "bearer",
        "principal": _principal_payload(principal),
        "buyer": _buyer_payload(buyer),
    }
    return token, payload


def _issue_buyer_session(buyer: dict, response: Response, extra: dict | None = None) -> dict:
    token, payload = _buyer_session_parts(buyer)
    set_session_cookie(response, token)
    if extra:
        payload.update(extra)
    return payload


def _upsert_buyer_by_email(
    conn: psycopg.Connection,
    *,
    email: str,
    display_name: str | None = None,
    google_sub: str | None = None,
    google_name: str | None = None,
) -> dict:
    """Match or create a buyer strictly by verified email / Google subject.

    Uses a transaction-scoped advisory lock on the normalized email so concurrent
    first-time Google/email logins cannot create duplicate buyers.
    """
    conn.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (f"buyer-email:{email}",))
    by_sub = conn.execute("SELECT * FROM buyers WHERE google_sub = %s", (google_sub,)).fetchone() if google_sub else None
    by_email = conn.execute("SELECT * FROM buyers WHERE lower(email) = %s", (email,)).fetchone()
    if by_sub and by_email and by_sub["id"] != by_email["id"]:
        raise api_error(409, "GOOGLE_ACCOUNT_MISMATCH", "This Google account conflicts with an existing buyer email")
    existing = by_sub or by_email
    name = (display_name or google_name or "").strip() or None
    if existing:
        if google_sub and existing["google_sub"] and existing["google_sub"] != google_sub:
            raise api_error(409, "GOOGLE_ACCOUNT_MISMATCH", "This email is already linked to a different Google account")
        return conn.execute(
            """
            UPDATE buyers
            SET email = COALESCE(email, %s),
                display_name = COALESCE(%s, display_name),
                google_sub = COALESCE(google_sub, %s)
            WHERE id = %s
            RETURNING *
            """,
            (email, name, google_sub, existing["id"]),
        ).fetchone()
    return conn.execute(
        """
        INSERT INTO buyers (email, display_name, google_sub, phone_e164, whatsapp_number)
        VALUES (%s, %s, %s, NULL, NULL)
        RETURNING *
        """,
        (email, name, google_sub),
    ).fetchone()


# ---------------------------------------------------------------------------
# Public auth configuration (no secrets)
# ---------------------------------------------------------------------------

@router.get("/config")
def auth_config():
    settings = get_settings()
    dev_active = bool(settings.auth_google_dev_mode and not settings.is_production)
    google_enabled = bool(settings.auth_enable_google_oauth)
    google_configured = bool(settings.google_client_id) or dev_active
    return {
        "google_oauth_enabled": google_enabled,
        "google_oauth_configured": google_configured,
        "google_client_id": settings.google_client_id if google_enabled else "",
        "google_redirect_uri": settings.google_redirect_uri if google_enabled else "",
        "google_dev_mode": dev_active,
        "google_dev_email": settings.auth_google_dev_email if dev_active else None,
        "email_otp_enabled": bool(settings.auth_enable_email_otp),
        "sms_otp_enabled": bool(settings.auth_enable_sms_otp),
        "otp_dev_mode": bool(settings.otp_dev_mode and not settings.is_production),
    }


# ---------------------------------------------------------------------------
# Phone / SMS OTP (existing engine, dormant unless AUTH_ENABLE_SMS_OTP=true)
# ---------------------------------------------------------------------------

def _require_sms_otp_enabled() -> None:
    if not get_settings().auth_enable_sms_otp:
        raise api_error(
            503,
            "SMS_OTP_DISABLED",
            "Phone/SMS OTP sign-in is disabled. Use Google or Email OTP instead.",
        )


@router.post("/buyer/otp/request")
def request_buyer_otp(body: OtpRequestBody, request: Request, conn: psycopg.Connection = Depends(get_db)):
    _require_sms_otp_enabled()
    settings = get_settings()
    try:
        phone = normalize_phone_e164(body.phone)
    except ValueError as exc:
        raise api_error(422, "INVALID_PHONE", str(exc))
    caller_ip = client_ip(request)
    _consume_rate_limit(
        conn,
        f"otp-ip:{caller_ip}",
        settings.otp_ip_request_limit_per_15min,
        900,
        "RATE_LIMITED",
        "Too many OTP requests from this address. Try again later.",
    )

    recent = conn.execute(
        """
        SELECT COUNT(*)::int AS cnt FROM otp_challenges
        WHERE channel = 'sms' AND phone_e164 = %s AND created_at > now() - interval '15 minutes'
        """,
        (phone,),
    ).fetchone()
    if int(recent["cnt"]) >= settings.otp_rate_limit_per_15min:
        retry_after = _window_retry_after(conn, "phone_e164", phone, 900)
        raise api_error(
            429,
            "OTP_RATE_LIMITED",
            "Too many OTP requests for this phone number. Try again later.",
            retry_after_seconds=retry_after,
        )

    code = generate_otp()
    expires_at = datetime.now(timezone.utc) + timedelta(minutes=settings.otp_ttl_minutes)
    conn.execute(
        "INSERT INTO otp_challenges (channel, phone_e164, code_hash, expires_at) VALUES ('sms', %s, %s, %s)",
        (phone, hash_otp(code, phone), expires_at),
    )
    get_otp_sender().send_otp(phone, code)
    payload = {
        "ok": True,
        "phone_e164": phone,
        "channel": "sms",
        "expires_in_seconds": settings.otp_ttl_minutes * 60,
    }
    if settings.otp_dev_mode and not settings.is_production:
        payload["dev_otp"] = code
    return payload


@router.post("/buyer/otp/verify")
def verify_buyer_otp(body: OtpVerifyBody, request: Request, response: Response, conn: psycopg.Connection = Depends(get_db)):
    _require_sms_otp_enabled()
    settings = get_settings()
    try:
        phone = normalize_phone_e164(body.phone)
    except ValueError as exc:
        raise api_error(422, "INVALID_PHONE", str(exc))
    _consume_rate_limit(
        conn,
        f"otp-verify-ip:{client_ip(request)}",
        settings.otp_ip_verify_limit_per_15min,
        900,
        "RATE_LIMITED",
        "Too many OTP verification attempts from this address. Try again later.",
    )

    challenge = conn.execute(
        """
        SELECT * FROM otp_challenges
        WHERE channel = 'sms' AND phone_e164 = %s AND consumed_at IS NULL
        ORDER BY created_at DESC
        LIMIT 1
        FOR UPDATE
        """,
        (phone,),
    ).fetchone()
    if not challenge:
        raise api_error(401, "OTP_NOT_FOUND", "Request a new OTP")
    if challenge["expires_at"] <= datetime.now(timezone.utc):
        raise api_error(401, "OTP_EXPIRED", "OTP has expired; request a new one")
    if int(challenge["attempts"]) >= settings.otp_max_attempts:
        raise api_error(429, "OTP_ATTEMPTS_EXCEEDED", "Too many incorrect attempts; request a new OTP")

    if not verify_otp(body.code.strip(), phone, challenge["code_hash"]):
        new_attempts = int(challenge["attempts"]) + 1
        conn.execute(
            "UPDATE otp_challenges SET attempts = %s WHERE id = %s",
            (new_attempts, challenge["id"]),
        )
        conn.commit()
        raise api_error(401, "INVALID_OTP", "Incorrect OTP")

    conn.execute("UPDATE otp_challenges SET consumed_at = now() WHERE id = %s", (challenge["id"],))
    buyer = conn.execute(
        """
        INSERT INTO buyers (phone_e164, display_name)
        VALUES (%s, %s)
        ON CONFLICT (phone_e164) DO UPDATE
        SET display_name = COALESCE(EXCLUDED.display_name, buyers.display_name)
        RETURNING *
        """,
        (phone, (body.display_name or "").strip() or None),
    ).fetchone()
    return _issue_buyer_session(buyer, response)


# ---------------------------------------------------------------------------
# Email OTP (Hostinger SMTP; primary ₹0 fallback)
# ---------------------------------------------------------------------------

def _require_email_otp_enabled() -> None:
    if not get_settings().auth_enable_email_otp:
        raise api_error(503, "EMAIL_OTP_DISABLED", "Email OTP sign-in is disabled on this server.")


def _window_retry_after(conn: psycopg.Connection, column: str, value: str, window_seconds: int) -> int:
    """Seconds until the oldest matching OTP challenge leaves the sliding window."""
    assert column in ("email", "phone_e164")
    row = conn.execute(
        f"""
        SELECT CEIL(EXTRACT(EPOCH FROM (MIN(created_at) + make_interval(secs => %s) - now())))::int AS retry_after
        FROM otp_challenges
        WHERE {column} = %s
          AND created_at > now() - make_interval(secs => %s)
        """,
        (window_seconds, value, window_seconds),
    ).fetchone()
    return max(1, int((row or {}).get("retry_after") or 1))


def _email_otp_send_state(conn: psycopg.Connection, email: str, settings) -> dict:
    cooldown = settings.otp_email_resend_cooldown_seconds
    row = conn.execute(
        """
        SELECT
            (SELECT CEIL(EXTRACT(EPOCH FROM (created_at + make_interval(secs => %s) - now())))::int
             FROM otp_challenges
             WHERE channel = 'email' AND email = %s AND created_at > now() - make_interval(secs => %s)
             ORDER BY created_at DESC LIMIT 1) AS cooldown_wait,
            (SELECT COUNT(*)::int FROM otp_challenges
             WHERE channel = 'email' AND email = %s AND created_at > now() - interval '15 minutes') AS recent_count,
            (SELECT COUNT(*)::int FROM otp_challenges
             WHERE channel = 'email' AND email = %s AND created_at > now() - interval '24 hours') AS day_count
        """,
        (cooldown, email, cooldown, email, email),
    ).fetchone()
    return dict(row or {})

@router.post("/buyer/email-otp/request")
def request_buyer_email_otp(body: EmailOtpRequestBody, request: Request, conn: psycopg.Connection = Depends(get_db)):
    _require_email_otp_enabled()
    settings = get_settings()
    try:
        email = normalize_email(body.email)
    except ValueError as exc:
        raise api_error(422, "INVALID_EMAIL", str(exc))
    _consume_rate_limit(
        conn,
        f"email-otp-ip:{client_ip(request)}",
        settings.otp_ip_request_limit_per_15min,
        900,
        "RATE_LIMITED",
        "Too many OTP requests from this address. Try again later.",
    )

    state = _email_otp_send_state(conn, email, settings)
    if int(state.get("recent_count") or 0) >= settings.otp_email_rate_limit_per_15min:
        retry_after = _window_retry_after(conn, "email", email, 900)
        raise api_error(
            429,
            "OTP_RATE_LIMITED",
            "Too many codes requested for this email. Try again later.",
            retry_after_seconds=retry_after,
        )
    if int(state.get("day_count") or 0) >= settings.otp_email_daily_limit:
        retry_after = _window_retry_after(conn, "email", email, 86_400)
        raise api_error(
            429,
            "OTP_RATE_LIMITED",
            "Daily limit reached for this email. Try again tomorrow.",
            retry_after_seconds=retry_after,
        )
    cooldown_wait = int(state.get("cooldown_wait") or 0)
    if cooldown_wait > 0:
        raise api_error(
            429,
            "OTP_RESEND_COOLDOWN",
            f"Please wait {cooldown_wait} seconds before requesting another code.",
            retry_after_seconds=cooldown_wait,
        )

    code = generate_otp()
    expires_at = datetime.now(timezone.utc) + timedelta(minutes=settings.otp_ttl_minutes)
    inserted = conn.execute(
        "INSERT INTO otp_challenges (channel, email, code_hash, expires_at) VALUES ('email', %s, %s, %s) RETURNING id",
        (email, hash_otp(code, email), expires_at),
    ).fetchone()
    try:
        get_email_otp_sender().send_otp(email, code)
    except EmailDeliveryError as exc:
        # Do not lock the user out of a resend when the email never went out.
        conn.execute("DELETE FROM otp_challenges WHERE id = %s", (inserted["id"],))
        conn.commit()
        raise api_error(502, "EMAIL_DELIVERY_FAILED", "Could not send OTP email; please retry") from exc
    payload = {
        "ok": True,
        "email": email,
        "channel": "email",
        "expires_in_seconds": settings.otp_ttl_minutes * 60,
        "resend_cooldown_seconds": settings.otp_email_resend_cooldown_seconds,
    }
    if email_otp_dev_mode():
        payload["dev_otp"] = code
    return payload


@router.post("/buyer/email-otp/verify")
def verify_buyer_email_otp(
    body: EmailOtpVerifyBody,
    request: Request,
    response: Response,
    conn: psycopg.Connection = Depends(get_db),
):
    _require_email_otp_enabled()
    settings = get_settings()
    try:
        email = normalize_email(body.email)
    except ValueError as exc:
        raise api_error(422, "INVALID_EMAIL", str(exc))
    _consume_rate_limit(
        conn,
        f"email-otp-verify-ip:{client_ip(request)}",
        settings.otp_ip_verify_limit_per_15min,
        900,
        "RATE_LIMITED",
        "Too many OTP verification attempts from this address. Try again later.",
    )

    challenge = conn.execute(
        """
        SELECT * FROM otp_challenges
        WHERE channel = 'email' AND email = %s AND consumed_at IS NULL
        ORDER BY created_at DESC
        LIMIT 1
        FOR UPDATE
        """,
        (email,),
    ).fetchone()
    if not challenge:
        raise api_error(401, "OTP_NOT_FOUND", "Request a new OTP")
    if challenge["expires_at"] <= datetime.now(timezone.utc):
        raise api_error(401, "OTP_EXPIRED", "OTP has expired; request a new one")
    if int(challenge["attempts"]) >= settings.otp_max_attempts:
        raise api_error(429, "OTP_ATTEMPTS_EXCEEDED", "Too many incorrect attempts; request a new OTP")

    if not verify_otp(body.code.strip(), email, challenge["code_hash"]):
        new_attempts = int(challenge["attempts"]) + 1
        conn.execute(
            "UPDATE otp_challenges SET attempts = %s WHERE id = %s",
            (new_attempts, challenge["id"]),
        )
        conn.commit()
        raise api_error(401, "INVALID_OTP", "Incorrect OTP")

    conn.execute("UPDATE otp_challenges SET consumed_at = now() WHERE id = %s", (challenge["id"],))
    buyer = _upsert_buyer_by_email(conn, email=email, display_name=body.display_name)
    return _issue_buyer_session(buyer, response)


# ---------------------------------------------------------------------------
# Google OAuth (primary)
# ---------------------------------------------------------------------------

def _require_google_enabled() -> None:
    if not get_settings().auth_enable_google_oauth:
        raise api_error(503, "GOOGLE_OAUTH_DISABLED", "Google sign-in is disabled on this server.")


@router.get("/google/start")
def google_start(next: str | None = None):
    settings = get_settings()
    _require_google_enabled()
    web_origin = settings.web_origins[0] if settings.web_origins else settings.web_origin.rstrip("/")
    if settings.auth_google_dev_mode and not settings.is_production:
        # Dev double is completed by the login button's POST; keep this endpoint harmless.
        return RedirectResponse(url=f"{web_origin}/login?google_dev=1", status_code=302)
    try:
        state = create_oauth_state(next)
        auth_url = build_google_auth_url(state)
    except GoogleAuthError as exc:
        raise api_error(503, "GOOGLE_OAUTH_NOT_CONFIGURED", str(exc))
    resp = RedirectResponse(url=auth_url, status_code=302)
    resp.set_cookie(
        OAUTH_STATE_COOKIE,
        state,
        max_age=600,
        httponly=True,
        secure=settings.cookie_secure,
        samesite=cookie_samesite(settings.cookie_secure),
        path="/",
    )
    return resp


def _safe_web_redirect(path: str) -> str:
    settings = get_settings()
    origin = settings.web_origins[0] if settings.web_origins else settings.web_origin.rstrip("/")
    safe = path if isinstance(path, str) and path.startswith("/") and not path.startswith("//") else "/deals"
    return f"{origin}{safe}"


@router.get("/buyer/google/callback")
def google_callback(
    request: Request,
    code: str | None = None,
    state: str | None = None,
    error: str | None = None,
    conn: psycopg.Connection = Depends(get_db),
):
    settings = get_settings()

    def fail(reason: str) -> RedirectResponse:
        return RedirectResponse(url=_safe_web_redirect(f"/login?error={quote(reason)}"), status_code=302)

    if error:
        return fail("google_denied")
    if not settings.auth_enable_google_oauth:
        return fail("google_disabled")
    cookie_state = request.cookies.get(OAUTH_STATE_COOKIE)
    if cookie_state and state and not hmac.compare_digest(cookie_state, state):
        return fail("google_state")
    try:
        state_claims = verify_oauth_state(state)
        identity = resolve_google_identity(code=code)
        buyer = _upsert_buyer_by_email(conn, email=identity.email, google_name=identity.name, google_sub=identity.sub)
    except GoogleAuthError:
        return fail("google_failed")
    except HTTPException:
        return fail("google_conflict")

    token, _ = _buyer_session_parts(buyer)
    conn.commit()
    resp = RedirectResponse(url=_safe_web_redirect(state_claims["next"]), status_code=302)
    resp.delete_cookie(OAUTH_STATE_COOKIE, path="/")
    set_session_cookie(resp, token)
    return resp


@router.post("/buyer/google")
def google_login(body: GoogleLoginBody, response: Response, conn: psycopg.Connection = Depends(get_db)):
    _require_google_enabled()
    if not body.credential and not body.code:
        raise api_error(422, "GOOGLE_CREDENTIAL_REQUIRED", "Provide a Google credential or authorization code")
    redirect_to: str | None = None
    if body.state:
        try:
            redirect_to = verify_oauth_state(body.state)["next"]
        except GoogleAuthError as exc:
            raise api_error(400, "GOOGLE_STATE_INVALID", str(exc))
    try:
        identity = resolve_google_identity(credential=body.credential, code=body.code)
        buyer = _upsert_buyer_by_email(conn, email=identity.email, google_name=identity.name, google_sub=identity.sub)
    except GoogleAuthError as exc:
        raise api_error(401, "GOOGLE_AUTH_FAILED", str(exc))
    extra = {"redirect_to": redirect_to} if redirect_to else None
    return _issue_buyer_session(buyer, response, extra)


# ---------------------------------------------------------------------------
# Buyer profile (optional WhatsApp number for mediator wa.me follow-ups)
# ---------------------------------------------------------------------------

@router.patch("/buyer/profile")
def update_buyer_profile(
    body: BuyerProfileBody,
    principal: Principal = Depends(require_buyer),
    conn: psycopg.Connection = Depends(get_db),
):
    whatsapp = principal.whatsapp_number
    if body.whatsapp_number is not None:
        raw = body.whatsapp_number.strip()
        if not raw:
            whatsapp = None
        else:
            try:
                whatsapp = normalize_phone_e164(raw)
            except ValueError as exc:
                raise api_error(422, "INVALID_PHONE", str(exc))
    display_name = principal.display_name
    if body.display_name is not None:
        display_name = body.display_name.strip() or None
    buyer = conn.execute(
        "UPDATE buyers SET display_name = %s, whatsapp_number = %s WHERE id = %s RETURNING *",
        (display_name, whatsapp, principal.buyer_id),
    ).fetchone()
    if not buyer:
        raise api_error(404, "NOT_FOUND", "Buyer not found")
    write_audit(
        conn,
        mediator_id=None,
        actor_type="buyer",
        actor_id=principal.buyer_id,
        entity_type="buyer",
        entity_id=principal.buyer_id,
        action="BUYER_PROFILE_UPDATED",
        source="portal",
        before={"display_name": principal.display_name, "whatsapp_number": principal.whatsapp_number},
        after={"display_name": buyer["display_name"], "whatsapp_number": buyer["whatsapp_number"]},
    )
    token, payload = _buyer_session_parts(buyer)
    return {"buyer": _buyer_payload(buyer), "principal": payload["principal"], "access_token": token, "token_type": "bearer"}


# ---------------------------------------------------------------------------
# Staff login / logout / me
# ---------------------------------------------------------------------------

_DEMO_STAFF_EMAIL_DOMAINS = (".test",)


def _is_demo_staff_login(settings: Any, email: str, password: str) -> bool:
    """Block known demo/seed staff accounts in production as a safety backstop."""
    if not settings.is_production:
        return False
    normalized = email.strip().lower()
    if any(normalized.endswith(domain) for domain in _DEMO_STAFF_EMAIL_DOMAINS):
        return True
    return password in {settings.seed_admin_password, settings.seed_mediator_password}


def _staff_login(
    conn: psycopg.Connection,
    request: Request,
    response: Response,
    body: StaffLoginBody,
    *,
    kind: str,
) -> dict:
    settings = get_settings()
    email = body.email.strip().lower()
    limiter_key = f"login:{kind}:{client_ip(request)}:{email}"
    _consume_rate_limit(
        conn,
        limiter_key,
        30,
        900,
        "RATE_LIMITED",
        "Too many login attempts. Try again later.",
    )

    if kind == "mediator":
        row = conn.execute(
            """
            SELECT mu.*, m.name AS mediator_name, m.status AS mediator_status, m.lock_state,
                   m.rate_paise_per_deal, m.billing_grace_days, m.invite_code
            FROM mediator_users mu
            JOIN mediators m ON m.id = mu.mediator_id
            WHERE lower(mu.email) = %s
            """,
            (email,),
        ).fetchone()
    else:
        row = conn.execute("SELECT * FROM platform_admins WHERE lower(email) = %s", (email,)).fetchone()

    if _is_demo_staff_login(settings, email, body.password):
        raise api_error(401, "INVALID_CREDENTIALS", "Invalid email or password")
    if not row or not verify_password(body.password, row["password_hash"]):
        raise api_error(401, "INVALID_CREDENTIALS", "Invalid email or password")
    if kind == "mediator":
        if not row["is_active"]:
            raise api_error(403, "ACCOUNT_INACTIVE", "Account is inactive")
        if row["mediator_status"] != "active":
            raise api_error(403, "MEDIATOR_SUSPENDED", "Mediator workspace is suspended")
        principal = Principal(
            sub=row["id"],
            role="mediator_user",
            mediator_id=row["mediator_id"],
            mediator_user_id=row["id"],
            email=row["email"],
            display_name=row["mediator_name"],
            user_role=row["role"],
        )
        token = create_access_token(
            {
                "sub": str(row["id"]),
                "role": "mediator_user",
                "mediator_id": str(row["mediator_id"]),
                "mediator_user_id": str(row["id"]),
                "email": row["email"],
                "display_name": row["mediator_name"],
                "user_role": row["role"],
            }
        )
        extra = {
            "mediator": {
                "id": row["mediator_id"],
                "name": row["mediator_name"],
                "invite_code": row["invite_code"],
                "rate_paise_per_deal": row["rate_paise_per_deal"],
                "billing_grace_days": row["billing_grace_days"],
                "lock_state": row["lock_state"],
            }
        }
    else:
        principal = Principal(
            sub=row["id"],
            role="platform_admin",
            admin_id=row["id"],
            email=row["email"],
            display_name="Platform Admin",
        )
        token = create_access_token(
            {
                "sub": str(row["id"]),
                "role": "platform_admin",
                "admin_id": str(row["id"]),
                "email": row["email"],
                "display_name": "Platform Admin",
            }
        )
        extra = {}

    reset_rate_limit(conn, limiter_key)
    conn.commit()
    set_session_cookie(response, token)
    return {
        "access_token": token,
        "token_type": "bearer",
        "principal": _principal_payload(principal),
        **extra,
    }


@router.post("/mediator/login")
def mediator_login(body: StaffLoginBody, request: Request, response: Response, conn: psycopg.Connection = Depends(get_db)):
    return _staff_login(conn, request, response, body, kind="mediator")


@router.post("/admin/login")
def admin_login(body: StaffLoginBody, request: Request, response: Response, conn: psycopg.Connection = Depends(get_db)):
    return _staff_login(conn, request, response, body, kind="admin")


@router.post("/logout")
def logout(response: Response):
    clear_session_cookie(response)
    return {"ok": True}


@router.get("/me")
def me(principal: Principal = Depends(get_principal), conn: psycopg.Connection = Depends(get_db)):
    data = _principal_payload(principal)
    if principal.role == "mediator_user" and principal.mediator_id:
        row = conn.execute(
            "SELECT name, invite_code, lock_state, rate_paise_per_deal, billing_grace_days FROM mediators WHERE id = %s",
            (principal.mediator_id,),
        ).fetchone()
        if row:
            data["mediator"] = dict(row)
    return data
