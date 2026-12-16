-- Farming Operations: search products by fruit, problem, resistance group and cost per acre.
-- Adds optional columns only. Safe to run more than once. Runs after 019.

ALTER TABLE farm_catalog_products ADD COLUMN IF NOT EXISTS problems text[] NOT NULL DEFAULT '{}';

ALTER TABLE farm_catalog_products ADD COLUMN IF NOT EXISTS epa_pests text[] NOT NULL DEFAULT '{}';

ALTER TABLE farm_catalog_products ADD COLUMN IF NOT EXISTS resistance_groups text[] NOT NULL DEFAULT '{}';

CREATE INDEX IF NOT EXISTS idx_farm_catalog_problems ON farm_catalog_products USING gin (problems);

CREATE INDEX IF NOT EXISTS idx_farm_catalog_groups ON farm_catalog_products USING gin (resistance_groups);

ALTER TABLE farm_products ADD COLUMN IF NOT EXISTS unit_cost_as_of date;

ALTER TABLE farm_products ADD COLUMN IF NOT EXISTS unit_cost_source varchar(200);

CREATE INDEX IF NOT EXISTS idx_farm_use_targets ON farm_product_uses USING gin (targets);
