-- Farming Operations: EPA product catalog, label evidence and state registration checks.
-- Adds farm_catalog tables and optional columns on farm_products and farm_product_uses.
-- Safe to run more than once.

CREATE TABLE IF NOT EXISTS farm_catalog_imports (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  status varchar(20) NOT NULL DEFAULT 'running',
  product_count integer,
  message text,
  started_by varchar,
  CONSTRAINT ck_farm_catalog_import_status CHECK (status IN ('running', 'completed', 'failed'))
);

CREATE TABLE IF NOT EXISTS farm_catalog_products (
  epa_reg_no varchar(40) PRIMARY KEY,
  name text NOT NULL,
  other_names text[] NOT NULL DEFAULT '{}',
  product_type varchar(30) NOT NULL,
  active_ingredients jsonb NOT NULL DEFAULT '[]'::jsonb,
  signal_word varchar(30),
  restricted_use boolean,
  epa_status varchar(40) NOT NULL,
  crops text[] NOT NULL DEFAULT '{}',
  common_in_guides text[] NOT NULL DEFAULT '{}',
  import_id varchar NOT NULL REFERENCES farm_catalog_imports(id) ON DELETE RESTRICT,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_farm_catalog_crops ON farm_catalog_products USING gin (crops);

CREATE INDEX IF NOT EXISTS idx_farm_catalog_name ON farm_catalog_products (lower(name));

ALTER TABLE farm_products ADD COLUMN IF NOT EXISTS ppe text;

ALTER TABLE farm_products ADD COLUMN IF NOT EXISTS pollinator_warning text;

ALTER TABLE farm_products ADD COLUMN IF NOT EXISTS field_signs_required boolean;

ALTER TABLE farm_products ADD COLUMN IF NOT EXISTS state_registration_status varchar(20);

ALTER TABLE farm_products ADD COLUMN IF NOT EXISTS state_registration_expires date;

ALTER TABLE farm_products ADD COLUMN IF NOT EXISTS state_restricted_use boolean;

ALTER TABLE farm_products ADD COLUMN IF NOT EXISTS state_checked_by varchar;

ALTER TABLE farm_products ADD COLUMN IF NOT EXISTS state_checked_at timestamptz;

ALTER TABLE farm_product_uses ADD COLUMN IF NOT EXISTS label_evidence jsonb NOT NULL DEFAULT '{}'::jsonb;
