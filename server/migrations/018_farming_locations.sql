-- Farming Operations: several farm locations that do not touch each other.
-- Adds farm_locations, one optional column on farm_blocks and one flag on farm_sprays.
-- One location is always the main farm. It starts as a square sample farm for practice,
-- unless blocks were already drawn. Safe to run more than once.

CREATE TABLE IF NOT EXISTS farm_locations (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  name varchar(120) NOT NULL,
  address varchar(200),
  town varchar(100),
  state varchar(2),
  zip varchar(10),
  center_lat numeric(9, 6),
  center_lng numeric(9, 6),
  map_zoom integer,
  posting_location varchar,
  sort_order integer NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_farm_location_center CHECK ((center_lat IS NULL) = (center_lng IS NULL)),
  CONSTRAINT ck_farm_location_zoom CHECK (map_zoom IS NULL OR map_zoom BETWEEN 1 AND 22)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_farm_location_name ON farm_locations (lower(name));

ALTER TABLE farm_blocks ADD COLUMN IF NOT EXISTS location_id varchar REFERENCES farm_locations(id) ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS idx_farm_blocks_location ON farm_blocks(location_id);

ALTER TABLE farm_locations ADD COLUMN IF NOT EXISTS boundary jsonb;

ALTER TABLE farm_locations ADD COLUMN IF NOT EXISTS mapped_acres numeric(8, 3);

ALTER TABLE farm_locations ADD COLUMN IF NOT EXISTS is_sample boolean NOT NULL DEFAULT false;

ALTER TABLE farm_locations ADD COLUMN IF NOT EXISTS is_base boolean NOT NULL DEFAULT false
  CONSTRAINT ck_farm_location_base_active CHECK (NOT is_base OR active);

ALTER TABLE farm_locations ADD COLUMN IF NOT EXISTS replaced_by_id varchar REFERENCES farm_locations(id) ON DELETE RESTRICT;

CREATE UNIQUE INDEX IF NOT EXISTS uq_farm_location_one_base ON farm_locations (is_base) WHERE is_base;

ALTER TABLE farm_sprays ADD COLUMN IF NOT EXISTS is_practice boolean NOT NULL DEFAULT false;

-- Blocks were already drawn: make a real home farm, with no outline yet.
INSERT INTO farm_locations (name, center_lat, center_lng, posting_location, is_base)
SELECT 'Home farm',
       CASE WHEN map_center_lng IS NULL THEN NULL ELSE map_center_lat END,
       CASE WHEN map_center_lat IS NULL THEN NULL ELSE map_center_lng END,
       posting_location, true
FROM farm_settings
WHERE id = 'default'
  AND NOT EXISTS (SELECT 1 FROM farm_locations)
  AND EXISTS (SELECT 1 FROM farm_blocks);

-- No blocks yet: make a square sample farm of about 40 acres at the saved map center,
-- or near Bolton, Massachusetts when no center was saved.
INSERT INTO farm_locations (name, center_lat, center_lng, map_zoom, boundary, mapped_acres, is_sample, is_base)
SELECT 'Sample farm', c.lat, c.lng, 16,
       jsonb_build_object('type', 'Polygon', 'coordinates', jsonb_build_array(jsonb_build_array(
         jsonb_build_array(round(c.lng - h.dlng, 6), round(c.lat - h.dlat, 6)),
         jsonb_build_array(round(c.lng + h.dlng, 6), round(c.lat - h.dlat, 6)),
         jsonb_build_array(round(c.lng + h.dlng, 6), round(c.lat + h.dlat, 6)),
         jsonb_build_array(round(c.lng - h.dlng, 6), round(c.lat + h.dlat, 6)),
         jsonb_build_array(round(c.lng - h.dlng, 6), round(c.lat - h.dlat, 6))
       ))),
       40, true, true
FROM (
  SELECT CASE WHEN map_center_lat IS NULL OR map_center_lng IS NULL THEN 42.433 ELSE map_center_lat END AS lat,
         CASE WHEN map_center_lat IS NULL OR map_center_lng IS NULL THEN -71.607 ELSE map_center_lng END AS lng
  FROM farm_settings WHERE id = 'default'
) c
CROSS JOIN LATERAL (
  SELECT 0.001807::numeric AS dlat, (0.001807 / cos(radians(c.lat::float8)))::numeric AS dlng
) h
WHERE NOT EXISTS (SELECT 1 FROM farm_locations);

-- Safety net: if no main farm is set, use the first active location.
UPDATE farm_locations SET is_base = true
WHERE id = (SELECT id FROM farm_locations WHERE active ORDER BY is_sample, sort_order, created_at, id LIMIT 1)
  AND NOT EXISTS (SELECT 1 FROM farm_locations WHERE is_base);

UPDATE farm_blocks SET location_id = (SELECT id FROM farm_locations)
WHERE location_id IS NULL AND (SELECT count(*) FROM farm_locations) = 1;
