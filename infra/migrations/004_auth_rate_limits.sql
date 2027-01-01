-- MIREX — Durable auth rate limits (survive API restarts / cold starts)
-- Migration: 004_auth_rate_limits
-- Fixed-window counters keyed by bucket (e.g. otp-verify-ip:<ip>, login:<kind>:<ip>:<email>).

BEGIN;

CREATE TABLE IF NOT EXISTS auth_rate_limits (
    bucket_key        TEXT PRIMARY KEY,
    window_started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    hit_count         INTEGER NOT NULL DEFAULT 0 CHECK (hit_count >= 0)
);
CREATE INDEX IF NOT EXISTS idx_auth_rate_limits_window ON auth_rate_limits(window_started_at);

COMMIT;
