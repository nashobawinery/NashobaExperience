import "dotenv/config";
import { Pool } from "@neondatabase/serverless";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const summary = await pool.query(`
  SELECT
    COUNT(*)::int AS total,
    COUNT(*) FILTER (WHERE seeded)::int AS seeded,
    COUNT(*) FILTER (WHERE notified_at IS NOT NULL)::int AS notified,
    COUNT(*) FILTER (WHERE NOT seeded AND notified_at IS NULL)::int AS pending,
    COUNT(*) FILTER (WHERE event_date < '2027-01-01' AND NOT seeded AND notified_at IS NULL)::int AS pending_past
  FROM media_toast_event_notices
`);
const pending = await pool.query(`
  SELECT order_guid, event_date, seeded, notified_at, created_at
  FROM media_toast_event_notices
  WHERE NOT seeded AND notified_at IS NULL
  ORDER BY event_date, created_at
`);
const pastUnnotified = await pool.query(`
  SELECT order_guid, event_date, seeded, notified_at
  FROM media_toast_event_notices
  WHERE event_date < '2027-01-01' AND notified_at IS NULL
  ORDER BY event_date
`);
console.log(JSON.stringify({ summary: summary.rows[0], pending: pending.rows, pastUnnotified: pastUnnotified.rows }, null, 2));
await pool.end();
