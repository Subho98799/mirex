from __future__ import annotations

import hashlib
import json
from urllib.parse import parse_qs, urlparse

from app.config import get_settings
from app.storage_r2 import ALLOWED_MIME_TYPES, sniff_image_mime
from tests.helpers import buyer_login, idem_headers, tiny_png, upload_proof


def _path_q(url: str) -> str:
    parsed = urlparse(url)
    return parsed.path + ("?" + parsed.query if parsed.query else "")


def _presign(client, order_id: str, stage: str = "review", mime: str = "image/png", size: int = 100):
    return client.post(
        "/api/proofs/presign",
        json={"order_id": order_id, "stage": stage, "mime_type": mime, "size_bytes": size},
    )


def test_presign_allowlist_and_limits(client, seeded):
    buyer_login(client, seeded["buyers"]["cross_mediator"])
    a6 = seeded["orders"]["a6"]
    b1 = seeded["orders"]["b1"]

    assert ALLOWED_MIME_TYPES == frozenset({"image/jpeg", "image/png", "image/webp"})
    for bad_mime in ("application/pdf", "image/svg+xml", "text/html", "application/octet-stream", "image/gif"):
        r = _presign(client, a6, mime=bad_mime, size=1024)
        assert r.status_code == 415, f"{bad_mime} -> {r.status_code}"
        assert r.json()["detail"]["code"] == "UNSUPPORTED_MEDIA_TYPE"
    for bad_size in (0, -1, 3_145_729, 10_000_000):
        r = _presign(client, a6, size=bad_size)
        assert r.status_code == 422, f"size {bad_size} -> {r.status_code}"
    assert _presign(client, a6, size=3_145_728).status_code == 200  # exact cap allowed at presign
    for mime in ("image/jpeg", "image/png", "image/webp"):
        assert _presign(client, a6, mime=mime, size=1024).status_code == 200
    assert _presign(client, a6, stage="evil", size=1024).status_code == 422
    # Wrong workflow state.
    r = _presign(client, a6, stage="final_no_return", size=1024)
    assert r.status_code == 409 and r.json()["detail"]["code"] == "INVALID_STATE"
    # Appeal proof requires an open appeal.
    r = _presign(client, a6, stage="appeal", size=1024)
    assert r.status_code in (409, 422)
    # Cross-tenant order id is not even acknowledged.
    assert _presign(client, b1, size=1024).status_code == 404
    # Presigned response never exposes storage credentials.
    ok = _presign(client, a6, size=1024).json()
    assert ok["method"] == "PUT" and ok["headers"] == {"Content-Type": "image/png"}
    assert "secret" not in json.dumps(ok).lower() and "password" not in json.dumps(ok).lower()


def test_local_upload_endpoint_hardening(client, seeded):
    buyer_login(client, seeded["buyers"]["cross_mediator"])
    a6 = seeded["orders"]["a6"]
    data = tiny_png((9, 9, 9))
    p = _presign(client, a6, size=len(data)).json()
    parsed = urlparse(p["upload_url"])
    base = parsed.path
    qs = parse_qs(parsed.query)
    exp, mime, sig = qs["exp"][0], qs["mime"][0], qs["sig"][0]

    # Tampered signature / expiry.
    assert client.put(f"{base}?exp={exp}&mime={mime}&sig={'0' * 64}", content=data, headers={"Content-Type": mime}).status_code == 403
    assert client.put(f"{base}?exp=1&mime={mime}&sig={sig}", content=data, headers={"Content-Type": mime}).status_code == 403
    assert client.put(f"{base}?exp={exp}&mime=image/jpeg&sig={sig}", content=data, headers={"Content-Type": "image/jpeg"}).status_code == 403

    # Wrong content type / mismatched magic bytes / empty / oversized.
    r = client.put(_path_q(p["upload_url"]), content=data, headers={"Content-Type": "image/jpeg"})
    assert r.status_code == 415 and r.json()["detail"]["code"] == "CONTENT_TYPE_MISMATCH"
    html = b"<html><script>alert(1)</script></html>"
    r = client.put(_path_q(p["upload_url"]), content=html, headers={"Content-Type": "image/png"})
    assert r.status_code == 415 and r.json()["detail"]["code"] == "INVALID_FILE_CONTENT"
    r = client.put(_path_q(p["upload_url"]), content=b"", headers={"Content-Type": "image/png"})
    assert r.status_code == 422 and r.json()["detail"]["code"] == "EMPTY_FILE"
    r = client.put(_path_q(p["upload_url"]), content=b"\x89PNG\r\n\x1a\n" + b"0" * (3_145_728), headers={"Content-Type": "image/png"})
    assert r.status_code == 413 and r.json()["detail"]["code"] == "FILE_TOO_LARGE"
    # SVG/PDF disguised as PNG.
    for bad in (b"<svg xmlns='http://www.w3.org/2000/svg'></svg>", b"%PDF-1.7\n1 0 obj\n"):
        r = client.put(_path_q(p["upload_url"]), content=bad, headers={"Content-Type": "image/png"})
        assert r.status_code == 415

    # Valid upload succeeds and returns server-computed hash.
    ok = client.put(_path_q(p["upload_url"]), content=data, headers={"Content-Type": "image/png"})
    assert ok.status_code == 200, ok.text
    assert ok.json()["sha256_hex"] == hashlib.sha256(data).hexdigest()
    assert sniff_image_mime(data) == "image/png"


def test_preview_url_signing_and_safe_headers(client, seeded):
    buyer_login(client, seeded["buyers"]["cross_mediator"])
    detail = client.get(f"/api/buyer/orders/{seeded['orders']['a1']}").json()["order"]
    assert detail["proofs"], "seeded paid order should have proofs"
    url = next(p["preview_url"] for p in detail["proofs"] if p["preview_url"])
    assert url.startswith("http://testserver/api/storage/local/")
    ok = client.get(_path_q(url))
    assert ok.status_code == 200
    assert ok.headers["content-type"].startswith("image/png")
    assert ok.headers["content-disposition"].startswith("inline; filename=")
    assert ok.headers["x-content-type-options"] == "nosniff"
    tampered = url[:-4] + ("0000" if not url.endswith("0000") else "1111")
    assert client.get(_path_q(tampered)).status_code == 403
    # Raw object path without signature is rejected.
    raw_path = urlparse(url).path
    assert client.get(raw_path).status_code == 403


def test_commit_verifies_object_hash_size_magic_and_prefix(client, seeded, db):
    buyer_login(client, seeded["buyers"]["cross_mediator"])
    a6 = seeded["orders"]["a6"]
    a2 = seeded["orders"]["a2"]
    data = tiny_png((11, 22, 33))
    sha = hashlib.sha256(data).hexdigest()

    # Commit without uploading -> rejected.
    p = _presign(client, a6, size=len(data)).json()
    r = client.post(
        "/api/proofs/commit",
        json={"order_id": a6, "stage": "review", "object_key": p["object_key"], "mime_type": "image/png", "size_bytes": len(data), "sha256_hex": sha},
        headers=idem_headers(),
    )
    assert r.status_code == 422 and r.json()["detail"]["code"] == "OBJECT_NOT_UPLOADED"

    # Upload once, then exercise commit validation failures.
    up = client.put(_path_q(p["upload_url"]), content=data, headers={"Content-Type": "image/png"})
    assert up.status_code == 200
    base = {"order_id": a6, "stage": "review", "object_key": p["object_key"], "mime_type": "image/png", "size_bytes": len(data), "sha256_hex": sha}

    bad_sha = client.post("/api/proofs/commit", json={**base, "sha256_hex": "z" * 64}, headers=idem_headers())
    assert bad_sha.status_code == 422 and bad_sha.json()["detail"]["code"] == "INVALID_SHA256"
    mismatch = client.post("/api/proofs/commit", json={**base, "sha256_hex": "0" * 64}, headers=idem_headers())
    assert mismatch.status_code == 422 and mismatch.json()["detail"]["code"] == "CHECKSUM_MISMATCH"
    wrong_size = client.post("/api/proofs/commit", json={**base, "size_bytes": len(data) - 1}, headers=idem_headers())
    assert wrong_size.status_code == 422 and wrong_size.json()["detail"]["code"] == "SIZE_MISMATCH"
    wrong_prefix = client.post(
        "/api/proofs/commit",
        json={**base, "object_key": p["object_key"].replace(a6, a2)},
        headers=idem_headers(),
    )
    assert wrong_prefix.status_code == 422 and wrong_prefix.json()["detail"]["code"] == "INVALID_OBJECT_KEY"
    traversal = client.post(
        "/api/proofs/commit",
        json={**base, "object_key": f"proofs/{seeded['mediators']['arclight']}/{a6}/review/../../../../etc/passwd"},
        headers=idem_headers(),
    )
    assert traversal.status_code == 422 and traversal.json()["detail"]["code"] == "INVALID_OBJECT_KEY"

    # Magic-byte mismatch: attacker overwrites the stored object directly with HTML.
    p2 = _presign(client, a6, size=len(data)).json()
    html = b"<html>not an image</html>"
    target = get_settings().local_storage_path / p2["object_key"]
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(html)
    magic = client.post(
        "/api/proofs/commit",
        json={
            "order_id": a6, "stage": "review", "object_key": p2["object_key"], "mime_type": "image/png",
            "size_bytes": len(html), "sha256_hex": hashlib.sha256(html).hexdigest(),
        },
        headers=idem_headers(),
    )
    assert magic.status_code == 422 and magic.json()["detail"]["code"] == "INVALID_FILE_CONTENT"
    assert db.execute("SELECT COUNT(*)::int AS c FROM order_proofs WHERE object_key = %s", (p2["object_key"],)).fetchone()["c"] == 0

    # The original valid object still commits successfully.
    ok = client.post("/api/proofs/commit", json=base, headers=idem_headers())
    assert ok.status_code == 201, ok.text
    row = db.execute("SELECT * FROM order_proofs WHERE id = %s", (ok.json()["proof"]["id"],)).fetchone()
    assert row["sha256_hex"] == sha and row["size_bytes"] == len(data) and row["verified_status"] == "pending"


def test_commit_dedup_response_is_aggregated_only(client, seeded, db):
    buyer_login(client, seeded["buyers"]["cross_mediator"])
    a6 = seeded["orders"]["a6"]
    unique = tiny_png((1, 2, 3))
    first = upload_proof(client, a6, "review", unique)["commit"]
    assert first.status_code == 201, first.text
    dedup1 = first.json()["dedup"]
    assert set(dedup1.keys()) == {"duplicate_in_tenant", "cross_mediator_collision_detected", "match_count_bucket"}
    assert dedup1["duplicate_in_tenant"] is False and dedup1["cross_mediator_collision_detected"] is False
    assert dedup1["match_count_bucket"] == "0"

    second = upload_proof(client, a6, "review", unique)["commit"]
    assert second.status_code == 201, second.text
    dedup2 = second.json()["dedup"]
    assert set(dedup2.keys()) == {"duplicate_in_tenant", "cross_mediator_collision_detected", "match_count_bucket"}
    assert dedup2["duplicate_in_tenant"] is True and dedup2["match_count_bucket"] == "1"
    assert dedup2["cross_mediator_collision_detected"] is False

    # Hash already present in this tenant (A1) AND another tenant (B2).
    shared = tiny_png((34, 211, 238))
    third = upload_proof(client, a6, "review", shared)["commit"]
    assert third.status_code == 201, third.text
    dedup3 = third.json()["dedup"]
    assert set(dedup3.keys()) == {"duplicate_in_tenant", "cross_mediator_collision_detected", "match_count_bucket"}
    assert dedup3["duplicate_in_tenant"] is True
    assert dedup3["cross_mediator_collision_detected"] is True
    blob = json.dumps(dedup3)
    for forbidden in ("Arclight", "Northstar", "Aarav", "Rohan", "+9198", "A1", "B2"):
        assert forbidden not in blob


def test_storage_separation_no_raw_image_bytes_in_postgres(client, seeded, db):
    cols = db.execute(
        """
        SELECT column_name, data_type FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'order_proofs' ORDER BY ordinal_position
        """
    ).fetchall()
    names = {c["column_name"] for c in cols}
    assert {"object_key", "mime_type", "size_bytes", "sha256_hex"} <= names
    assert all(c["data_type"] != "bytea" for c in cols)
    assert not any(any(tok in c["column_name"] for tok in ("raw", "base64", "blob", "content", "data")) for c in cols)

    row = db.execute("SELECT * FROM order_proofs WHERE order_id = %s LIMIT 1", (seeded["orders"]["a1"],)).fetchone()
    serialized = json.dumps(row, default=str)
    assert "data:image" not in serialized and "base64" not in serialized.lower()
    assert row["object_key"].startswith("proofs/")
    path = get_settings().local_storage_path / row["object_key"]
    assert path.is_file()
    content = path.read_bytes()
    assert len(content) == row["size_bytes"]
    assert hashlib.sha256(content).hexdigest() == row["sha256_hex"]
    assert sniff_image_mime(content) == row["mime_type"]


def test_cross_tenant_upload_and_commit_are_404(client, seeded):
    buyer_login(client, seeded["buyers"]["arclight_only"])  # Meera does not own A6
    a6 = seeded["orders"]["a6"]
    assert _presign(client, a6, size=100).status_code == 404
    r = client.post(
        "/api/proofs/commit",
        json={
            "order_id": a6, "stage": "review",
            "object_key": f"proofs/{seeded['mediators']['arclight']}/{a6}/review/x.png",
            "mime_type": "image/png", "size_bytes": 100, "sha256_hex": "0" * 64,
        },
        headers=idem_headers(),
    )
    assert r.status_code == 404
