-- Rollback for migration 003_campaign_fields_and_proofs
-- Drops custom deal fields, proof requirement config, and seller_feedback proofs.

BEGIN;

DELETE FROM order_proofs WHERE stage = 'seller_feedback';

ALTER TABLE order_proofs DROP CONSTRAINT IF EXISTS order_proofs_stage_check;
ALTER TABLE order_proofs ADD CONSTRAINT order_proofs_stage_check
    CHECK (stage IN ('order', 'review', 'final_no_return', 'appeal'));

ALTER TABLE campaigns DROP COLUMN IF EXISTS custom_fields;
ALTER TABLE campaigns DROP COLUMN IF EXISTS proof_requirements;
ALTER TABLE orders DROP COLUMN IF EXISTS custom_field_values;

COMMIT;
