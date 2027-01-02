-- MIREX (mirex.vfinite.com) — Initial PostgreSQL schema (Neon-compatible)
-- Migration: 001_init_mirex
-- Safe to run on a clean database. Every tenant-owned table carries mediator_id.
-- Storage rule: NO raw proof images/PDFs/base64 in PostgreSQL — only object metadata + sha256.

BEGIN;

-- gen_random_uuid() is built into PostgreSQL 13+ core; no extension required.

-- ---------------------------------------------------------------------------
-- Tenancy & identity
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS mediators (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name                TEXT NOT NULL,
    slug                TEXT NOT NULL UNIQUE,
    invite_code         TEXT NOT NULL UNIQUE,
    status              TEXT NOT NULL DEFAULT 'active'
                        CHECK (status IN ('active', 'suspended')),
    rate_paise_per_deal INTEGER NOT NULL DEFAULT 400
                        CHECK (rate_paise_per_deal >= 0),
    billing_grace_days  INTEGER NOT NULL DEFAULT 7
                        CHECK (billing_grace_days >= 0),
    lock_state          TEXT NOT NULL DEFAULT 'none'
                        CHECK (lock_state IN ('none', 'grace_warning', 'soft_locked', 'hard_locked')),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS mediator_users (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    mediator_id   UUID NOT NULL REFERENCES mediators(id) ON DELETE CASCADE,
    email         TEXT NOT NULL UNIQUE,
    phone_e164    TEXT,
    role          TEXT NOT NULL DEFAULT 'owner'
                  CHECK (role IN ('owner', 'verifier', 'payout_ops')),
    password_hash TEXT NOT NULL,
    is_active     BOOLEAN NOT NULL DEFAULT TRUE,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_mediator_users_mediator ON mediator_users(mediator_id);

CREATE TABLE IF NOT EXISTS platform_admins (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email         TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role          TEXT NOT NULL DEFAULT 'platform_admin'
                  CHECK (role IN ('platform_admin')),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS buyers (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    phone_e164   TEXT NOT NULL UNIQUE,
    email        TEXT,
    display_name TEXT,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS buyer_mediator_memberships (
    buyer_id               UUID NOT NULL REFERENCES buyers(id) ON DELETE CASCADE,
    mediator_id            UUID NOT NULL REFERENCES mediators(id) ON DELETE CASCADE,
    joined_via_invite_code TEXT,
    joined_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (buyer_id, mediator_id)
);
CREATE INDEX IF NOT EXISTS idx_buyer_memberships_mediator ON buyer_mediator_memberships(mediator_id);

CREATE TABLE IF NOT EXISTS sellers (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    mediator_id    UUID NOT NULL REFERENCES mediators(id) ON DELETE CASCADE,
    name           TEXT NOT NULL,
    code           TEXT NOT NULL,
    contact_masked TEXT,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (mediator_id, code)
);
CREATE INDEX IF NOT EXISTS idx_sellers_mediator ON sellers(mediator_id);

-- ---------------------------------------------------------------------------
-- Campaigns & slot requests
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS campaigns (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    mediator_id        UUID NOT NULL REFERENCES mediators(id) ON DELETE CASCADE,
    seller_id          UUID NOT NULL REFERENCES sellers(id) ON DELETE RESTRICT,
    title              TEXT NOT NULL,
    platform           TEXT NOT NULL,
    review_type        TEXT NOT NULL
                       CHECK (review_type IN ('rating', 'text', 'image', 'video', 'exchange', 'order_only', 'negative_review', 'one_star')),
    mrp_paise          INTEGER NOT NULL CHECK (mrp_paise >= 0),
    user_less_paise    INTEGER NOT NULL CHECK (user_less_paise >= 0),
    refund_paise       INTEGER NOT NULL CHECK (refund_paise >= 0),
    return_window_days INTEGER NOT NULL DEFAULT 30 CHECK (return_window_days >= 0),
    product_link       TEXT,
    review_min_days    INTEGER,
    review_max_days    INTEGER,
    refund_timeline    TEXT,
    total_slots        INTEGER NOT NULL CHECK (total_slots > 0),
    remaining_slots    INTEGER NOT NULL CHECK (remaining_slots >= 0),
    rules_text         TEXT,
    custom_fields      JSONB NOT NULL DEFAULT '[]'::jsonb,
    proof_requirements JSONB NOT NULL DEFAULT '{}'::jsonb,
    is_active          BOOLEAN NOT NULL DEFAULT TRUE,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (remaining_slots >= 0 AND remaining_slots <= total_slots)
);
CREATE INDEX IF NOT EXISTS idx_campaigns_mediator_active ON campaigns(mediator_id, is_active);
CREATE INDEX IF NOT EXISTS idx_campaigns_seller ON campaigns(seller_id);

CREATE TABLE IF NOT EXISTS slot_requests (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    campaign_id        UUID NOT NULL REFERENCES campaigns(id) ON DELETE RESTRICT,
    mediator_id        UUID NOT NULL REFERENCES mediators(id) ON DELETE CASCADE,
    buyer_id           UUID NOT NULL REFERENCES buyers(id) ON DELETE CASCADE,
    status             TEXT NOT NULL DEFAULT 'pending'
                       CHECK (status IN ('pending', 'approved', 'rejected', 'expired')),
    reviewer_name      TEXT,
    note               TEXT,
    decided_by_user_id UUID REFERENCES mediator_users(id) ON DELETE SET NULL,
    decided_at         TIMESTAMPTZ,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_slot_requests_mediator_status ON slot_requests(mediator_id, status);
CREATE INDEX IF NOT EXISTS idx_slot_requests_buyer ON slot_requests(buyer_id);
CREATE INDEX IF NOT EXISTS idx_slot_requests_campaign ON slot_requests(campaign_id);

-- ---------------------------------------------------------------------------
-- Orders, proofs & appeals
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS orders (
    id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    mediator_id           UUID NOT NULL REFERENCES mediators(id) ON DELETE CASCADE,
    campaign_id           UUID NOT NULL REFERENCES campaigns(id) ON DELETE RESTRICT,
    seller_id             UUID NOT NULL REFERENCES sellers(id) ON DELETE RESTRICT,
    buyer_id              UUID NOT NULL REFERENCES buyers(id) ON DELETE CASCADE,
    slot_request_id       UUID REFERENCES slot_requests(id) ON DELETE SET NULL,
    marketplace_order_id  TEXT,
    normalized_order_id   TEXT,
    reviewer_name         TEXT,
    paid_amount_paise     INTEGER NOT NULL DEFAULT 0 CHECK (paid_amount_paise >= 0),
    expected_refund_paise INTEGER NOT NULL DEFAULT 0 CHECK (expected_refund_paise >= 0),
    ordered_at            DATE,
    delivered_at          DATE,
    return_due_at         DATE,
    upi_id                TEXT,
    whatsapp_number       TEXT,
    status                TEXT NOT NULL DEFAULT 'REQUESTED'
                          CHECK (status IN (
                              'REQUESTED', 'SLOT_APPROVED', 'ORDER_SUBMITTED', 'REVIEW_SUBMITTED',
                              'RETURN_WINDOW_PENDING', 'FINAL_PROOF_SUBMITTED', 'SELLER_APPROVED',
                              'PAID', 'APPEAL_OPEN', 'REJECTED', 'CANCELLED'
                          )),
    paid_at               DATE,
    payout_method         TEXT,
    payout_ref            TEXT,
    notes                 TEXT,
    custom_field_values   JSONB NOT NULL DEFAULT '{}'::jsonb,
    version               INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
    created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (mediator_id, normalized_order_id),
    CHECK (status <> 'PAID' OR paid_at IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_orders_mediator_status ON orders(mediator_id, status);
CREATE INDEX IF NOT EXISTS idx_orders_buyer ON orders(buyer_id);
CREATE INDEX IF NOT EXISTS idx_orders_seller ON orders(seller_id);
CREATE INDEX IF NOT EXISTS idx_orders_campaign ON orders(campaign_id);
CREATE INDEX IF NOT EXISTS idx_orders_return_due ON orders(mediator_id, return_due_at);
CREATE INDEX IF NOT EXISTS idx_orders_normalized ON orders(normalized_order_id);

CREATE TABLE IF NOT EXISTS order_proofs (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id            UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    mediator_id         UUID NOT NULL REFERENCES mediators(id) ON DELETE CASCADE,
    stage               TEXT NOT NULL
                        CHECK (stage IN ('order', 'review', 'final_no_return', 'seller_feedback', 'appeal')),
    object_key          TEXT NOT NULL,
    mime_type           TEXT NOT NULL
                        CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp')),
    size_bytes          INTEGER NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 3145728),
    sha256_hex          TEXT NOT NULL CHECK (sha256_hex ~ '^[0-9a-f]{64}$'),
    review_url          TEXT,
    verified_status     TEXT NOT NULL DEFAULT 'pending'
                        CHECK (verified_status IN ('pending', 'approved', 'rejected')),
    reviewer_note       TEXT,
    uploaded_by_buyer_id UUID REFERENCES buyers(id) ON DELETE SET NULL,
    uploaded_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_proofs_order ON order_proofs(order_id);
CREATE INDEX IF NOT EXISTS idx_proofs_mediator_status ON order_proofs(mediator_id, verified_status);
CREATE INDEX IF NOT EXISTS idx_proofs_sha256 ON order_proofs(sha256_hex);

CREATE TABLE IF NOT EXISTS appeals (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id           UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    mediator_id        UUID NOT NULL REFERENCES mediators(id) ON DELETE CASCADE,
    buyer_id           UUID NOT NULL REFERENCES buyers(id) ON DELETE CASCADE,
    reason             TEXT NOT NULL,
    status             TEXT NOT NULL DEFAULT 'open'
                       CHECK (status IN ('open', 'under_review', 'resolved', 'rejected')),
    resolution_note    TEXT,
    prior_order_status TEXT,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    resolved_at        TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_appeals_order ON appeals(order_id);
CREATE INDEX IF NOT EXISTS idx_appeals_mediator_status ON appeals(mediator_id, status);

-- ---------------------------------------------------------------------------
-- Sheet-to-portal payout sync
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS sheet_imports (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    mediator_id        UUID NOT NULL REFERENCES mediators(id) ON DELETE CASCADE,
    seller_id          UUID REFERENCES sellers(id) ON DELETE SET NULL,
    filename           TEXT NOT NULL,
    source_type        TEXT NOT NULL DEFAULT 'csv'
                       CHECK (source_type IN ('csv', 'gsheet_export')),
    status             TEXT NOT NULL DEFAULT 'dry_run'
                       CHECK (status IN ('dry_run', 'applied', 'failed')),
    total_rows         INTEGER NOT NULL DEFAULT 0,
    matched_rows       INTEGER NOT NULL DEFAULT 0,
    conflict_rows      INTEGER NOT NULL DEFAULT 0,
    applied_rows       INTEGER NOT NULL DEFAULT 0,
    created_by_user_id UUID REFERENCES mediator_users(id) ON DELETE SET NULL,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    applied_at         TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_sheet_imports_mediator ON sheet_imports(mediator_id, created_at DESC);

CREATE TABLE IF NOT EXISTS sheet_import_rows (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    import_id           UUID NOT NULL REFERENCES sheet_imports(id) ON DELETE CASCADE,
    mediator_id         UUID NOT NULL REFERENCES mediators(id) ON DELETE CASCADE,
    row_index           INTEGER NOT NULL,
    raw_order_id        TEXT,
    normalized_order_id TEXT,
    parsed_paid_date    DATE,
    parsed_amount_paise INTEGER,
    parsed_upi_ref      TEXT,
    match_status        TEXT NOT NULL
                        CHECK (match_status IN (
                            'matched', 'unknown_order', 'already_paid', 'amount_mismatch',
                            'duplicate_in_file', 'invalid_date', 'formula_injection'
                        )),
    conflict_reason     TEXT,
    applied_order_id    UUID REFERENCES orders(id) ON DELETE SET NULL,
    force_override      BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE INDEX IF NOT EXISTS idx_sheet_import_rows_import ON sheet_import_rows(import_id);
CREATE INDEX IF NOT EXISTS idx_sheet_import_rows_mediator ON sheet_import_rows(mediator_id);

-- ---------------------------------------------------------------------------
-- Immutable unit billing ledger
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS billing_periods (
    id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    mediator_id           UUID NOT NULL REFERENCES mediators(id) ON DELETE CASCADE,
    period_start          DATE NOT NULL,
    period_end            DATE NOT NULL,
    rate_paise_per_deal   INTEGER NOT NULL CHECK (rate_paise_per_deal >= 0),
    completed_deal_count  INTEGER NOT NULL DEFAULT 0 CHECK (completed_deal_count >= 0),
    amount_paise          INTEGER NOT NULL DEFAULT 0 CHECK (amount_paise >= 0),
    status                TEXT NOT NULL DEFAULT 'draft'
                          CHECK (status IN ('draft', 'invoiced', 'paid', 'grace_warning', 'soft_locked', 'hard_locked')),
    due_at                DATE,
    paid_at               DATE,
    invoice_ref           TEXT,
    created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (period_end >= period_start),
    UNIQUE (mediator_id, period_start, period_end)
);
CREATE INDEX IF NOT EXISTS idx_billing_periods_mediator ON billing_periods(mediator_id, status);

CREATE TABLE IF NOT EXISTS billing_ledger_entries (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    mediator_id       UUID NOT NULL REFERENCES mediators(id) ON DELETE CASCADE,
    order_id          UUID NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
    billing_period_id UUID REFERENCES billing_periods(id) ON DELETE RESTRICT,
    amount_paise      INTEGER NOT NULL CHECK (amount_paise >= 0),
    locked_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (mediator_id, order_id)
);
CREATE INDEX IF NOT EXISTS idx_billing_ledger_mediator_period ON billing_ledger_entries(mediator_id, billing_period_id);

-- ---------------------------------------------------------------------------
-- Audit logs (append-only)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS audit_logs (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    mediator_id UUID REFERENCES mediators(id) ON DELETE SET NULL,
    actor_type  TEXT NOT NULL CHECK (actor_type IN ('buyer', 'mediator_user', 'platform_admin', 'system')),
    actor_id    UUID,
    entity_type TEXT NOT NULL,
    entity_id   UUID,
    action      TEXT NOT NULL,
    source      TEXT NOT NULL DEFAULT 'portal'
                CHECK (source IN ('portal', 'sheet_sync', 'SHEET_SYNC', 'billing_job', 'admin')),
    before_json JSONB,
    after_json  JSONB,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_audit_logs_mediator ON audit_logs(mediator_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_entity ON audit_logs(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);

-- ---------------------------------------------------------------------------
-- OTP challenges & idempotency keys
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS otp_challenges (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    phone_e164  TEXT NOT NULL,
    code_hash   TEXT NOT NULL,
    expires_at  TIMESTAMPTZ NOT NULL,
    attempts    INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    consumed_at TIMESTAMPTZ,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_otp_phone_created ON otp_challenges(phone_e164, created_at DESC);

CREATE TABLE IF NOT EXISTS idempotency_keys (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    actor_key       TEXT NOT NULL,
    endpoint        TEXT NOT NULL,
    idempotency_key TEXT NOT NULL,
    request_hash    TEXT NOT NULL,
    status_code     INTEGER NOT NULL,
    response_json   JSONB NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (actor_key, endpoint, idempotency_key)
);

-- ---------------------------------------------------------------------------
-- Immutability guards
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION mirex_block_audit_mutation()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'audit_logs is append-only';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON audit_logs;
CREATE TRIGGER trg_audit_logs_immutable
BEFORE UPDATE OR DELETE ON audit_logs
FOR EACH ROW EXECUTE FUNCTION mirex_block_audit_mutation();

CREATE OR REPLACE FUNCTION mirex_guard_billing_ledger()
RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'billing_ledger_entries are immutable';
    END IF;
    -- Once attached to a billing period the row can never be changed.
    IF OLD.billing_period_id IS NOT NULL THEN
        RAISE EXCEPTION 'billing_ledger_entries are immutable once attached to a billing period';
    END IF;
    -- Before attachment, only billing_period_id may be set (NULL -> period).
    IF NEW.order_id <> OLD.order_id
       OR NEW.mediator_id <> OLD.mediator_id
       OR NEW.amount_paise <> OLD.amount_paise
       OR NEW.locked_at <> OLD.locked_at THEN
        RAISE EXCEPTION 'billing_ledger_entries core fields are immutable';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_billing_ledger_immutable ON billing_ledger_entries;
CREATE TRIGGER trg_billing_ledger_immutable
BEFORE UPDATE OR DELETE ON billing_ledger_entries
FOR EACH ROW EXECUTE FUNCTION mirex_guard_billing_ledger();

COMMIT;

-- ===========================================================================
-- Migration 002_auth_email_oauth (mirrored from infra/migrations/002_auth_email_oauth.sql)
-- buyers: optional phone_e164/whatsapp_number, verified email unique (case-insensitive), google_sub
-- otp_challenges: channel (email|sms), email target, optional phone_e164
-- ===========================================================================

BEGIN;

ALTER TABLE buyers ALTER COLUMN phone_e164 DROP NOT NULL;
ALTER TABLE buyers ADD COLUMN IF NOT EXISTS whatsapp_number TEXT;
ALTER TABLE buyers ADD COLUMN IF NOT EXISTS google_sub TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS uq_buyers_email_lower
    ON buyers (lower(email)) WHERE email IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_buyers_google_sub
    ON buyers (google_sub) WHERE google_sub IS NOT NULL;

ALTER TABLE otp_challenges ALTER COLUMN phone_e164 DROP NOT NULL;
ALTER TABLE otp_challenges ADD COLUMN IF NOT EXISTS channel TEXT NOT NULL DEFAULT 'sms';
ALTER TABLE otp_challenges ADD COLUMN IF NOT EXISTS email TEXT;

ALTER TABLE otp_challenges DROP CONSTRAINT IF EXISTS otp_challenges_channel_check;
ALTER TABLE otp_challenges
    ADD CONSTRAINT otp_challenges_channel_check CHECK (channel IN ('email', 'sms'));

ALTER TABLE otp_challenges DROP CONSTRAINT IF EXISTS otp_challenges_target_check;
ALTER TABLE otp_challenges
    ADD CONSTRAINT otp_challenges_target_check CHECK (
        (channel = 'email' AND email IS NOT NULL)
        OR (channel = 'sms' AND phone_e164 IS NOT NULL)
    );

CREATE INDEX IF NOT EXISTS idx_otp_email_created ON otp_challenges (email, created_at DESC);

COMMIT;

-- ===========================================================================
-- Migration 004_auth_rate_limits (mirrored from infra/migrations/004_auth_rate_limits.sql)
-- Durable fixed-window auth rate limit counters (survive restarts / cold starts).
-- ===========================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS auth_rate_limits (
    bucket_key        TEXT PRIMARY KEY,
    window_started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    hit_count         INTEGER NOT NULL DEFAULT 0 CHECK (hit_count >= 0)
);
CREATE INDEX IF NOT EXISTS idx_auth_rate_limits_window ON auth_rate_limits(window_started_at);

COMMIT;
