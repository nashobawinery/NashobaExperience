import "dotenv/config";
import { pool } from "../server/db";

const row = await pool.query(`SELECT id FROM media_library ORDER BY created_at DESC LIMIT 1`);
console.log(row.rows[0]?.id || "none");
await pool.end();
