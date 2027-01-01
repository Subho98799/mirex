"""Durable rate limiting and client IP resolution for auth endpoints.

Counters live in Postgres (auth_rate_limits) so an API restart or Render cold start
does not reset lockouts or request limits.
"""
from __future__ import annotations

import ipaddress

import psycopg
from fastapi import Request

from ..config import get_settings


def valid_ip(text: str | None) -> str | None:
    if not text:
        return None
    try:
        return str(ipaddress.ip_address(text.strip()))
    except ValueError:
        return None


def client_ip(request: Request) -> str:
    """Return the caller IP address.

    Behind Render's edge proxy, the rightmost X-Forwarded-For entry is the address
    the trusted edge saw. Entries to the left can be supplied by the client, so they
    are never used. Without a usable header, fall back to the direct socket peer.
    """
    settings = get_settings()
    if settings.trust_proxy_headers:
        forwarded = request.headers.get("x-forwarded-for", "")
        entries = [part.strip() for part in forwarded.split(",") if part.strip()]
        for entry in reversed(entries):
            ip = valid_ip(entry)
            if ip:
                return ip
    peer = request.client.host if request.client else None
    return valid_ip(peer) or (peer or "unknown")


def hit(conn: psycopg.Connection, key: str, limit: int, window_seconds: int) -> tuple[bool, int]:
    """Record one hit in a fixed window.

    Returns (allowed, retry_after_seconds). The counter resets when the window ends.
    """
    row = conn.execute(
        """
        INSERT INTO auth_rate_limits (bucket_key, window_started_at, hit_count)
        VALUES (%s, now(), 1)
        ON CONFLICT (bucket_key) DO UPDATE
        SET hit_count = CASE
                WHEN auth_rate_limits.window_started_at <= now() - make_interval(secs => %s)
                    THEN 1
                ELSE auth_rate_limits.hit_count + 1
            END,
            window_started_at = CASE
                WHEN auth_rate_limits.window_started_at <= now() - make_interval(secs => %s)
                    THEN now()
                ELSE auth_rate_limits.window_started_at
            END
        RETURNING hit_count,
                  CEIL(EXTRACT(EPOCH FROM (window_started_at + make_interval(secs => %s) - now())))::int AS retry_after
        """,
        (key, window_seconds, window_seconds, window_seconds),
    ).fetchone()
    allowed = int(row["hit_count"]) <= limit
    retry_after = max(1, int(row["retry_after"] or 1))
    return allowed, retry_after


def reset(conn: psycopg.Connection, key: str) -> None:
    conn.execute("DELETE FROM auth_rate_limits WHERE bucket_key = %s", (key,))


def prune(conn: psycopg.Connection, older_than_seconds: int = 86_400) -> None:
    """Drop expired buckets. Cheap enough to run inline on auth requests."""
    conn.execute(
        "DELETE FROM auth_rate_limits WHERE window_started_at < now() - make_interval(secs => %s)",
        (older_than_seconds,),
    )
