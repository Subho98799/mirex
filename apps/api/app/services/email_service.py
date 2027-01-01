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
        # Warm editorial "festival poster meets ledger" theme (DESIGN.md): cream canvas,
        # ink borders, hard offset shadows, poster accents, no dark theme or gradients.
        html = f"""\
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="color-scheme" content="light" />
    <title>Your Mirex verification code</title>
  </head>
  <body style="margin:0;padding:0;background:#FFFBF0;color:#111111;font-family:'Plus Jakarta Sans','Segoe UI',Arial,Helvetica,sans-serif;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;">Your Mirex sign-in code is {code}. It expires in {ttl} minutes.</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#FFFBF0;padding:32px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#FFFFFF;border:2px solid #111111;border-radius:18px;box-shadow:5px 5px 0 #111111;">
            <tr>
              <td style="padding:20px 24px;border-bottom:2px solid #111111;background:#FFF4DC;border-radius:16px 16px 0 0;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                  <tr>
                    <td align="left" style="vertical-align:middle;">
                      <span style="font-family:'Archivo Black','Arial Black',Arial,sans-serif;font-size:20px;letter-spacing:-0.02em;color:#111111;">MIREX</span>
                      <span style="display:inline-block;margin-left:8px;padding:3px 9px;background:#FBBC05;border:1.5px solid #111111;border-radius:999px;font-size:10px;font-weight:800;letter-spacing:0.1em;text-transform:uppercase;color:#111111;">by VFinite</span>
                    </td>
                    <td align="right" style="vertical-align:middle;font-size:11px;font-weight:700;letter-spacing:0.1em;text-transform:uppercase;color:#77736A;">Sign in</td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:26px 24px 8px 24px;">
                <span style="display:inline-block;padding:4px 10px;background:#FBBC05;border:1.5px solid #111111;border-radius:999px;font-family:'Caveat','Segoe Script',cursive;font-size:17px;font-weight:700;color:#111111;">One-time code</span>
                <h1 style="margin:14px 0 0 0;font-size:26px;line-height:1.1;font-weight:800;letter-spacing:-0.03em;color:#111111;">Verify your email</h1>
                <p style="margin:12px 0 0 0;font-size:14px;line-height:22px;font-weight:500;color:#3F3D38;">
                  Enter this 6-digit code to sign in to your Mirex buyer account.
                </p>
              </td>
            </tr>
            <tr>
              <td align="center" style="padding:18px 24px 6px 24px;">
                <div style="background:#FFF7E6;border:2px solid #111111;border-radius:12px;box-shadow:3px 3px 0 #111111;padding:20px 12px;text-align:center;width:100%;box-sizing:border-box;">
                  <div style="font-size:11px;font-weight:700;letter-spacing:0.14em;text-transform:uppercase;color:#1A73E8;">Your code</div>
                  <div style="margin-top:8px;font-family:'JetBrains Mono',Consolas,'Courier New',monospace;font-size:34px;line-height:1.2;letter-spacing:10px;font-weight:700;font-variant-numeric:tabular-nums;color:#111111;">{code}</div>
                </div>
              </td>
            </tr>
            <tr>
              <td style="padding:16px 24px 24px 24px;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#FFF1C2;border:1.5px solid #111111;border-radius:12px;">
                  <tr>
                    <td style="padding:12px 14px;font-size:13px;line-height:20px;color:#8A5A00;font-weight:600;">
                      This code expires in <strong style="color:#111111;">{ttl} minutes</strong>. Mirex will never ask you to share it.
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:16px 24px 22px 24px;border-top:1.5px solid rgba(17,17,17,0.14);font-size:12px;line-height:18px;color:#77736A;">
                If you did not request this code, you can safely ignore this email. Mirex never holds or routes buyer refunds.<br />
                <span style="color:#111111;font-weight:700;">Mirex by VFinite</span> · mirex.vfinite.com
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
