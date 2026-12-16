-- Farming Operations: scouts, scouting reports, their pages, and findings.
-- Adds new tables only. Safe to run more than once. Runs after 020.

CREATE TABLE IF NOT EXISTS farm_scouts (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  name varchar(120) NOT NULL,
  company varchar(160),
  emails text[] NOT NULL DEFAULT '{}',
  phone varchar(40),
  active boolean NOT NULL DEFAULT true,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_farm_scout_name ON farm_scouts (lower(name));

CREATE TABLE IF NOT EXISTS farm_scout_reports (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  scout_id varchar REFERENCES farm_scouts(id) ON DELETE RESTRICT,
  kind varchar(20) NOT NULL,
  source varchar(20) NOT NULL,
  title varchar(300) NOT NULL,
  report_date date NOT NULL,
  sent_at timestamptz,
  message_id varchar(500),
  location_id varchar REFERENCES farm_locations(id) ON DELETE RESTRICT,
  body_text text,
  ai_text text,
  import_note text,
  status varchar(20) NOT NULL DEFAULT 'draft',
  confirmed_by varchar,
  confirmed_at timestamptz,
  replaces_id varchar REFERENCES farm_scout_reports(id) ON DELETE RESTRICT,
  change_reason text,
  created_by varchar,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_farm_scout_report_kind CHECK (kind IN ('farm', 'general')),
  CONSTRAINT ck_farm_scout_report_source CHECK (source IN ('email', 'upload', 'typed')),
  CONSTRAINT ck_farm_scout_report_status CHECK (status IN ('draft', 'confirmed', 'replaced')),
  CONSTRAINT ck_farm_scout_report_confirmed CHECK (
    status <> 'confirmed' OR (
      confirmed_at IS NOT NULL AND body_text IS NOT NULL
      AND (kind = 'general' OR location_id IS NOT NULL)
    )
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_farm_scout_report_message ON farm_scout_reports (message_id) WHERE message_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_farm_scout_reports_date ON farm_scout_reports (report_date);

CREATE TABLE IF NOT EXISTS farm_scout_report_pages (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id varchar NOT NULL REFERENCES farm_scout_reports(id) ON DELETE RESTRICT,
  document_id varchar NOT NULL REFERENCES farm_documents(id) ON DELETE RESTRICT,
  page_number integer NOT NULL,
  CONSTRAINT uq_farm_scout_page UNIQUE (report_id, page_number),
  CONSTRAINT ck_farm_scout_page CHECK (page_number >= 1)
);

CREATE TABLE IF NOT EXISTS farm_scout_findings (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id varchar NOT NULL REFERENCES farm_scout_reports(id) ON DELETE RESTRICT,
  block_id varchar REFERENCES farm_blocks(id) ON DELETE RESTRICT,
  block_as_written varchar(200),
  crop varchar(30),
  problem_key varchar(80),
  problem_text varchar(200),
  amount_seen varchar(200),
  growth_stage varchar(120),
  advice text,
  quote text NOT NULL,
  ai_version jsonb,
  status varchar(20) NOT NULL DEFAULT 'draft',
  confirmed_by varchar,
  confirmed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_farm_scout_finding_status CHECK (status IN ('draft', 'confirmed', 'dismissed')),
  CONSTRAINT ck_farm_scout_finding_problem CHECK (problem_key IS NOT NULL OR problem_text IS NOT NULL),
  CONSTRAINT ck_farm_scout_finding_confirmed CHECK (status <> 'confirmed' OR confirmed_at IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_farm_scout_findings_report ON farm_scout_findings (report_id);

CREATE INDEX IF NOT EXISTS idx_farm_scout_findings_block ON farm_scout_findings (block_id);
