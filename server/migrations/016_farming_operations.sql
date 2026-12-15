-- Farming Operations: blocks, plantings, products, spray records, WPS posting.
-- Adds new farm_ tables only. Changes no existing table. Safe to run more than once.

CREATE TABLE IF NOT EXISTS farm_settings (
  id varchar PRIMARY KEY DEFAULT 'default',
  establishment_name varchar NOT NULL DEFAULT 'Nashoba Valley Winery',
  posting_location varchar,
  insurer_name varchar,
  insurance_amount numeric(14, 2),
  map_center_lat numeric(9, 6),
  map_center_lng numeric(9, 6),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_farm_settings_single CHECK (id = 'default')
);

INSERT INTO farm_settings (id) VALUES ('default') ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS farm_documents (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  kind varchar(20) NOT NULL,
  filename text NOT NULL,
  mime_type varchar NOT NULL,
  file_size integer NOT NULL,
  content bytea NOT NULL,
  uploaded_by_id varchar,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_farm_document_kind CHECK (kind IN ('label', 'sds', 'photo', 'other'))
);

CREATE TABLE IF NOT EXISTS farm_blocks (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  code varchar(20) NOT NULL UNIQUE,
  name varchar NOT NULL,
  crop varchar(30) NOT NULL,
  parent_block_id varchar REFERENCES farm_blocks(id) ON DELETE RESTRICT,
  boundary jsonb,
  mapped_acres numeric(8, 3),
  acres numeric(8, 3) NOT NULL,
  row_spacing_ft numeric(6, 2),
  plant_spacing_ft numeric(6, 2),
  planted_year integer,
  open_to_pyo boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_farm_block_acres CHECK (acres > 0)
);

CREATE TABLE IF NOT EXISTS farm_rows (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  block_id varchar NOT NULL REFERENCES farm_blocks(id) ON DELETE RESTRICT,
  row_label varchar(20) NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  line jsonb,
  length_ft numeric(8, 1),
  CONSTRAINT uq_farm_row UNIQUE (block_id, row_label)
);

CREATE TABLE IF NOT EXISTS farm_plantings (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  block_id varchar NOT NULL REFERENCES farm_blocks(id) ON DELETE RESTRICT,
  row_id varchar REFERENCES farm_rows(id) ON DELETE RESTRICT,
  variety varchar NOT NULL,
  rootstock varchar,
  plant_count integer,
  planted_year integer,
  position_note varchar,
  removed_on date,
  notes text
);

CREATE INDEX IF NOT EXISTS idx_farm_plantings_block ON farm_plantings(block_id);

CREATE TABLE IF NOT EXISTS farm_products (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  name varchar NOT NULL,
  product_type varchar(30) NOT NULL,
  is_pesticide boolean NOT NULL DEFAULT true,
  epa_reg_no varchar(40),
  epa_exempt boolean NOT NULL DEFAULT false,
  active_ingredients jsonb NOT NULL DEFAULT '[]'::jsonb,
  resistance_groups text[] NOT NULL DEFAULT '{}',
  signal_word varchar(20),
  restricted_use boolean NOT NULL DEFAULT false,
  stock_unit varchar(20) NOT NULL,
  unit_cost numeric(12, 4),
  label_document_id varchar REFERENCES farm_documents(id),
  sds_document_id varchar REFERENCES farm_documents(id),
  label_verified_by varchar,
  label_verified_at timestamptz,
  active boolean NOT NULL DEFAULT true,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_farm_product_epa CHECK (NOT is_pesticide OR epa_exempt OR epa_reg_no IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS farm_product_uses (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id varchar NOT NULL REFERENCES farm_products(id) ON DELETE RESTRICT,
  crop varchar(30) NOT NULL,
  targets text[] NOT NULL DEFAULT '{}',
  rate_min numeric(12, 4),
  rate_max numeric(12, 4),
  rate_unit varchar(20) NOT NULL,
  rei_hours numeric(6, 1),
  activity_rei jsonb NOT NULL DEFAULT '[]'::jsonb,
  phi_days integer,
  min_interval_days integer,
  max_applications_per_season integer,
  max_amount_per_acre_per_season numeric(12, 4),
  label_notes text,
  CONSTRAINT uq_farm_product_use UNIQUE (product_id, crop),
  CONSTRAINT ck_farm_use_rates CHECK (rate_min IS NULL OR rate_max IS NULL OR rate_min <= rate_max),
  CONSTRAINT ck_farm_use_intervals CHECK (COALESCE(rei_hours, 0) >= 0 AND COALESCE(phi_days, 0) >= 0)
);

CREATE TABLE IF NOT EXISTS farm_applicators (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name varchar NOT NULL,
  platform_user_id varchar REFERENCES platform_users(id) ON DELETE SET NULL,
  staff_id varchar REFERENCES staff_reporting_staff(id) ON DELETE SET NULL,
  license_type varchar(40),
  license_number varchar(40),
  license_expires date,
  wps_trained_on date,
  active boolean NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS farm_sprayers (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  name varchar NOT NULL,
  maintenance_asset_id varchar REFERENCES maintenance_assets(id) ON DELETE SET NULL,
  tank_gallons numeric(8, 1) NOT NULL,
  default_gpa numeric(8, 1),
  last_calibrated_on date,
  calibration_notes text,
  active boolean NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS farm_sprays (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  client_ref varchar NOT NULL UNIQUE,
  spray_number serial UNIQUE,
  status varchar(20) NOT NULL DEFAULT 'draft',
  started_at timestamptz,
  ended_at timestamptz,
  applicator_id varchar REFERENCES farm_applicators(id),
  planned_by_id varchar REFERENCES farm_applicators(id),
  applicator_snapshot jsonb,
  sprayer_id varchar REFERENCES farm_sprayers(id),
  method varchar(40),
  purpose text,
  gallons_per_acre numeric(8, 1),
  total_water_gallons numeric(10, 1),
  wind_mph numeric(5, 1),
  wind_direction varchar(5),
  temperature_f numeric(5, 1),
  humidity_pct numeric(5, 1),
  pollution_incident boolean,
  pollution_details text,
  illness_reported boolean,
  illness_details text,
  insurer_name varchar,
  insurance_amount numeric(14, 2),
  notes text,
  exceptions jsonb NOT NULL DEFAULT '[]'::jsonb,
  amends_spray_id varchar REFERENCES farm_sprays(id),
  amendment_reason text,
  imported boolean NOT NULL DEFAULT false,
  void_reason text,
  voided_at timestamptz,
  created_by_id varchar,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_farm_spray_status CHECK (status IN ('draft', 'in_progress', 'completed', 'void')),
  CONSTRAINT ck_farm_spray_times CHECK (ended_at IS NULL OR (started_at IS NOT NULL AND ended_at >= started_at)),
  CONSTRAINT ck_farm_spray_complete CHECK (
    status <> 'completed' OR (
      started_at IS NOT NULL AND ended_at IS NOT NULL AND applicator_id IS NOT NULL
      AND applicator_snapshot IS NOT NULL AND method IS NOT NULL AND purpose IS NOT NULL
      AND pollution_incident IS NOT NULL AND illness_reported IS NOT NULL
    )
  ),
  CONSTRAINT ck_farm_spray_void CHECK (status <> 'void' OR void_reason IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_farm_sprays_started ON farm_sprays(started_at);

CREATE INDEX IF NOT EXISTS idx_farm_sprays_status ON farm_sprays(status);

CREATE TABLE IF NOT EXISTS farm_spray_products (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  spray_id varchar NOT NULL REFERENCES farm_sprays(id) ON DELETE RESTRICT,
  product_id varchar NOT NULL REFERENCES farm_products(id),
  rate numeric(12, 4) NOT NULL,
  rate_unit varchar(20) NOT NULL,
  total_amount numeric(14, 4) NOT NULL,
  total_unit varchar(20) NOT NULL,
  unit_cost numeric(12, 4),
  product_snapshot jsonb NOT NULL,
  CONSTRAINT uq_farm_spray_product UNIQUE (spray_id, product_id),
  CONSTRAINT ck_farm_spray_amount CHECK (rate > 0 AND total_amount > 0)
);

CREATE TABLE IF NOT EXISTS farm_spray_blocks (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  spray_id varchar NOT NULL REFERENCES farm_sprays(id) ON DELETE RESTRICT,
  block_id varchar NOT NULL REFERENCES farm_blocks(id),
  coverage varchar(20) NOT NULL DEFAULT 'full',
  row_labels text[] NOT NULL DEFAULT '{}',
  treated_acres numeric(8, 3) NOT NULL,
  block_snapshot jsonb NOT NULL,
  rei_hours numeric(6, 1),
  rei_clears_at timestamptz,
  phi_days integer,
  harvest_clears_on date,
  clearance_detail jsonb NOT NULL DEFAULT '[]'::jsonb,
  CONSTRAINT uq_farm_spray_block UNIQUE (spray_id, block_id),
  CONSTRAINT ck_farm_spray_coverage CHECK (coverage IN ('full', 'alternate_row', 'selected_rows', 'spot')),
  CONSTRAINT ck_farm_spray_acres CHECK (treated_acres > 0)
);

CREATE INDEX IF NOT EXISTS idx_farm_spray_blocks_block ON farm_spray_blocks(block_id);

CREATE TABLE IF NOT EXISTS farm_wps_postings (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  spray_id varchar NOT NULL UNIQUE REFERENCES farm_sprays(id) ON DELETE RESTRICT,
  post_by timestamptz NOT NULL,
  posted_at timestamptz,
  posted_by varchar,
  display_until timestamptz,
  retain_until date,
  removed_at timestamptz
);
