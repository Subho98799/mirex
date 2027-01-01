from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

_HERE = Path(__file__).resolve()
REPO_ROOT = _HERE.parents[3] if len(_HERE.parents) > 3 else _HERE.parents[1]

_DEV_JWT_SECRET = "change-me-dev-only-secret-change-me-dev-only-secret"
_DEV_OTP_PEPPER = "change-me-dev-only-otp-pepper"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(
            str(REPO_ROOT / "apps" / "api" / ".env"),
            str(REPO_ROOT / ".env"),
            str(REPO_ROOT / ".env.local"),
        ),
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    app_env: Literal["development", "test", "production"] = "development"
    api_host: str = "127.0.0.1"
    api_port: int = 8000
    api_public_url: str = "http://localhost:8000"
    web_origin: str = "http://localhost:3000"
    database_url: str = "postgresql://postgres:@127.0.0.1:5432/mirex"

    jwt_secret: str = _DEV_JWT_SECRET
    jwt_algorithm: str = "HS256"
    session_ttl_minutes: int = 720
    cookie_name: str = "mirex_session"
    cookie_secure: bool = False

    otp_pepper: str = _DEV_OTP_PEPPER
    otp_ttl_minutes: int = 10
    otp_max_attempts: int = 5
    otp_dev_mode: bool = True
    otp_rate_limit_per_15min: int = 5
    # Email OTP request limits: per email, per resend cooldown, and per day.
    otp_email_rate_limit_per_15min: int = 2
    otp_email_resend_cooldown_seconds: int = 60
    otp_email_daily_limit: int = 10
    # Per-IP limits (durable in Postgres, see services/rate_limit.py).
    otp_ip_request_limit_per_15min: int = 100
    otp_ip_verify_limit_per_15min: int = 30
    # Trust the rightmost X-Forwarded-For entry (set by Render's edge proxy).
    trust_proxy_headers: bool = True

    # --- Buyer auth providers (₹0 launch: Google OAuth primary + Email OTP fallback) ---
    auth_enable_google_oauth: bool = True
    google_client_id: str = ""
    google_client_secret: str = ""
    google_redirect_uri: str = "http://localhost:8000/api/auth/buyer/google/callback"
    # Guarded local/test double: server-side fixed identity, never enabled in production.
    auth_google_dev_mode: bool = False
    auth_google_dev_email: str = "google-demo@mirex.test"
    auth_google_dev_sub: str = "dev-google-sub-001"
    auth_google_dev_name: str = "Google Demo Buyer"

    auth_enable_email_otp: bool = True
    smtp_host: str = ""
    smtp_port: int = 465
    smtp_secure: bool = True
    smtp_user: str = ""
    smtp_pass: str = ""
    smtp_from: str = "hello@vfinite.com"
    # Resend HTTPS email API (preferred when SMTP ports are blocked, e.g. Render free).
    resend_api_key: str = ""

    # Dormant phone/SMS OTP engine (kept intact, default off).
    auth_enable_sms_otp: bool = False
    sms_webhook_url: str = ""
    sms_api_key: str = ""
    sms_sender_id: str = "MIREX"

    storage_backend: Literal["local", "r2"] = "local"
    local_storage_dir: str = ".data/objects"
    local_upload_url_ttl_seconds: int = 600
    r2_account_id: str = ""
    r2_access_key_id: str = ""
    r2_secret_access_key: str = ""
    r2_bucket: str = "mirex-proofs"
    r2_endpoint_url: str = ""
    r2_public_base_url: str = ""
    # Generic S3-compatible overrides (e.g. Backblaze B2). When unset, fall back to R2_*.
    s3_endpoint_url: str = ""
    s3_region: str = ""
    s3_access_key_id: str = ""
    s3_secret_access_key: str = ""
    s3_bucket: str = ""
    proof_max_bytes: int = 3_145_728
    proof_presign_ttl_seconds: int = 600

    default_rate_paise_per_deal: int = 400
    default_billing_grace_days: int = 7

    seed_mediator_password: str = "Mediator#12345"
    seed_admin_password: str = "Admin#12345"

    @property
    def is_production(self) -> bool:
        return self.app_env == "production"

    @property
    def local_storage_path(self) -> Path:
        p = Path(self.local_storage_dir)
        return p if p.is_absolute() else (REPO_ROOT / p)

    @property
    def storage_endpoint_url(self) -> str:
        """Resolve the S3-compatible endpoint.

        Precedence: S3_ENDPOINT_URL > R2_ENDPOINT_URL > Cloudflare R2 URL from R2_ACCOUNT_ID.
        """
        if self.s3_endpoint_url.strip():
            return self.s3_endpoint_url.strip()
        if self.r2_endpoint_url.strip():
            return self.r2_endpoint_url.strip()
        if self.r2_account_id.strip():
            return f"https://{self.r2_account_id.strip()}.r2.cloudflarestorage.com"
        return ""

    @property
    def storage_region(self) -> str:
        """Signing region for the S3-compatible endpoint.

        S3_REGION wins. Backblaze B2 endpoints (s3.<region>.backblazeb2.com) derive the
        region from the host. Everything else defaults to 'auto' (Cloudflare R2).
        """
        if self.s3_region.strip():
            return self.s3_region.strip()
        endpoint = self.storage_endpoint_url
        host = endpoint.split("://", 1)[-1].split("/", 1)[0].lower()
        parts = host.split(".")
        if len(parts) >= 4 and parts[0] == "s3" and parts[-2:] == ["backblazeb2", "com"]:
            return parts[1]
        return "auto"

    @property
    def storage_access_key_id(self) -> str:
        return self.s3_access_key_id.strip() or self.r2_access_key_id.strip()

    @property
    def storage_secret_access_key(self) -> str:
        return self.s3_secret_access_key.strip() or self.r2_secret_access_key.strip()

    @property
    def storage_bucket(self) -> str:
        return self.s3_bucket.strip() or self.r2_bucket.strip()

    @property
    def web_origins(self) -> list[str]:
        origins = [o.strip().rstrip("/") for o in self.web_origin.split(",") if o.strip()]
        # Canonical production web origin. Always allowed so a missing or stale
        # WEB_ORIGIN env value on a host cannot block browser API calls.
        for canonical in ("https://mirex.vfinite.com", "https://www.mirex.vfinite.com"):
            if canonical not in origins:
                origins.append(canonical)
        # Convenience for local dev where both localhost and 127.0.0.1 may be used.
        if not self.is_production:
            for extra in ("http://localhost:3000", "http://127.0.0.1:3000"):
                if extra not in origins:
                    origins.append(extra)
        return origins

    @model_validator(mode="after")
    def _production_guards(self) -> "Settings":
        if self.is_production:
            problems: list[str] = []
            if self.jwt_secret == _DEV_JWT_SECRET or len(self.jwt_secret) < 32:
                problems.append("JWT_SECRET must be a unique secret of at least 32 chars")
            if self.otp_pepper == _DEV_OTP_PEPPER or len(self.otp_pepper) < 16:
                problems.append("OTP_PEPPER must be a unique secret of at least 16 chars")
            if self.otp_dev_mode:
                problems.append("OTP_DEV_MODE must be false in production")
            if not self.cookie_secure:
                problems.append("COOKIE_SECURE must be true in production")
            if self.storage_backend != "r2":
                problems.append("STORAGE_BACKEND must be r2 in production")
            if self.storage_backend == "r2" and not (
                self.storage_access_key_id and self.storage_secret_access_key and self.storage_bucket
            ):
                problems.append(
                    "S3/R2 credentials and bucket are required in production "
                    "(S3_ACCESS_KEY_ID/S3_SECRET_ACCESS_KEY/S3_BUCKET or R2_* equivalents)"
                )
            if self.auth_google_dev_mode:
                problems.append("AUTH_GOOGLE_DEV_MODE must be false in production")
            if not any((self.auth_enable_google_oauth, self.auth_enable_email_otp, self.auth_enable_sms_otp)):
                problems.append("At least one buyer auth provider (Google OAuth, Email OTP, SMS OTP) must be enabled")
            if self.auth_enable_google_oauth and not (
                self.google_client_id and self.google_client_secret and self.google_redirect_uri
            ):
                problems.append("GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GOOGLE_REDIRECT_URI are required when Google OAuth is enabled")
            if self.auth_enable_email_otp and not self.resend_api_key and not (
                self.smtp_host and self.smtp_port and self.smtp_user and self.smtp_pass and self.smtp_from
            ):
                problems.append(
                    "SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS and SMTP_FROM, or RESEND_API_KEY and SMTP_FROM, "
                    "are required when Email OTP is enabled"
                )
            if self.auth_enable_sms_otp and not self.sms_webhook_url:
                problems.append("SMS_WEBHOOK_URL is required when SMS OTP is enabled in production")
            if problems:
                raise ValueError("Unsafe production configuration: " + "; ".join(problems))
        return self


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
