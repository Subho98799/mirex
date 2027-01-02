-- Rollback for migration 005_campaign_terms

BEGIN;

UPDATE campaigns
SET review_type = 'rating'
WHERE review_type NOT IN ('rating', 'text', 'image', 'video', 'exchange');

ALTER TABLE campaigns DROP CONSTRAINT IF EXISTS campaigns_review_timeline_check;
ALTER TABLE campaigns DROP COLUMN IF EXISTS refund_timeline;
ALTER TABLE campaigns DROP COLUMN IF EXISTS review_max_days;
ALTER TABLE campaigns DROP COLUMN IF EXISTS review_min_days;
ALTER TABLE campaigns DROP COLUMN IF EXISTS product_link;

ALTER TABLE campaigns DROP CONSTRAINT IF EXISTS campaigns_review_type_check;
ALTER TABLE campaigns ADD CONSTRAINT campaigns_review_type_check
    CHECK (review_type IN ('rating', 'text', 'image', 'video', 'exchange'));

ALTER TABLE campaigns ADD CONSTRAINT campaigns_platform_check
    CHECK (platform IN ('amazon', 'flipkart', 'nykaa', 'blinkit', 'zepto', 'myntra', 'other'));

COMMIT;
