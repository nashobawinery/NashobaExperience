import { pool } from "./db";

export async function ensureFoodTruckBookingTables(): Promise<void> {
  await pool.query(`
    ALTER TABLE media_food_trucks
      ADD COLUMN IF NOT EXISTS permit_kind VARCHAR(20) NOT NULL DEFAULT 'event';
  `);
  await pool.query(`
    ALTER TABLE media_food_truck_events
      ADD COLUMN IF NOT EXISTS appearance_reminder_sent_at TIMESTAMP;
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS media_food_truck_booking_seasons (
      id SERIAL PRIMARY KEY,
      name VARCHAR(255) NOT NULL,
      start_date VARCHAR(10) NOT NULL,
      end_date VARCHAR(10) NOT NULL,
      days_of_week VARCHAR(20) NOT NULL DEFAULT '0,5,6',
      offered_dates TEXT NOT NULL DEFAULT '[]',
      location VARCHAR(255) NOT NULL DEFAULT 'Nashoba Valley Winery',
      start_time VARCHAR(10) NOT NULL DEFAULT '12:00',
      end_time VARCHAR(10) NOT NULL DEFAULT '16:00',
      is_active BOOLEAN NOT NULL DEFAULT true,
      email_subject VARCHAR(255),
      email_body TEXT,
      sent_at TIMESTAMP,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS media_food_truck_date_requests (
      id SERIAL PRIMARY KEY,
      season_id INTEGER NOT NULL REFERENCES media_food_truck_booking_seasons(id) ON DELETE CASCADE,
      food_truck_id INTEGER NOT NULL REFERENCES media_food_trucks(id) ON DELETE CASCADE,
      token VARCHAR(64) NOT NULL UNIQUE,
      preferred_dates TEXT NOT NULL DEFAULT '[]',
      status VARCHAR(20) NOT NULL DEFAULT 'invited',
      selected_date VARCHAR(10),
      food_truck_event_id INTEGER REFERENCES media_food_truck_events(id) ON DELETE SET NULL,
      email_sent_at TIMESTAMP,
      submitted_at TIMESTAMP,
      reviewed_at TIMESTAMP,
      permit_acknowledged BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );
  `);
  await pool.query(`
    ALTER TABLE media_food_truck_booking_seasons
      ADD COLUMN IF NOT EXISTS offered_dates TEXT NOT NULL DEFAULT '[]';
  `);
  await pool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS media_food_truck_date_requests_season_truck
      ON media_food_truck_date_requests (season_id, food_truck_id);
  `);
}
