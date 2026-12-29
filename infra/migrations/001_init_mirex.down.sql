-- Rollback for 001_init_mirex.sql. Drops objects in dependency-safe order.
BEGIN;

DROP TRIGGER IF EXISTS trg_billing_ledger_immutable ON billing_ledger_entries;
DROP FUNCTION IF EXISTS mirex_guard_billing_ledger();
DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON audit_logs;
DROP FUNCTION IF EXISTS mirex_block_audit_mutation();

DROP TABLE IF EXISTS idempotency_keys;
DROP TABLE IF EXISTS otp_challenges;
DROP TABLE IF EXISTS audit_logs;
DROP TABLE IF EXISTS billing_ledger_entries;
DROP TABLE IF EXISTS billing_periods;
DROP TABLE IF EXISTS sheet_import_rows;
DROP TABLE IF EXISTS sheet_imports;
DROP TABLE IF EXISTS appeals;
DROP TABLE IF EXISTS order_proofs;
DROP TABLE IF EXISTS orders;
DROP TABLE IF EXISTS slot_requests;
DROP TABLE IF EXISTS campaigns;
DROP TABLE IF EXISTS sellers;
DROP TABLE IF EXISTS buyer_mediator_memberships;
DROP TABLE IF EXISTS buyers;
DROP TABLE IF EXISTS platform_admins;
DROP TABLE IF EXISTS mediator_users;
DROP TABLE IF EXISTS mediators;

COMMIT;
