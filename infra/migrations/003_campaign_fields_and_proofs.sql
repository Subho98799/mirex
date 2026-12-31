-- MIREX — Mediator-managed deal fields, configurable proof stages, seller feedback proof
-- Migration: 003_campaign_fields_and_proofs
-- - campaigns.custom_fields: JSONB array of field definitions (key, label, field_type, required, ...)
-- - campaigns.proof_requirements: JSONB per-stage config {enabled, required}
-- - orders.custom_field_values: JSONB map of filled values
-- - order_proofs.stage: allow seller_feedback proof screenshots

BEGIN;

ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS custom_fields JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS proof_requirements JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS custom_field_values JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE order_proofs DROP CONSTRAINT IF EXISTS order_proofs_stage_check;
ALTER TABLE order_proofs ADD CONSTRAINT order_proofs_stage_check
    CHECK (stage IN ('order', 'review', 'final_no_return', 'seller_feedback', 'appeal'));

COMMIT;
