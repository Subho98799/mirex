-- MIREX — Campaign terms: product link, review/refund timelines, flexible platform and review types
-- Migration: 005_campaign_terms
-- - campaigns.platform: free text (common platforms plus custom entry)
-- - campaigns.review_type: add order_only, negative_review, one_star
-- - campaigns.product_link: buyer-facing product URL
-- - campaigns.review_min_days / review_max_days: allowed review window after delivery
-- - campaigns.refund_timeline: optional payout timeline text

BEGIN;

ALTER TABLE campaigns DROP CONSTRAINT IF EXISTS campaigns_platform_check;

ALTER TABLE campaigns DROP CONSTRAINT IF EXISTS campaigns_review_type_check;
ALTER TABLE campaigns ADD CONSTRAINT campaigns_review_type_check
    CHECK (review_type IN ('rating', 'text', 'image', 'video', 'exchange', 'order_only', 'negative_review', 'one_star'));

ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS product_link TEXT;
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS review_min_days INTEGER;
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS review_max_days INTEGER;
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS refund_timeline TEXT;

ALTER TABLE campaigns DROP CONSTRAINT IF EXISTS campaigns_review_timeline_check;
ALTER TABLE campaigns ADD CONSTRAINT campaigns_review_timeline_check
    CHECK (
        (review_min_days IS NULL OR review_min_days >= 0)
        AND (review_max_days IS NULL OR review_max_days >= 0)
        AND (review_min_days IS NULL OR review_max_days IS NULL OR review_max_days >= review_min_days)
    );

COMMIT;
