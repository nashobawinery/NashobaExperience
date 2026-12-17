import { pool } from "./db";

export async function ensureHostPlanTables(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS media_host_plan_hours (
      program VARCHAR(20) PRIMARY KEY,
      hours TEXT NOT NULL
    );
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS media_host_plan_dates (
      id SERIAL PRIMARY KEY,
      program VARCHAR(20) NOT NULL,
      plan_date VARCHAR(10) NOT NULL,
      start_time VARCHAR(10) NOT NULL,
      end_time VARCHAR(10) NOT NULL
    );
  `);
  await pool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS media_host_plan_dates_program_date
      ON media_host_plan_dates (program, plan_date);
  `);
  await pool.query(`
    ALTER TABLE media_special_events
      ADD COLUMN IF NOT EXISTS block_food_trucks BOOLEAN NOT NULL DEFAULT false;
  `);
  await pool.query(`
    ALTER TABLE media_special_events
      ADD COLUMN IF NOT EXISTS block_music BOOLEAN NOT NULL DEFAULT false;
  `);
  await pool.query(`
    ALTER TABLE media_music_booking_seasons
      ADD COLUMN IF NOT EXISTS offered_dates TEXT NOT NULL DEFAULT '[]';
  `);
}
