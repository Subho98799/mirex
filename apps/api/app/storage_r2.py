from __future__ import annotations

import hashlib
import hmac
import os
import re
import shutil
import tempfile
import time
from abc import ABC, abstractmethod
from pathlib import Path
from typing import Any
from urllib.parse import quote, urlencode

from .config import Settings, get_settings

ALLOWED_MIME_TYPES: frozenset[str] = frozenset({"image/jpeg", "image/png", "image/webp"})
MIME_EXTENSIONS: dict[str, str] = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
}
_OBJECT_KEY_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9/_.-]{0,220}$")


class StorageError(RuntimeError):
    pass


def sniff_image_mime(data: bytes) -> str | None:
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


def validate_object_key(object_key: str) -> None:
    if (
        not object_key
        or not _OBJECT_KEY_RE.match(object_key)
        or ".." in object_key
        or object_key.startswith("/")
        or "\\" in object_key
    ):
        raise StorageError("Invalid object key")


def proof_object_key(mediator_id: str, order_id: str, stage: str, mime_type: str) -> str:
    import uuid

    ext = MIME_EXTENSIONS[mime_type]
    return f"proofs/{mediator_id}/{order_id}/{stage}/{uuid.uuid4().hex}.{ext}"


class StorageBackend(ABC):
    @abstractmethod
    def presign_put(self, object_key: str, mime_type: str, size_bytes: int, ttl: int) -> dict[str, Any]:
        ...

    @abstractmethod
    def presign_get(self, object_key: str, ttl: int = 300) -> str:
        ...

    @abstractmethod
    def stat(self, object_key: str) -> dict[str, Any] | None:
        ...

    @abstractmethod
    def read_prefix(self, object_key: str, nbytes: int = 64) -> bytes | None:
        ...

    @abstractmethod
    def compute_sha256(self, object_key: str) -> str | None:
        ...


def _local_sig(secret: str, method: str, object_key: str, exp: int, mime: str) -> str:
    msg = f"{method}:{object_key}:{exp}:{mime}".encode("utf-8")
    return hmac.new(secret.encode("utf-8"), msg, hashlib.sha256).hexdigest()


class LocalDevStorage(StorageBackend):
    """Guarded local dev/test double for R2. NEVER selected when APP_ENV=production."""

    def __init__(self, settings: Settings):
        if settings.is_production:
            raise StorageError("LocalDevStorage cannot be used in production")
        self.settings = settings
        self.base_dir = settings.local_storage_path
        self.base_dir.mkdir(parents=True, exist_ok=True)

    def _path(self, object_key: str) -> Path:
        validate_object_key(object_key)
        candidate = (self.base_dir / object_key).resolve()
        base = self.base_dir.resolve()
        if base != candidate and base not in candidate.parents:
            raise StorageError("Object key escapes storage root")
        return candidate

    def _signed_url(self, method: str, object_key: str, mime: str, ttl: int) -> str:
        validate_object_key(object_key)
        exp = int(time.time()) + ttl
        sig = _local_sig(self.settings.jwt_secret, method, object_key, exp, mime)
        query = urlencode({"exp": exp, "mime": mime, "sig": sig})
        base = self.settings.api_public_url.rstrip("/")
        return f"{base}/api/storage/local/{quote(object_key)}?{query}"

    def verify_signature(self, method: str, object_key: str, exp: str, mime: str, sig: str) -> None:
        try:
            exp_int = int(exp)
        except (TypeError, ValueError):
            raise StorageError("Invalid expiry")
        if exp_int < int(time.time()):
            raise StorageError("Presigned URL expired")
        expected = _local_sig(self.settings.jwt_secret, method, object_key, exp_int, mime)
        if not hmac.compare_digest(expected, sig or ""):
            raise StorageError("Invalid signature")

    def presign_put(self, object_key: str, mime_type: str, size_bytes: int, ttl: int) -> dict[str, Any]:
        if mime_type not in ALLOWED_MIME_TYPES:
            raise StorageError("Unsupported MIME type")
        return {
            "upload_url": self._signed_url("PUT", object_key, mime_type, ttl),
            "method": "PUT",
            "headers": {"Content-Type": mime_type},
            "expires_in": ttl,
        }

    def presign_get(self, object_key: str, ttl: int = 300) -> str:
        return self._signed_url("GET", object_key, "application/octet-stream", ttl)

    def stat(self, object_key: str) -> dict[str, Any] | None:
        path = self._path(object_key)
        if not path.is_file():
            return None
        ext = path.suffix.lower()
        mime = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp"}.get(
            ext, "application/octet-stream"
        )
        return {"size_bytes": path.stat().st_size, "mime_type": mime}

    def read_prefix(self, object_key: str, nbytes: int = 64) -> bytes | None:
        path = self._path(object_key)
        if not path.is_file():
            return None
        with path.open("rb") as fh:
            return fh.read(nbytes)

    def compute_sha256(self, object_key: str) -> str | None:
        path = self._path(object_key)
        if not path.is_file():
            return None
        digest = hashlib.sha256()
        with path.open("rb") as fh:
            for chunk in iter(lambda: fh.read(65536), b""):
                digest.update(chunk)
        return digest.hexdigest()

    def write_object(self, object_key: str, data: bytes) -> dict[str, Any]:
        path = self._path(object_key)
        path.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp_name = tempfile.mkstemp(dir=str(path.parent), suffix=".tmp")
        try:
            with os.fdopen(fd, "wb") as fh:
                fh.write(data)
                fh.flush()
                os.fsync(fh.fileno())
            os.replace(tmp_name, path)
        except Exception:
            try:
                os.unlink(tmp_name)
            except OSError:
                pass
            raise
        return {"size_bytes": len(data), "sha256_hex": hashlib.sha256(data).hexdigest()}


class R2Storage(StorageBackend):
    """Cloudflare R2 / S3-compatible storage using short-lived presigned URLs."""

    def __init__(self, settings: Settings):
        access_key = settings.storage_access_key_id
        secret_key = settings.storage_secret_access_key
        bucket = settings.storage_bucket
        if not (access_key and secret_key and bucket):
            raise StorageError(
                "S3-compatible storage is not configured: set S3_ACCESS_KEY_ID, "
                "S3_SECRET_ACCESS_KEY and S3_BUCKET (or the R2_* equivalents)"
            )
        import boto3
        from botocore.config import Config

        endpoint = settings.storage_endpoint_url
        if not endpoint:
            raise StorageError(
                "S3_ENDPOINT_URL (or R2_ENDPOINT_URL / R2_ACCOUNT_ID) is required for S3-compatible storage"
            )
        self.settings = settings
        self.bucket = bucket
        self.region = settings.storage_region
        self.client = boto3.client(
            "s3",
            endpoint_url=endpoint,
            aws_access_key_id=access_key,
            aws_secret_access_key=secret_key,
            region_name=self.region,
            config=Config(signature_version="s3v4", s3={"addressing_style": "path"}),
        )

    def presign_put(self, object_key: str, mime_type: str, size_bytes: int, ttl: int) -> dict[str, Any]:
        validate_object_key(object_key)
        url = self.client.generate_presigned_url(
            "put_object",
            Params={"Bucket": self.bucket, "Key": object_key, "ContentType": mime_type},
            ExpiresIn=ttl,
        )
        return {
            "upload_url": url,
            "method": "PUT",
            "headers": {"Content-Type": mime_type},
            "expires_in": ttl,
        }

    def presign_get(self, object_key: str, ttl: int = 300) -> str:
        validate_object_key(object_key)
        return self.client.generate_presigned_url(
            "get_object",
            Params={"Bucket": self.bucket, "Key": object_key},
            ExpiresIn=ttl,
        )

    def stat(self, object_key: str) -> dict[str, Any] | None:
        validate_object_key(object_key)
        from botocore.exceptions import ClientError

        try:
            head = self.client.head_object(Bucket=self.bucket, Key=object_key)
        except ClientError as exc:
            code = str(exc.response.get("Error", {}).get("Code", ""))
            if code in ("404", "NoSuchKey", "NotFound"):
                return None
            raise StorageError("Storage head_object failed") from exc
        return {
            "size_bytes": int(head.get("ContentLength", 0)),
            "mime_type": head.get("ContentType", "application/octet-stream"),
        }

    def read_prefix(self, object_key: str, nbytes: int = 64) -> bytes | None:
        validate_object_key(object_key)
        from botocore.exceptions import ClientError

        try:
            obj = self.client.get_object(Bucket=self.bucket, Key=object_key, Range=f"bytes=0-{nbytes - 1}")
            return obj["Body"].read(nbytes)
        except ClientError as exc:
            code = str(exc.response.get("Error", {}).get("Code", ""))
            if code in ("404", "NoSuchKey", "NotFound"):
                return None
            raise StorageError("Storage get_object failed") from exc

    def compute_sha256(self, object_key: str) -> str | None:
        validate_object_key(object_key)
        from botocore.exceptions import ClientError

        try:
            obj = self.client.get_object(Bucket=self.bucket, Key=object_key)
        except ClientError as exc:
            code = str(exc.response.get("Error", {}).get("Code", ""))
            if code in ("404", "NoSuchKey", "NotFound"):
                return None
            raise StorageError("Storage get_object failed") from exc
        digest = hashlib.sha256()
        for chunk in obj["Body"].iter_chunks(chunk_size=65536):
            digest.update(chunk)
        return digest.hexdigest()


def get_storage() -> StorageBackend:
    settings = get_settings()
    if settings.storage_backend == "local":
        return LocalDevStorage(settings)
    return R2Storage(settings)
