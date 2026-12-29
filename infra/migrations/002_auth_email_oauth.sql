-- MIREX — Auth upgrade: Google OAuth + Email OTP (SMS OTP stays dormant behind a flag)
-- Migration: 002_auth_email_oauth
-- - buyers: optional phone_e164/whatsapp_number, verified email unique (case-insensitive), google_sub
-- - otp_challenges: channel (email|sms), email target, optional phone_e164

BEGIN;

-- ---------------------------------------------------------------------------
-- Buyers: email-first identities (Google OAuth / Email OTP) with optional phone
-- ---------------------------------------------------------------------------
ALTER TABLE buyers ALTER COLUMN phone_e164 DROP NOT NULL;
ALTER TABLE buyers ADD COLUMN IF NOT EXISTS whatsapp_number TEXT;
ALTER TABLE buyers ADD COLUMN IF NOT EXISTS google_sub TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS uq_buyers_email_lower
    ON buyers (lower(email)) WHERE email IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_buyers_google_sub
    ON buyers (google_sub) WHERE google_sub IS NOT NULL;

-- ---------------------------------------------------------------------------
-- OTP challenges: support email + sms channels
-- ---------------------------------------------------------------------------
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
