import { pool } from "./db";

/**
 * Creates Pavilion date-booking tables and seeds the Jan 10–Mar 31 weekend season
 * when missing. Matches server/migrations/023_music_date_booking.sql.
 */
export async function ensureMusicBookingTables(): Promise<void> {
  await pool.query(`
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
  `);

  await pool.query(`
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
  `);

  await pool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS media_music_date_requests_season_musician
      ON media_music_date_requests (season_id, musician_id);
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_media_music_date_requests_status
      ON media_music_date_requests (status);
  `);
  await pool.query(`
    ALTER TABLE media_music_date_requests
      ADD COLUMN IF NOT EXISTS licensing_acknowledged BOOLEAN NOT NULL DEFAULT false;
  `);
  await pool.query(`
    ALTER TABLE media_music_booking_seasons
      ADD COLUMN IF NOT EXISTS email_subject VARCHAR(255),
      ADD COLUMN IF NOT EXISTS email_body TEXT,
      ADD COLUMN IF NOT EXISTS sent_at TIMESTAMP;
  `);
  await pool.query(`
    ALTER TABLE media_music_events
      ADD COLUMN IF NOT EXISTS reminder_sent_at TIMESTAMP;
  `);

  await pool.query(`
    INSERT INTO media_music_booking_seasons (
      name, start_date, end_date, days_of_week, location, start_time, end_time, fee_cents, is_active
    )
    SELECT
      'Pavilion weekends', '2027-01-10', '2027-03-31', '0,6', 'Pavilion', '13:00', '16:00', 25000, true
    WHERE NOT EXISTS (SELECT 1 FROM media_music_booking_seasons);
  `);
}
