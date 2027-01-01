-- Rollback for migration 004_auth_rate_limits

BEGIN;

DROP TABLE IF EXISTS auth_rate_limits;

COMMIT;
