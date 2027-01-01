import "dotenv/config";
import { Pool } from "@neondatabase/serverless";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const rows = await pool.query(`
  SELECT id, subject, name, email, source, status, created_at
  FROM support_requests
  WHERE created_at >= '2026-12-29'
  ORDER BY created_at DESC
  LIMIT 40
`);
console.log(JSON.stringify(rows.rows, null, 2));
await pool.end();
