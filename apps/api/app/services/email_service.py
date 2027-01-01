"""Email OTP delivery via Resend HTTPS API or SMTP (Hostinger smtp.hostinger.com:465 SSL/TLS).

ResendOtpSender is used when RESEND_API_KEY is set; it sends over HTTPS port 443 so it
works on hosts that block outbound SMTP ports (Render free web services). Otherwise
SmtpOtpSender is used. Local/dev/test uses DevEmailOtpSender (no network) when
OTP_DEV_MODE=true; the router returns dev_otp in the response only in non-production dev mode.
"""
from __future__ import annotations

import logging
import smtplib
import ssl

import httpx
from email.message import EmailMessage
from email.utils import formataddr
from typing import Protocol

from ..config import get_settings
from ..errors import api_error

logger = logging.getLogger("mirex.email")


class EmailDeliveryError(RuntimeError):
    pass


class EmailOtpSender(Protocol):
    def send_otp(self, to_email: str, code: str) -> None: ...


class DevEmailOtpSender:
    """Local/dev/test double: never sends email; OTP is returned via dev_otp when OTP_DEV_MODE=true."""

    def send_otp(self, to_email: str, code: str) -> None:
        return None


class SmtpOtpSender:
    def __init__(
        self,
        *,
        host: str,
        port: int,
        secure: bool,
        user: str,
        password: str,
        from_addr: str,
        ttl_minutes: int = 10,
        timeout: float = 15.0,
    ):
        self.host = host
        self.port = int(port)
        self.secure = bool(secure)
        self.user = user
        self.password = password
        self.from_addr = from_addr
        self.ttl_minutes = int(ttl_minutes)
        self.timeout = timeout

    def build_message(self, to_email: str, code: str) -> EmailMessage:
        msg = EmailMessage()
        msg["Subject"] = "Your Mirex verification code"
        msg["From"] = formataddr(("MIREX", self.from_addr))
        msg["To"] = to_email
        msg["Auto-Submitted"] = "auto-generated"
        ttl = self.ttl_minutes
        plain = (
            f"Your Mirex verification code is {code}\n\n"
            f"It expires in {ttl} minutes. Never share this code with anyone.\n"
            "If you did not request this code, you can safely ignore this email.\n\n"
            "— Mirex by VFinite\n"
        )
        html = f"""\
<!doctype html>
<html lang="en">
  <body style="margin:0;padding:0;background:#090A0D;color:#F1F5F9;font-family:Inter,Arial,Helvetica,sans-serif;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#090A0D;padding:32px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#0E1117;border:1px solid #1F2937;border-radius:6px;">
            <tr>
              <td style="padding:24px 24px 8px 24px;border-bottom:1px solid #1F2937;">
                <div style="font-size:12px;letter-spacing:0.14em;text-transform:uppercase;color:#22D3EE;font-weight:600;">MIREX · VFinite</div>
                <div style="font-size:20px;font-weight:600;color:#F1F5F9;margin-top:6px;">Verify your email</div>
              </td>
            </tr>
            <tr>
              <td style="padding:24px;">
                <p style="margin:0 0 16px 0;font-size:14px;line-height:22px;color:#94A3B8;">
                  Enter this one-time code to sign in to your Mirex buyer account:
                </p>
                <div style="background:#090A0D;border:1px solid #1F2937;border-radius:6px;padding:18px;text-align:center;">
                  <span style="font-family:'JetBrains Mono',Consolas,monospace;font-size:32px;letter-spacing:10px;font-weight:600;color:#22D3EE;">{code}</span>
                </div>
                <p style="margin:16px 0 0 0;font-size:13px;line-height:20px;color:#94A3B8;">
                  This code expires in <strong style="color:#F1F5F9;">{ttl} minutes</strong>. Mirex will never ask you to share it.
                </p>
              </td>
            </tr>
            <tr>
              <td style="padding:16px 24px 24px 24px;border-top:1px solid #1F2937;font-size:12px;line-height:18px;color:#64748B;">
                If you did not request this code, you can safely ignore this email. Mirex never holds or routes buyer refunds.
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>
"""
        msg.set_content(plain)
        msg.add_alternative(html, subtype="html")
        return msg

    def send_otp(self, to_email: str, code: str) -> None:
        msg = self.build_message(to_email, code)
        server: smtplib.SMTP | smtplib.SMTP_SSL | None = None
        try:
            context = ssl.create_default_context()
            if self.secure:
                server = smtplib.SMTP_SSL(self.host, self.port, timeout=self.timeout, context=context)
            else:
                server = smtplib.SMTP(self.host, self.port, timeout=self.timeout)
                server.ehlo()
                if server.has_extn("starttls"):
                    server.starttls(context=context)
                    server.ehlo()
            if self.user:
                server.login(self.user, self.password)
            server.send_message(msg)
        except (smtplib.SMTPException, OSError) as exc:
            # Keep secrets out of logs; host/port/user + error text are enough to diagnose.
            logger.warning(
                "SMTP OTP delivery failed (host=%s port=%s secure=%s user=%s from=%s): %s: %s",
                self.host,
                self.port,
                self.secure,
                self.user,
                self.from_addr,
                type(exc).__name__,
                exc,
            )
            raise EmailDeliveryError("SMTP delivery failed") from exc
        finally:
            if server is not None:
                try:
                    server.quit()
                except (smtplib.SMTPException, OSError):
                    try:
                        server.close()
                    except OSError:
                        pass


class ResendOtpSender:
    """Sends OTP email via the Resend HTTPS API (works where SMTP ports are blocked, e.g. Render free)."""

    API_URL = "https://api.resend.com/emails"

    def __init__(self, *, api_key: str, from_addr: str, ttl_minutes: int = 10, timeout: float = 15.0):
        self.api_key = api_key
        self.from_addr = from_addr
        self.ttl_minutes = int(ttl_minutes)
        self.timeout = timeout

    def send_otp(self, to_email: str, code: str) -> None:
        # Reuse the SMTP message builder so both channels send the same HTML + plain text.
        msg = SmtpOtpSender(
            host="", port=0, secure=True, user="", password="", from_addr=self.from_addr, ttl_minutes=self.ttl_minutes
        ).build_message(to_email, code)
        parts = {p.get_content_type(): p.get_content() for p in msg.iter_parts()}
        payload = {
            "from": formataddr(("MIREX", self.from_addr)),
            "to": [to_email],
            "subject": str(msg["Subject"]),
            "text": parts["text/plain"],
            "html": parts["text/html"],
        }
        try:
            resp = httpx.post(
                self.API_URL,
                headers={"Authorization": f"Bearer {self.api_key}", "Content-Type": "application/json"},
                json=payload,
                timeout=self.timeout,
            )
        except httpx.HTTPError as exc:
            logger.warning(
                "Resend OTP delivery failed (from=%s): %s: %s",
                self.from_addr,
                type(exc).__name__,
                exc,
            )
            raise EmailDeliveryError("Resend delivery failed") from exc
        if resp.status_code >= 400:
            logger.warning(
                "Resend OTP delivery failed (from=%s): status=%s body=%s",
                self.from_addr,
                resp.status_code,
                resp.text[:500],
            )
            raise EmailDeliveryError("Resend delivery failed")


def _smtp_configured(settings) -> bool:
    return bool(settings.smtp_host and settings.smtp_port and settings.smtp_from and settings.smtp_pass)


def _email_api_configured(settings) -> bool:
    return bool(settings.resend_api_key and settings.smtp_from)


def email_otp_dev_mode() -> bool:
    """True when the OTP is shown on screen instead of emailed (local dev only)."""
    settings = get_settings()
    if settings.is_production:
        return False
    if settings.otp_dev_mode:
        return True
    # Local dev/test with no email provider configured: fall back to on-screen OTP
    # instead of failing, so localhost works without email credentials.
    return not (_smtp_configured(settings) or _email_api_configured(settings))


def get_email_otp_sender() -> EmailOtpSender:
    settings = get_settings()
    if email_otp_dev_mode():
        return DevEmailOtpSender()
    if _email_api_configured(settings):
        return ResendOtpSender(
            api_key=settings.resend_api_key,
            from_addr=settings.smtp_from,
            ttl_minutes=settings.otp_ttl_minutes,
        )
    if not (settings.smtp_host and settings.smtp_port and settings.smtp_from):
        raise api_error(503, "EMAIL_OTP_NOT_CONFIGURED", "Email OTP is not configured on this server")
    return SmtpOtpSender(
        host=settings.smtp_host,
        port=settings.smtp_port,
        secure=settings.smtp_secure,
        user=settings.smtp_user,
        password=settings.smtp_pass,
        from_addr=settings.smtp_from,
        ttl_minutes=settings.otp_ttl_minutes,
    )
