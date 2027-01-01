from __future__ import annotations

import json
import smtplib
from urllib.parse import parse_qs, urlparse

import pytest

from app.config import get_settings
from app.services.email_service import DevEmailOtpSender, SmtpOtpSender
from app.services.google_oauth import (
    DEV_GOOGLE_CREDENTIAL,
    GoogleAuthError,
    create_oauth_state,
    verify_oauth_state,
)
from tests.helpers import buyer_login_email, buyer_login_google, idem_headers, logout


def _settings():
    return get_settings()


def test_auth_config_reports_provider_flags(client, monkeypatch):
    s = _settings()
    monkeypatch.setattr(s, "auth_enable_google_oauth", True)
    monkeypatch.setattr(s, "auth_enable_email_otp", True)
    monkeypatch.setattr(s, "auth_enable_sms_otp", False)
    monkeypatch.setattr(s, "auth_google_dev_mode", True)
    monkeypatch.setattr(s, "google_client_id", "public-client-id")
    monkeypatch.setattr(s, "google_client_secret", "must-never-leak")
    monkeypatch.setattr(s, "smtp_pass", "must-never-leak")

    r = client.get("/api/auth/config")
    assert r.status_code == 200
    cfg = r.json()
    assert cfg["google_oauth_enabled"] is True
    assert cfg["google_oauth_configured"] is True
    assert cfg["google_client_id"] == "public-client-id"
    assert cfg["google_dev_mode"] is True
    assert cfg["email_otp_enabled"] is True
    assert cfg["sms_otp_enabled"] is False
    blob = json.dumps(cfg)
    assert "must-never-leak" not in blob
    assert "smtp_pass" not in blob and "google_client_secret" not in blob


def test_sms_otp_is_dormant_and_returns_503_when_disabled(client, monkeypatch):
    monkeypatch.setattr(_settings(), "auth_enable_sms_otp", False)
    r = client.post("/api/auth/buyer/otp/request", json={"phone": "+919800000001"})
    assert r.status_code == 503
    assert r.json()["detail"]["code"] == "SMS_OTP_DISABLED"
    r2 = client.post("/api/auth/buyer/otp/verify", json={"phone": "+919800000001", "code": "123456"})
    assert r2.status_code == 503
    assert r2.json()["detail"]["code"] == "SMS_OTP_DISABLED"
    cfg = client.get("/api/auth/config").json()
    assert cfg["sms_otp_enabled"] is False


def test_email_otp_creates_phone_less_buyer_and_preserves_session_contract(client, db, monkeypatch):
    monkeypatch.setattr(_settings(), "auth_enable_sms_otp", False)
    monkeypatch.setattr(_settings(), "auth_enable_email_otp", True)

    email = "new.buyer@example.test"
    req = client.post("/api/auth/buyer/email-otp/request", json={"email": "  New.Buyer@Example.Test "})
    assert req.status_code == 200, req.text
    body = req.json()
    assert body["email"] == email and body["channel"] == "email"
    assert len(body["dev_otp"]) == 6
    challenge = db.execute(
        "SELECT * FROM otp_challenges WHERE channel = 'email' AND email = %s ORDER BY created_at DESC LIMIT 1",
        (email,),
    ).fetchone()
    assert challenge and challenge["phone_e164"] is None
    assert challenge["code_hash"] != body["dev_otp"] and len(challenge["code_hash"]) == 64

    # Wrong code increments attempts.
    bad = client.post("/api/auth/buyer/email-otp/verify", json={"email": email, "code": "000000" if body["dev_otp"] != "000000" else "111111"})
    assert bad.status_code == 401
    assert db.execute("SELECT attempts FROM otp_challenges WHERE id = %s", (challenge["id"],)).fetchone()["attempts"] == 1

    ok = client.post("/api/auth/buyer/email-otp/verify", json={"email": email, "code": body["dev_otp"], "display_name": "Email Buyer"})
    assert ok.status_code == 200, ok.text
    payload = ok.json()
    assert payload["principal"]["role"] == "buyer"
    assert payload["principal"]["email"] == email
    assert payload["principal"]["phone"] is None
    assert payload["buyer"]["phone_e164"] is None
    assert payload["buyer"]["whatsapp_number"] is None
    set_cookie = ok.headers.get("set-cookie", "")
    assert "mirex_session=" in set_cookie and "HttpOnly" in set_cookie

    me = client.get("/api/auth/me")
    assert me.status_code == 200 and me.json()["email"] == email and me.json()["phone"] is None

    # Email OTP is single-use.
    replay = client.post("/api/auth/buyer/email-otp/verify", json={"email": email, "code": body["dev_otp"]})
    assert replay.status_code == 401 and replay.json()["detail"]["code"] == "OTP_NOT_FOUND"

    # Re-login with the same email matches the same buyer (no duplicate).
    logout(client)
    db.execute(
        "UPDATE otp_challenges SET created_at = now() - interval '20 minutes' WHERE channel = 'email' AND email = %s",
        (email,),
    )
    db.commit()
    again = buyer_login_email(client, email)
    assert again["buyer"]["id"] == payload["buyer"]["id"]
    assert db.execute("SELECT COUNT(*)::int AS c FROM buyers WHERE lower(email) = %s", (email,)).fetchone()["c"] == 1


def test_email_otp_links_existing_seeded_buyer_by_email(client, seeded, db):
    existing = db.execute("SELECT * FROM buyers WHERE lower(email) = 'aarav@example.test'").fetchone()
    res = buyer_login_email(client, "AARAV@example.test")
    assert res["buyer"]["id"] == str(existing["id"])
    assert res["buyer"]["phone_e164"] == existing["phone_e164"]
    assert res["principal"]["whatsapp_number"] == existing["whatsapp_number"]
    # Existing order history is visible through the same buyer identity.
    orders = client.get("/api/buyer/orders").json()["orders"]
    assert any(o["id"] == seeded["orders"]["a1"] for o in orders)


def test_email_otp_attempts_and_rate_limit(client, db, monkeypatch):
    monkeypatch.setattr(_settings(), "auth_enable_sms_otp", False)
    monkeypatch.setattr(_settings(), "otp_max_attempts", 3)
    email = "attempts@example.test"
    req = client.post("/api/auth/buyer/email-otp/request", json={"email": email})
    code = req.json()["dev_otp"]
    wrong = "000000" if code != "000000" else "111111"
    for _ in range(3):
        assert client.post("/api/auth/buyer/email-otp/verify", json={"email": email, "code": wrong}).status_code == 401
    locked = client.post("/api/auth/buyer/email-otp/verify", json={"email": email, "code": code})
    assert locked.status_code == 429 and locked.json()["detail"]["code"] == "OTP_ATTEMPTS_EXCEEDED"

    # Email OTP request: 2 per 15 minutes with a 60s resend cooldown.
    email2 = "ratelimit@example.test"
    first = client.post("/api/auth/buyer/email-otp/request", json={"email": email2})
    assert first.status_code == 200
    assert first.json()["resend_cooldown_seconds"] == 60
    cooldown = client.post("/api/auth/buyer/email-otp/request", json={"email": email2})
    assert cooldown.status_code == 429
    assert cooldown.json()["detail"]["code"] == "OTP_RESEND_COOLDOWN"
    assert 0 < cooldown.json()["detail"]["retry_after_seconds"] <= 60

    # Move the first send outside the cooldown but still inside the 15-minute window.
    db.execute(
        "UPDATE otp_challenges SET created_at = now() - interval '2 minutes' WHERE channel = 'email' AND email = %s",
        (email2,),
    )
    db.commit()
    second = client.post("/api/auth/buyer/email-otp/request", json={"email": email2})
    assert second.status_code == 200

    # Third request inside 15 minutes is blocked with retry timing.
    limited = client.post("/api/auth/buyer/email-otp/request", json={"email": email2})
    assert limited.status_code == 429
    detail = limited.json()["detail"]
    assert detail["code"] == "OTP_RATE_LIMITED"
    assert detail["retry_after_seconds"] > 0

    # Daily per-email cap is enforced once the 15-minute window is clear.
    monkeypatch.setattr(_settings(), "otp_email_rate_limit_per_15min", 100)
    monkeypatch.setattr(_settings(), "otp_email_resend_cooldown_seconds", 0)
    monkeypatch.setattr(_settings(), "otp_email_daily_limit", 3)
    email3 = "daily@example.test"
    for _ in range(3):
        db.execute(
            "UPDATE otp_challenges SET created_at = now() - interval '20 minutes' WHERE channel = 'email' AND email = %s",
            (email3,),
        )
        db.commit()
        assert client.post("/api/auth/buyer/email-otp/request", json={"email": email3}).status_code == 200
    db.execute(
        "UPDATE otp_challenges SET created_at = now() - interval '1 hour' WHERE channel = 'email' AND email = %s",
        (email3,),
    )
    db.commit()
    daily = client.post("/api/auth/buyer/email-otp/request", json={"email": email3})
    assert daily.status_code == 429
    assert daily.json()["detail"]["code"] == "OTP_RATE_LIMITED"
    assert daily.json()["detail"]["retry_after_seconds"] > 0


def test_email_otp_verify_per_ip_limit_uses_db_and_rightmost_forwarded_ip(client, db, monkeypatch):
    monkeypatch.setattr(_settings(), "otp_ip_verify_limit_per_15min", 2)
    email = "verifyip@example.test"
    req = client.post("/api/auth/buyer/email-otp/request", json={"email": email})
    assert req.status_code == 200
    wrong = "000000" if req.json()["dev_otp"] != "000000" else "111111"

    # The rightmost X-Forwarded-For entry (set by the edge proxy) is the client IP.
    # Left-hand entries are client-supplied and must not switch the bucket.
    spoofed_a = {"X-Forwarded-For": "198.51.100.1, 203.0.113.9"}
    spoofed_b = {"X-Forwarded-For": "198.51.100.55, 203.0.113.9"}
    assert client.post("/api/auth/buyer/email-otp/verify", json={"email": email, "code": wrong}, headers=spoofed_a).status_code == 401
    assert client.post("/api/auth/buyer/email-otp/verify", json={"email": email, "code": wrong}, headers=spoofed_b).status_code == 401
    blocked = client.post("/api/auth/buyer/email-otp/verify", json={"email": email, "code": wrong}, headers=spoofed_a)
    assert blocked.status_code == 429
    assert blocked.json()["detail"]["code"] == "RATE_LIMITED"
    assert blocked.json()["detail"]["retry_after_seconds"] > 0

    # The counter is stored in Postgres (survives an API restart).
    row = db.execute(
        "SELECT hit_count FROM auth_rate_limits WHERE bucket_key = %s",
        ("email-otp-verify-ip:203.0.113.9",),
    ).fetchone()
    assert row and row["hit_count"] == 3

    # A different proxy-seen client gets its own bucket.
    other = client.post(
        "/api/auth/buyer/email-otp/verify",
        json={"email": email, "code": wrong},
        headers={"X-Forwarded-For": "198.51.100.1, 203.0.113.10"},
    )
    assert other.status_code == 401


def test_email_otp_validation_and_disable_flag(client, monkeypatch):
    assert client.post("/api/auth/buyer/email-otp/request", json={"email": "not-an-email"}).status_code == 422
    monkeypatch.setattr(_settings(), "auth_enable_email_otp", False)
    r = client.post("/api/auth/buyer/email-otp/request", json={"email": "a@example.test"})
    assert r.status_code == 503 and r.json()["detail"]["code"] == "EMAIL_OTP_DISABLED"
    r2 = client.post("/api/auth/buyer/email-otp/verify", json={"email": "a@example.test", "code": "123456"})
    assert r2.status_code == 503 and r2.json()["detail"]["code"] == "EMAIL_OTP_DISABLED"
    assert client.get("/api/auth/config").json()["email_otp_enabled"] is False


def test_google_dev_login_creates_matches_and_ignores_client_email(client, seeded, db, monkeypatch):
    s = _settings()
    monkeypatch.setattr(s, "auth_enable_google_oauth", True)
    monkeypatch.setattr(s, "auth_google_dev_mode", True)
    monkeypatch.setattr(s, "auth_google_dev_email", "google.new@example.test")
    monkeypatch.setattr(s, "auth_google_dev_sub", "google-sub-new-001")
    monkeypatch.setattr(s, "auth_google_dev_name", "Google New Buyer")

    # Client-supplied email/user fields must be ignored.
    r = client.post(
        "/api/auth/buyer/google",
        json={"credential": DEV_GOOGLE_CREDENTIAL, "email": "attacker@example.test", "sub": "attacker-sub", "name": "Attacker"},
    )
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["principal"]["role"] == "buyer"
    assert body["buyer"]["email"] == "google.new@example.test"
    assert body["buyer"]["phone_e164"] is None
    row = db.execute("SELECT * FROM buyers WHERE id = %s", (body["buyer"]["id"],)).fetchone()
    assert row["email"] == "google.new@example.test"
    assert row["google_sub"] == "google-sub-new-001"
    assert row["phone_e164"] is None
    assert db.execute("SELECT COUNT(*)::int AS c FROM buyers WHERE email = 'attacker@example.test'").fetchone()["c"] == 0

    # Same Google identity logs into the same buyer.
    logout(client)
    again = buyer_login_google(client)
    assert again["buyer"]["id"] == body["buyer"]["id"]

    # Google login matches an existing buyer by verified email and links google_sub, preserving phone.
    logout(client)
    existing = db.execute("SELECT * FROM buyers WHERE lower(email) = 'aarav@example.test'").fetchone()
    monkeypatch.setattr(s, "auth_google_dev_email", "aarav@example.test")
    monkeypatch.setattr(s, "auth_google_dev_sub", "google-sub-aarav-001")
    monkeypatch.setattr(s, "auth_google_dev_name", "Aarav From Google")
    linked = buyer_login_google(client)
    assert linked["buyer"]["id"] == str(existing["id"])
    assert linked["buyer"]["phone_e164"] == existing["phone_e164"]
    row = db.execute("SELECT * FROM buyers WHERE id = %s", (existing["id"],)).fetchone()
    assert row["google_sub"] == "google-sub-aarav-001"
    assert db.execute("SELECT COUNT(*)::int AS c FROM buyers WHERE lower(email) = 'aarav@example.test'").fetchone()["c"] == 1

    # Conflicting Google subject for an already-linked email is rejected.
    logout(client)
    monkeypatch.setattr(s, "auth_google_dev_sub", "different-google-sub")
    conflict = client.post("/api/auth/buyer/google", json={"credential": DEV_GOOGLE_CREDENTIAL})
    assert conflict.status_code == 409 and conflict.json()["detail"]["code"] == "GOOGLE_ACCOUNT_MISMATCH"


def test_google_disabled_and_invalid_credentials(client, monkeypatch):
    s = _settings()
    monkeypatch.setattr(s, "auth_enable_google_oauth", False)
    r = client.post("/api/auth/buyer/google", json={"credential": "anything"})
    assert r.status_code == 503 and r.json()["detail"]["code"] == "GOOGLE_OAUTH_DISABLED"
    assert client.get("/api/auth/config").json()["google_oauth_enabled"] is False
    assert client.get("/api/auth/google/start").status_code == 503

    monkeypatch.setattr(s, "auth_enable_google_oauth", True)
    monkeypatch.setattr(s, "auth_google_dev_mode", False)
    monkeypatch.setattr(s, "google_client_id", "test-client-id")
    # Avoid any live JWKS network call: force the verifier to reject.
    import app.services.google_oauth as google_oauth

    def _reject(_token):
        raise GoogleAuthError("Invalid Google ID token")

    monkeypatch.setattr(google_oauth, "verify_google_id_token", _reject)
    bad = client.post("/api/auth/buyer/google", json={"credential": "not-a-real-google-token"})
    assert bad.status_code == 401 and bad.json()["detail"]["code"] == "GOOGLE_AUTH_FAILED"
    missing = client.post("/api/auth/buyer/google", json={})
    assert missing.status_code == 422 and missing.json()["detail"]["code"] == "GOOGLE_CREDENTIAL_REQUIRED"


def test_google_oauth_state_and_redirect_flow(client, db, monkeypatch):
    s = _settings()
    monkeypatch.setattr(s, "auth_enable_google_oauth", True)
    monkeypatch.setattr(s, "google_client_id", "test-client-id")
    monkeypatch.setattr(s, "google_client_secret", "test-client-secret")
    monkeypatch.setattr(s, "google_redirect_uri", "http://testserver/api/auth/buyer/google/callback")
    monkeypatch.setattr(s, "auth_google_dev_mode", False)

    state = create_oauth_state("/join/ARCLIGHT25")
    assert verify_oauth_state(state)["next"] == "/join/ARCLIGHT25"
    assert verify_oauth_state(create_oauth_state("https://evil.example"))["next"] == "/deals"
    assert verify_oauth_state(create_oauth_state("//evil.example"))["next"] == "/deals"
    with pytest.raises(GoogleAuthError):
        verify_oauth_state(state + "tampered")
    with pytest.raises(GoogleAuthError):
        verify_oauth_state(None)

    start = client.get("/api/auth/google/start?next=/orders", follow_redirects=False)
    assert start.status_code == 302
    loc = start.headers["location"]
    assert loc.startswith("https://accounts.google.com/o/oauth2/v2/auth?")
    q = parse_qs(urlparse(loc).query)
    assert q["client_id"] == ["test-client-id"]
    assert q["redirect_uri"] == ["http://testserver/api/auth/buyer/google/callback"]
    assert q["response_type"] == ["code"]
    assert "openid" in q["scope"][0] and "email" in q["scope"][0]
    assert "mirex_oauth_state=" in start.headers.get("set-cookie", "")
    assert verify_oauth_state(q["state"][0])["next"] == "/orders"

    # Dev-mode callback path (no real Google code exchange): code=dev-mode-google.
    monkeypatch.setattr(s, "auth_google_dev_mode", True)
    monkeypatch.setattr(s, "auth_google_dev_email", "callback.google@example.test")
    monkeypatch.setattr(s, "auth_google_dev_sub", "google-sub-callback")
    monkeypatch.setattr(s, "auth_google_dev_name", "Callback Buyer")
    # Use the same state value that was set in the HttpOnly state cookie by /google/start.
    cb_state = q["state"][0]
    cb = client.get(f"/api/auth/buyer/google/callback?code={DEV_GOOGLE_CREDENTIAL}&state={cb_state}", follow_redirects=False)
    assert cb.status_code == 302
    assert cb.headers["location"] == "http://localhost:3000/orders"
    assert "mirex_session=" in cb.headers.get("set-cookie", "")
    me = client.get("/api/auth/me")
    assert me.status_code == 200 and me.json()["email"] == "callback.google@example.test"
    assert db.execute("SELECT google_sub FROM buyers WHERE lower(email) = 'callback.google@example.test'").fetchone()["google_sub"] == "google-sub-callback"

    # Error / invalid state callbacks redirect to the login page with a safe error code.
    bad = client.get("/api/auth/buyer/google/callback?code=x&state=invalid", follow_redirects=False)
    assert bad.status_code == 302 and "/login?error=google_failed" in bad.headers["location"]
    denied = client.get("/api/auth/buyer/google/callback?error=access_denied", follow_redirects=False)
    assert denied.status_code == 302 and "/login?error=google_denied" in denied.headers["location"]


def test_buyer_profile_whatsapp_optional_and_used_for_slot_order(client, db, monkeypatch):
    monkeypatch.setattr(_settings(), "auth_enable_sms_otp", False)
    res = buyer_login_email(client, "whatsapp.buyer@example.test", "WA Buyer")
    buyer_id = res["buyer"]["id"]
    assert res["buyer"]["phone_e164"] is None and res["buyer"]["whatsapp_number"] is None

    upd = client.patch("/api/auth/buyer/profile", json={"whatsapp_number": "98765 43210", "display_name": "WA Buyer Updated"})
    assert upd.status_code == 200, upd.text
    assert upd.json()["buyer"]["whatsapp_number"] == "+919876543210"
    assert upd.json()["principal"]["whatsapp_number"] == "+919876543210"
    me = client.get("/api/auth/me").json()
    assert me["whatsapp_number"] == "+919876543210" and me["display_name"] == "WA Buyer Updated"

    assert client.post("/api/buyer/join", json={"invite_code": "ARCLIGHT25"}, headers=idem_headers()).status_code == 200
    camp = client.get("/api/campaigns").json()["campaigns"][0]
    sr = client.post("/api/slot-requests", json={"campaign_id": camp["id"], "reviewer_name": "WA Buyer"}, headers=idem_headers())
    assert sr.status_code == 201, sr.text
    order = db.execute("SELECT * FROM orders WHERE id = %s", (sr.json()["order_id"],)).fetchone()
    assert order["whatsapp_number"] == "+919876543210"
    assert str(order["buyer_id"]) == buyer_id

    # Invalid number is rejected; empty string clears it.
    assert client.patch("/api/auth/buyer/profile", json={"whatsapp_number": "123"}).status_code == 422
    cleared = client.patch("/api/auth/buyer/profile", json={"whatsapp_number": ""})
    assert cleared.status_code == 200 and cleared.json()["buyer"]["whatsapp_number"] is None


def test_smtp_otp_sender_builds_clean_html_and_plain_email(monkeypatch):
    captured: dict = {}

    class FakeSMTPSSL:
        def __init__(self, host, port, timeout=None, context=None):
            captured["host"] = host
            captured["port"] = port
            captured["timeout"] = timeout
            captured["ssl_context"] = context is not None

        def login(self, user, password):
            captured["login"] = (user, password)

        def send_message(self, msg):
            captured["message"] = msg

        def quit(self):
            captured["quit"] = True

    monkeypatch.setattr(smtplib, "SMTP_SSL", FakeSMTPSSL)
    sender = SmtpOtpSender(
        host="smtp.hostinger.com",
        port=465,
        secure=True,
        user="hello@vfinite.com",
        password="smtp-app-password",
        from_addr="hello@vfinite.com",
        ttl_minutes=10,
    )
    sender.send_otp("buyer@example.test", "482913")

    assert captured["host"] == "smtp.hostinger.com" and captured["port"] == 465 and captured["ssl_context"] is True
    assert captured["login"] == ("hello@vfinite.com", "smtp-app-password")
    msg = captured["message"]
    assert "hello@vfinite.com" in msg["From"]
    assert msg["To"] == "buyer@example.test"
    assert "verification code" in msg["Subject"].lower()
    assert msg.get_content_type() == "multipart/alternative"
    parts = {p.get_content_type(): p for p in msg.iter_parts()}
    assert set(parts.keys()) == {"text/plain", "text/html"}
    plain = parts["text/plain"].get_content()
    html = parts["text/html"].get_content()
    assert "482913" in plain and "10 minutes" in plain and "Mirex" in plain
    assert "482913" in html and "#FFFBF0" in html and "#111111" in html and "#FBBC05" in html and "MIREX" in html
    assert "#090A0D" not in html and "#22D3EE" not in html
    assert captured.get("quit") is True
    assert isinstance(DevEmailOtpSender(), DevEmailOtpSender)


def test_demo_staff_login_blocked_in_production():
    from types import SimpleNamespace

    from app.routers.auth import _is_demo_staff_login

    prod = SimpleNamespace(
        is_production=True,
        seed_admin_password="Admin#12345",
        seed_mediator_password="Mediator#12345",
    )
    dev = SimpleNamespace(
        is_production=False,
        seed_admin_password="Admin#12345",
        seed_mediator_password="Mediator#12345",
    )
    assert _is_demo_staff_login(prod, "admin@mirex.test", "anything")
    assert _is_demo_staff_login(prod, "owner@arclight.test", "anything")
    assert _is_demo_staff_login(prod, "real@company.com", "Admin#12345")
    assert not _is_demo_staff_login(prod, "real@company.com", "StrongPass!2027")
    assert not _is_demo_staff_login(dev, "admin@mirex.test", "Admin#12345")
