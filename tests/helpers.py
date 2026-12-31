from __future__ import annotations

import hashlib
import struct
import uuid
import zlib
from typing import Any
from urllib.parse import urlparse

DEFAULT_MEDIATOR_PASSWORD = "Mediator#12345"
DEFAULT_ADMIN_PASSWORD = "Admin#12345"


def tiny_png(rgb: tuple[int, int, int] = (34, 211, 238)) -> bytes:
    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0)
    raw = b"\x00" + bytes(rgb)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b"")


def buyer_login(client, phone: str, display_name: str | None = None) -> dict[str, Any]:
    """Legacy phone/SMS OTP login (requires AUTH_ENABLE_SMS_OTP=true in test env)."""
    r = client.post("/api/auth/buyer/otp/request", json={"phone": phone})
    assert r.status_code == 200, r.text
    code = r.json()["dev_otp"]
    body: dict[str, Any] = {"phone": phone, "code": code}
    if display_name:
        body["display_name"] = display_name
    r2 = client.post("/api/auth/buyer/otp/verify", json=body)
    assert r2.status_code == 200, r2.text
    return r2.json()


def buyer_login_email(client, email: str, display_name: str | None = None) -> dict[str, Any]:
    """Email OTP login (Hostinger SMTP in prod; dev_otp double in test)."""
    r = client.post("/api/auth/buyer/email-otp/request", json={"email": email})
    assert r.status_code == 200, r.text
    code = r.json()["dev_otp"]
    body: dict[str, Any] = {"email": email, "code": code}
    if display_name:
        body["display_name"] = display_name
    r2 = client.post("/api/auth/buyer/email-otp/verify", json=body)
    assert r2.status_code == 200, r2.text
    return r2.json()


def buyer_login_google(client, credential: str = "dev-mode-google") -> dict[str, Any]:
    """Google OAuth login via the guarded dev double (or a real ID token in prod tests)."""
    r = client.post("/api/auth/buyer/google", json={"credential": credential})
    assert r.status_code == 200, r.text
    return r.json()


def mediator_login(client, email: str = "owner@arclight.test", password: str = DEFAULT_MEDIATOR_PASSWORD) -> dict[str, Any]:
    r = client.post("/api/auth/mediator/login", json={"email": email, "password": password})
    assert r.status_code == 200, r.text
    return r.json()


def admin_login(client, email: str = "admin@mirex.test", password: str = DEFAULT_ADMIN_PASSWORD) -> dict[str, Any]:
    r = client.post("/api/auth/admin/login", json={"email": email, "password": password})
    assert r.status_code == 200, r.text
    return r.json()


def logout(client) -> None:
    r = client.post("/api/auth/logout")
    assert r.status_code == 200, r.text


def idem_headers(key: str | None = None) -> dict[str, str]:
    return {"Idempotency-Key": key or uuid.uuid4().hex}


def upload_proof(
    client,
    order_id: str,
    stage: str,
    data: bytes | None = None,
    mime_type: str = "image/png",
    declared_size: int | None = None,
    declared_sha: str | None = None,
    expected_version: int | None = None,
    review_url: str | None = None,
) -> dict[str, Any]:
    data = data if data is not None else tiny_png()
    sha = hashlib.sha256(data).hexdigest()
    size = declared_size if declared_size is not None else len(data)
    presign = client.post(
        "/api/proofs/presign",
        json={"order_id": order_id, "stage": stage, "mime_type": mime_type, "size_bytes": size},
    )
    assert presign.status_code == 200, presign.text
    p = presign.json()
    parsed = urlparse(p["upload_url"])
    path_q = parsed.path + ("?" + parsed.query if parsed.query else "")
    put = client.put(path_q, content=data, headers={"Content-Type": mime_type})
    assert put.status_code == 200, put.text
    body: dict[str, Any] = {
        "order_id": order_id,
        "stage": stage,
        "object_key": p["object_key"],
        "mime_type": mime_type,
        "size_bytes": size,
        "sha256_hex": declared_sha if declared_sha is not None else sha,
    }
    if expected_version is not None:
        body["expected_version"] = expected_version
    if review_url is not None:
        body["review_url"] = review_url
    headers = idem_headers()
    commit = client.post("/api/proofs/commit", json=body, headers=headers)
    return {"presign": p, "put": put, "commit": commit, "sha256": sha, "data": data}


def get_order(client, order_id: str, as_buyer: bool = True) -> dict[str, Any]:
    url = f"/api/buyer/orders/{order_id}" if as_buyer else f"/api/mediator/orders/{order_id}"
    r = client.get(url)
    assert r.status_code == 200, r.text
    data = r.json()
    return data.get("order", data)
