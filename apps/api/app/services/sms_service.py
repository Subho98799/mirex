from __future__ import annotations

from typing import Protocol

import httpx

from ..config import get_settings
from ..errors import api_error


class OtpSender(Protocol):
    def send_otp(self, phone_e164: str, code: str) -> None: ...


class DevOtpSender:
    """Local/dev/test double: never sends SMS; the OTP is returned in the API response when OTP_DEV_MODE=true."""

    def send_otp(self, phone_e164: str, code: str) -> None:
        return None


class WebhookOtpSender:
    """Production adapter: POSTs {phone, message, sender_id} to the configured SMS gateway webhook."""

    def __init__(self, url: str, api_key: str, sender_id: str):
        self.url = url
        self.api_key = api_key
        self.sender_id = sender_id

    def send_otp(self, phone_e164: str, code: str) -> None:
        payload = {
            "phone": phone_e164,
            "message": f"{code} is your Mirex verification code. It expires in 10 minutes. Never share it.",
            "sender_id": self.sender_id,
        }
        headers = {"Authorization": f"Bearer {self.api_key}"} if self.api_key else {}
        try:
            resp = httpx.post(self.url, json=payload, headers=headers, timeout=8.0)
            resp.raise_for_status()
        except httpx.HTTPError as exc:
            raise api_error(502, "SMS_DELIVERY_FAILED", "Could not send OTP SMS; please retry") from exc


def get_otp_sender() -> OtpSender:
    settings = get_settings()
    if settings.otp_dev_mode:
        return DevOtpSender()
    if not settings.sms_webhook_url:
        raise api_error(503, "SMS_NOT_CONFIGURED", "SMS gateway is not configured on this server")
    return WebhookOtpSender(settings.sms_webhook_url, settings.sms_api_key, settings.sms_sender_id)
