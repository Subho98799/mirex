from __future__ import annotations

import csv
import io
from datetime import date

import pytest

from app.csv_sanitizer import (
    is_formula_injection,
    iter_csv_bytes,
    rows_to_csv_bytes,
    safe_download_filename,
    sanitize_cell,
    sanitize_row,
)
from app.security import (
    generate_otp,
    hash_otp,
    hash_password,
    normalize_phone_e164,
    verify_otp,
    verify_password,
)
from app.services.dedup_service import normalize_order_id
from app.services.followup_service import build_wa_url
from app.services.sheet_sync_service import parse_amount_paise, parse_paid_date, parse_payout_text
from app.state_machine import (
    ALLOWED_TRANSITIONS,
    APPEAL_OPEN,
    FINAL_PROOF_SUBMITTED,
    ORDER_SUBMITTED,
    PAID,
    PAYABLE_STATES,
    REJECTED,
    REQUESTED,
    RETURN_WINDOW_PENDING,
    REVIEW_SUBMITTED,
    SELLER_APPROVED,
    SLOT_APPROVED,
    InvalidTransition,
    assert_payable,
    assert_transition,
    can_transition,
    next_status_for_proof_approval,
    next_status_for_proof_commit,
)


def test_state_machine_happy_path():
    chain = [REQUESTED, SLOT_APPROVED, ORDER_SUBMITTED, REVIEW_SUBMITTED, RETURN_WINDOW_PENDING, FINAL_PROOF_SUBMITTED, SELLER_APPROVED, PAID]
    for a, b in zip(chain, chain[1:]):
        assert can_transition(a, b)
        assert_transition(a, b)
    assert ALLOWED_TRANSITIONS[PAID] == frozenset()
    assert ALLOWED_TRANSITIONS[REJECTED] == frozenset()


def test_state_machine_rejects_skips_and_backwards():
    with pytest.raises(InvalidTransition):
        assert_transition(REQUESTED, PAID)
    with pytest.raises(InvalidTransition):
        assert_transition(SLOT_APPROVED, REVIEW_SUBMITTED)
    with pytest.raises(InvalidTransition):
        assert_transition(PAID, APPEAL_OPEN)
    with pytest.raises(InvalidTransition):
        assert_transition(REJECTED, SLOT_APPROVED)
    with pytest.raises(InvalidTransition):
        assert_payable(RETURN_WINDOW_PENDING)
    assert_payable(SELLER_APPROVED)
    assert_payable(APPEAL_OPEN)
    assert PAYABLE_STATES == frozenset({SELLER_APPROVED, APPEAL_OPEN})


def test_proof_stage_transitions():
    assert next_status_for_proof_commit(ORDER_SUBMITTED, "review") == REVIEW_SUBMITTED
    assert next_status_for_proof_commit(REVIEW_SUBMITTED, "review") is None
    assert next_status_for_proof_commit(RETURN_WINDOW_PENDING, "final_no_return") == FINAL_PROOF_SUBMITTED
    assert next_status_for_proof_commit(FINAL_PROOF_SUBMITTED, "final_no_return") is None
    assert next_status_for_proof_commit(ORDER_SUBMITTED, "order") is None
    assert next_status_for_proof_commit(APPEAL_OPEN, "appeal") is None
    with pytest.raises(InvalidTransition):
        next_status_for_proof_commit(REQUESTED, "review")
    with pytest.raises(InvalidTransition):
        next_status_for_proof_commit(ORDER_SUBMITTED, "final_no_return")
    assert next_status_for_proof_approval(REVIEW_SUBMITTED, "review") == RETURN_WINDOW_PENDING
    assert next_status_for_proof_approval(FINAL_PROOF_SUBMITTED, "final_no_return") == SELLER_APPROVED
    assert next_status_for_proof_approval(REVIEW_SUBMITTED, "order") is None


@pytest.mark.parametrize("payload", ["=1+1", "+SUM(A1)", "-2+3", "@SUM(A1)", "\t=cmd", "\r=cmd", " =cmd", "=HYPERLINK(\"http://evil\")"])
def test_csv_sanitizer_neutralizes_formula_prefixes(payload):
    assert is_formula_injection(payload)
    out = sanitize_cell(payload)
    assert out == "'" + payload


@pytest.mark.parametrize("payload", ["AMZ-1002", "₹1,500", "hello", "12345", "", None])
def test_csv_sanitizer_leaves_safe_values(payload):
    assert not is_formula_injection(payload)
    assert sanitize_cell(payload) == ("" if payload is None else str(payload))


def test_csv_roundtrip_and_streaming_are_sanitized():
    header = ["order_id", "notes", "amount"]
    rows = [["AMZ-1", "=CMD()", "1500.00"], ["AMZ-2", "+1", "2000.00"]]
    raw = rows_to_csv_bytes(header, rows)
    parsed = list(csv.reader(io.StringIO(raw.decode("utf-8"))))
    assert parsed[0] == header
    assert parsed[1][1] == "'=CMD()"
    assert parsed[2][1] == "'+1"
    streamed = b"".join(iter_csv_bytes(header, rows))
    assert streamed == raw


def test_safe_download_filename():
    assert safe_download_filename('evil"\r\nX-Injected: 1.csv') == "evil_X-Injected_1.csv"
    assert safe_download_filename("../../etc/passwd") == "etc_passwd.csv"
    assert safe_download_filename("", fallback="fallback") == "fallback.csv"


def test_normalize_order_id():
    assert normalize_order_id("  amz-1002  ") == "AMZ-1002"
    assert normalize_order_id("'amz 1002") == "AMZ1002"
    assert normalize_order_id("flk_2003/1") == "FLK_2003/1"
    with pytest.raises(ValueError):
        normalize_order_id("   ")
    with pytest.raises(ValueError):
        normalize_order_id("bad<script>")
    with pytest.raises(ValueError):
        normalize_order_id("A" * 129)


def test_phone_normalization():
    assert normalize_phone_e164("9876543210") == "+919876543210"
    assert normalize_phone_e164("+91 98765 43210") == "+919876543210"
    assert normalize_phone_e164("919876543210") == "+919876543210"
    with pytest.raises(ValueError):
        normalize_phone_e164("12345")
    with pytest.raises(ValueError):
        normalize_phone_e164("+0123456789")


def test_otp_hash_and_password_hash():
    code = generate_otp()
    assert len(code) == 6 and code.isdigit()
    h = hash_otp(code, "+919800000001")
    assert h != code and len(h) == 64
    assert verify_otp(code, "+919800000001", h)
    assert not verify_otp("000000", "+919800000001", h)
    assert not verify_otp(code, "+919800000002", h)

    ph = hash_password("Mediator#12345")
    assert ph.startswith("$argon2id$")
    assert verify_password("Mediator#12345", ph)
    assert not verify_password("wrong", ph)


def test_sheet_parsing_helpers():
    assert parse_paid_date("2026-12-01") == date(2026, 12, 1)
    assert parse_paid_date("01/12/2026") == date(2026, 12, 1)
    assert parse_paid_date("01-12-2026") == date(2026, 12, 1)
    assert parse_paid_date("2026-12-01T10:30:00+05:30") == date(2026, 12, 1)
    with pytest.raises(ValueError):
        parse_paid_date("")
    with pytest.raises(ValueError):
        parse_paid_date("not-a-date")
    assert parse_amount_paise("1,500.50", None) == 150050
    assert parse_amount_paise("₹1,500", None) == 150000
    assert parse_amount_paise(None, "150000") == 150000
    with pytest.raises(ValueError):
        parse_amount_paise("-100", None)
    with pytest.raises(ValueError):
        parse_amount_paise("abc", None)
    rows = parse_payout_text("order_id\tpaid_date\tamount\tupi_ref\namz-1\t2026-12-01\t1500\tUTR1\n")
    assert rows[0]["raw_order_id"] == "amz-1"
    assert rows[0]["formula_columns"] == []
    rows2 = parse_payout_text("order_id,paid_date,amount,upi_ref\n=CMD(),2026-12-01,-5,@x\n")
    assert rows2[0]["formula_columns"] == ["order_id", "amount", "upi_ref"]


def test_wa_url():
    url = build_wa_url("+91 98000 00002", "Hi there & welcome")
    assert url.startswith("https://wa.me/919800000002?text=")
    assert "%26" in url
    assert build_wa_url("bad", "x") is None


def test_production_config_guards_reject_dev_bypasses():
    from pydantic import ValidationError

    from app.config import Settings

    valid = dict(
        app_env="production",
        jwt_secret="x" * 40,
        otp_pepper="y" * 20,
        otp_dev_mode=False,
        cookie_secure=True,
        storage_backend="r2",
        r2_access_key_id="a",
        r2_secret_access_key="b",
        r2_bucket="bucket",
        auth_enable_google_oauth=True,
        google_client_id="google-client-id",
        google_client_secret="google-client-secret",
        google_redirect_uri="https://mirex.vfinite.com/api/auth/buyer/google/callback",
        auth_google_dev_mode=False,
        auth_enable_email_otp=True,
        smtp_host="smtp.hostinger.com",
        smtp_port=465,
        smtp_secure=True,
        smtp_user="hello@vfinite.com",
        smtp_pass="smtp-app-password",
        smtp_from="hello@vfinite.com",
        auth_enable_sms_otp=False,
        sms_webhook_url="",
    )

    with pytest.raises(ValidationError):
        Settings(app_env="production")  # dev secret + OTP dev mode + local storage + missing auth config
    with pytest.raises(ValidationError):
        Settings(**{**valid, "otp_dev_mode": True})
    with pytest.raises(ValidationError):
        Settings(**{**valid, "cookie_secure": False})
    with pytest.raises(ValidationError):
        Settings(**{**valid, "storage_backend": "local"})
    with pytest.raises(ValidationError):
        Settings(**{**valid, "auth_google_dev_mode": True})
    with pytest.raises(ValidationError):
        Settings(**{**valid, "google_client_id": ""})
    with pytest.raises(ValidationError):
        Settings(**{**valid, "smtp_pass": ""})
    with pytest.raises(ValidationError):
        Settings(**{**valid, "auth_enable_sms_otp": True})  # SMS OTP on but no webhook
    with pytest.raises(ValidationError):
        Settings(**{**valid, "auth_enable_google_oauth": False, "auth_enable_email_otp": False, "auth_enable_sms_otp": False})

    ok = Settings(**valid)
    assert ok.is_production and ok.otp_dev_mode is False and ok.storage_backend == "r2"
    assert ok.auth_enable_sms_otp is False and ok.auth_enable_google_oauth is True and ok.auth_enable_email_otp is True
    # Dormant SMS OTP does not require SMS_WEBHOOK_URL in production.
    sms_ok = Settings(**{**valid, "auth_enable_sms_otp": True, "sms_webhook_url": "https://sms.example/hook"})
    assert sms_ok.auth_enable_sms_otp is True


def test_s3_endpoint_override_and_backblaze_b2_resolution():
    from app.config import Settings
    from app.storage_r2 import R2Storage

    # R2 fallback when S3_ENDPOINT_URL is unset.
    r2 = Settings(
        _env_file=None,
        r2_account_id="acct123",
        r2_access_key_id="r2-key",
        r2_secret_access_key="r2-secret",
        r2_bucket="r2-bucket",
    )
    assert r2.storage_endpoint_url == "https://acct123.r2.cloudflarestorage.com"
    assert r2.storage_region == "auto"
    assert r2.storage_access_key_id == "r2-key"
    assert r2.storage_bucket == "r2-bucket"

    # Backblaze B2 endpoint, keyID, and applicationKey via S3_* vars.
    b2 = Settings(
        _env_file=None,
        s3_endpoint_url="https://s3.us-west-004.backblazeb2.com",
        s3_access_key_id="b2-key-id",
        s3_secret_access_key="b2-app-key",
        s3_bucket="mirex-proofs-b2",
        r2_account_id="acct123",
        r2_access_key_id="r2-key",
        r2_secret_access_key="r2-secret",
        r2_bucket="r2-bucket",
    )
    assert b2.storage_endpoint_url == "https://s3.us-west-004.backblazeb2.com"
    assert b2.storage_region == "us-west-004"
    assert b2.storage_access_key_id == "b2-key-id"
    assert b2.storage_secret_access_key == "b2-app-key"
    assert b2.storage_bucket == "mirex-proofs-b2"

    # S3_REGION overrides derived region.
    custom = Settings(_env_file=None, s3_endpoint_url="https://s3.us-west-004.backblazeb2.com", s3_region="eu-central-003")
    assert custom.storage_region == "eu-central-003"

    # The storage client is constructed with the B2 endpoint and region.
    storage = R2Storage(b2)
    assert storage.client.meta.endpoint_url == "https://s3.us-west-004.backblazeb2.com"
    assert storage.client.meta.region_name == "us-west-004"
    assert storage.bucket == "mirex-proofs-b2"
