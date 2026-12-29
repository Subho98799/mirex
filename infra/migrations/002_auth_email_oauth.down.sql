-- Rollback for 002_auth_email_oauth.sql.
-- NOTE: destructive for email/Google-only buyers (phone_e164 IS NULL) because the
-- pre-002 schema requires buyers.phone_e164 NOT NULL. Back up before rolling back
-- in an environment that already has email/Google buyers.
BEGIN;

DROP INDEX IF EXISTS idx_otp_email_created;
ALTER TABLE otp_challenges DROP CONSTRAINT IF EXISTS otp_challenges_target_check;
ALTER TABLE otp_challenges DROP CONSTRAINT IF EXISTS otp_challenges_channel_check;
ALTER TABLE otp_challenges DROP COLUMN IF EXISTS email;
ALTER TABLE otp_challenges DROP COLUMN IF EXISTS channel;

DELETE FROM otp_challenges WHERE phone_e164 IS NULL;
ALTER TABLE otp_challenges ALTER COLUMN phone_e164 SET NOT NULL;

DROP INDEX IF EXISTS uq_buyers_email_lower;
DROP INDEX IF EXISTS uq_buyers_google_sub;
DELETE FROM buyers WHERE phone_e164 IS NULL;
ALTER TABLE buyers ALTER COLUMN phone_e164 SET NOT NULL;
ALTER TABLE buyers DROP COLUMN IF EXISTS google_sub;
ALTER TABLE buyers DROP COLUMN IF EXISTS whatsapp_number;

COMMIT;
