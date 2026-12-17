-- Farming Operations: reference notes the suggestion step can look up later.
-- Adds tables only. Safe to run more than once. Runs after 022.

CREATE TABLE IF NOT EXISTS farm_reference_sources (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  name varchar(200) NOT NULL,
  url text NOT NULL,
  crops text[] NOT NULL DEFAULT '{}',
  topics text[] NOT NULL DEFAULT '{}',
  terms_allowed boolean NOT NULL DEFAULT false,
  terms_note text,
  approved boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT false,
  content_hash varchar(64),
  last_checked_at timestamp,
  last_status text,
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS farm_reference_notes (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id varchar NOT NULL REFERENCES farm_reference_sources(id) ON DELETE RESTRICT,
  crop varchar(40),
  topic text,
  growth_stage varchar(80),
  advice text NOT NULL,
  products_mentioned text[] NOT NULL DEFAULT '{}',
  page_title text,
  link text,
  quoted_line text,
  read_on date,
  published_on date,
  status varchar(20) NOT NULL DEFAULT 'pending',
  replaces_id varchar,
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now(),
  CONSTRAINT ck_farm_reference_note_status CHECK (status IN ('pending', 'approved', 'retired'))
);
