-- Farming Operations: label rules that go beyond re-entry and harvest times.
-- Adds optional columns only. Safe to run more than once. Runs after 021.

ALTER TABLE farm_products ADD COLUMN IF NOT EXISTS respirator text;

ALTER TABLE farm_products ADD COLUMN IF NOT EXISTS worker_notice varchar(20)
  CONSTRAINT ck_farm_product_worker_notice CHECK (worker_notice IS NULL OR worker_notice IN ('oral', 'signs', 'both', 'either'));

ALTER TABLE farm_products ADD COLUMN IF NOT EXISTS after_spray_duties jsonb NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE farm_products ADD COLUMN IF NOT EXISTS mix_conflicts jsonb NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE farm_product_uses ADD COLUMN IF NOT EXISTS application_type varchar(30) NOT NULL DEFAULT 'foliar';

ALTER TABLE farm_product_uses ADD COLUMN IF NOT EXISTS season_basis varchar(30);

ALTER TABLE farm_product_uses ADD COLUMN IF NOT EXISTS variety_warnings text;
