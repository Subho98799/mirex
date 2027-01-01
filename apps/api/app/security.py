from __future__ import annotations

import hashlib
import hmac
import re
import secrets
import threading
import time
from collections import defaultdict, deque
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any, Literal
from uuid import UUID

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError
from fastapi import Response

from .config import get_settings

Role = Literal["buyer", "mediator_user", "platform_admin"]

_ph = PasswordHasher()
_PHONE_RE = re.compile(r"^\+[1-9]\d{7,14}$")
_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


# ---------------------------------------------------------------------------
# Passwords (Argon2id)
# ---------------------------------------------------------------------------

def hash_password(password: str) -> str:
    if not password or len(password) < 8:
        raise ValueError("Password must be at least 8 characters")
    return _ph.hash(password)


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return _ph.verify(password_hash, password)
    except (VerifyMismatchError, VerificationError, InvalidHashError):
        return False


# ---------------------------------------------------------------------------
# Phone + OTP
# ---------------------------------------------------------------------------

def normalize_phone_e164(raw: str) -> str:
    """Normalize Indian 10-digit / 91-prefixed / E.164 inputs to +E.164."""
    text = (raw or "").strip()
    digits = re.sub(r"\D", "", text)
    if text.startswith("+"):
        if 8 <= len(digits) <= 15 and digits[0] != "0":
            return "+" + digits
        raise ValueError("Invalid E.164 phone number")
    if len(digits) == 10 and digits[0] in "6789":
        return "+91" + digits
    if len(digits) == 11 and digits.startswith("0") and digits[1] in "6789":
        return "+91" + digits[1:]
    if len(digits) == 12 and digits.startswith("91") and digits[2] in "6789":
        return "+" + digits
    raise ValueError("Phone must be a valid Indian mobile number or E.164")


def is_valid_e164(phone: str) -> bool:
    return bool(_PHONE_RE.match(phone or ""))


def normalize_email(raw: str) -> str:
    """Trim + lowercase and validate a buyer email address."""
    email = (raw or "").strip().lower()
    if len(email) < 5 or len(email) > 320 or not _EMAIL_RE.match(email):
        raise ValueError("Enter a valid email address")
    local, _, domain = email.partition("@")
    if not local or not domain or domain.startswith(".") or domain.endswith(".") or ".." in domain:
        raise ValueError("Enter a valid email address")
    return email


def generate_otp() -> str:
    return f"{secrets.randbelow(1_000_000):06d}"


def hash_otp(code: str, phone_e164: str) -> str:
    settings = get_settings()
    msg = f"{phone_e164}:{code}".encode("utf-8")
    return hmac.new(settings.otp_pepper.encode("utf-8"), msg, hashlib.sha256).hexdigest()


def verify_otp(code: str, phone_e164: str, code_hash: str) -> bool:
    return hmac.compare_digest(hash_otp(code, phone_e164), code_hash or "")


# ---------------------------------------------------------------------------
# JWT sessions
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class Principal:
    sub: UUID
    role: Role
    buyer_id: UUID | None = None
    mediator_id: UUID | None = None
    mediator_user_id: UUID | None = None
    admin_id: UUID | None = None
    email: str | None = None
    display_name: str | None = None
    phone: str | None = None
    whatsapp_number: str | None = None
    user_role: str | None = None

    @property
    def actor_type(self) -> str:
        return self.role

    @property
    def actor_id(self) -> UUID:
        return self.sub

    @property
    def actor_key(self) -> str:
        return f"{self.role}:{self.sub}"


def create_access_token(claims: dict[str, Any], expires_minutes: int | None = None) -> str:
    settings = get_settings()
    now = datetime.now(timezone.utc)
    ttl = expires_minutes if expires_minutes is not None else settings.session_ttl_minutes
    payload: dict[str, Any] = {
        "typ": "access",
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(minutes=ttl)).timestamp()),
        "jti": secrets.token_urlsafe(16),
        **claims,
    }
    return jwt.encode(payload, settings.jwt_secret, algorithm=settings.jwt_algorithm)


def decode_access_token(token: str) -> dict[str, Any] | None:
    settings = get_settings()
    try:
        payload = jwt.decode(token, settings.jwt_secret, algorithms=[settings.jwt_algorithm])
    except jwt.PyJWTError:
        return None
    if payload.get("typ") != "access":
        return None
    return payload


def principal_from_claims(payload: dict[str, Any]) -> Principal | None:
    try:
        role = payload.get("role")
        if role not in ("buyer", "mediator_user", "platform_admin"):
            return None
        sub = UUID(str(payload["sub"]))

        def opt_uuid(key: str) -> UUID | None:
            value = payload.get(key)
            return UUID(str(value)) if value else None

        return Principal(
            sub=sub,
            role=role,
            buyer_id=opt_uuid("buyer_id"),
            mediator_id=opt_uuid("mediator_id"),
            mediator_user_id=opt_uuid("mediator_user_id"),
            admin_id=opt_uuid("admin_id"),
            email=payload.get("email"),
            display_name=payload.get("display_name"),
            phone=payload.get("phone"),
            whatsapp_number=payload.get("whatsapp_number"),
            user_role=payload.get("user_role"),
        )
    except (KeyError, ValueError, TypeError):
        return None


def cookie_samesite(secure: bool) -> str:
    # The web app (mirex.vfinite.com) and API (mirex.onrender.com) are different sites.
    # Cross-site fetches need SameSite=None with Secure; plain HTTP local dev keeps Lax.
    return "none" if secure else "lax"


def set_session_cookie(response: Response, token: str) -> None:
    settings = get_settings()
    response.set_cookie(
        key=settings.cookie_name,
        value=token,
        max_age=settings.session_ttl_minutes * 60,
        httponly=True,
        secure=settings.cookie_secure,
        samesite=cookie_samesite(settings.cookie_secure),
        path="/",
    )


def clear_session_cookie(response: Response) -> None:
    settings = get_settings()
    response.delete_cookie(
        key=settings.cookie_name,
        path="/",
        httponly=True,
        secure=settings.cookie_secure,
        samesite=cookie_samesite(settings.cookie_secure),
    )


# ---------------------------------------------------------------------------
# In-memory sliding-window limiter (per-process; OTP has DB-backed limits too)
# ---------------------------------------------------------------------------

class SlidingWindowLimiter:
    def __init__(self) -> None:
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def allow(self, key: str, limit: int, window_seconds: int) -> bool:
        now = time.monotonic()
        with self._lock:
            dq = self._hits[key]
            cutoff = now - window_seconds
            while dq and dq[0] <= cutoff:
                dq.popleft()
            if len(dq) >= limit:
                return False
            dq.append(now)
            return True

    def reset(self, key: str) -> None:
        with self._lock:
            self._hits.pop(key, None)


login_limiter = SlidingWindowLimiter()
otp_ip_limiter = SlidingWindowLimiter()
