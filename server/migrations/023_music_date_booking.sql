-- Pavilion weekend date requests: email approved musicians, they pick several
-- Saturdays/Sundays, staff assigns one date and it is booked on the music schedule.

CREATE TABLE IF NOT EXISTS media_music_booking_seasons (
  id SERIAL PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  start_date VARCHAR(10) NOT NULL,
  end_date VARCHAR(10) NOT NULL,
  days_of_week VARCHAR(20) NOT NULL DEFAULT '0,6',
  location VARCHAR(255) NOT NULL DEFAULT 'Pavilion',
  start_time VARCHAR(10) NOT NULL DEFAULT '13:00',
  end_time VARCHAR(10) NOT NULL DEFAULT '16:00',
  fee_cents INTEGER NOT NULL DEFAULT 25000,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS media_music_date_requests (
  id SERIAL PRIMARY KEY,
  season_id INTEGER NOT NULL REFERENCES media_music_booking_seasons(id) ON DELETE CASCADE,
  musician_id INTEGER NOT NULL REFERENCES media_musicians(id) ON DELETE CASCADE,
  token VARCHAR(64) NOT NULL UNIQUE,
  preferred_dates TEXT NOT NULL DEFAULT '[]',
  status VARCHAR(20) NOT NULL DEFAULT 'invited',
  selected_date VARCHAR(10),
  music_event_id INTEGER REFERENCES media_music_events(id) ON DELETE SET NULL,
  email_sent_at TIMESTAMP,
  submitted_at TIMESTAMP,
  reviewed_at TIMESTAMP,
  review_notes TEXT,
  licensing_acknowledged BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  CONSTRAINT media_music_date_requests_status_check
    CHECK (status IN ('invited', 'submitted', 'approved', 'declined'))
);

CREATE UNIQUE INDEX IF NOT EXISTS media_music_date_requests_season_musician
  ON media_music_date_requests (season_id, musician_id);

CREATE INDEX IF NOT EXISTS idx_media_music_date_requests_status
  ON media_music_date_requests (status);

ALTER TABLE media_music_date_requests
  ADD COLUMN IF NOT EXISTS licensing_acknowledged BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE media_music_booking_seasons
  ADD COLUMN IF NOT EXISTS email_subject VARCHAR(255),
  ADD COLUMN IF NOT EXISTS email_body TEXT,
  ADD COLUMN IF NOT EXISTS sent_at TIMESTAMP;

ALTER TABLE media_music_events
  ADD COLUMN IF NOT EXISTS reminder_sent_at TIMESTAMP;

INSERT INTO media_music_booking_seasons (
  name, start_date, end_date, days_of_week, location, start_time, end_time, fee_cents, is_active
)
SELECT
  'Pavilion weekends', '2027-01-10', '2027-03-31', '0,6', 'Pavilion', '13:00', '16:00', 25000, true
WHERE NOT EXISTS (SELECT 1 FROM media_music_booking_seasons);
