import "dotenv/config";
import { pool } from "../server/db";

const cats = await pool.query(`SELECT category, COUNT(*)::int AS n FROM media_library GROUP BY category ORDER BY n DESC`);
const sample = await pool.query(`SELECT filename, category, object_path, public_url FROM media_library ORDER BY created_at DESC LIMIT 3`);
console.log(JSON.stringify({ cats: cats.rows, sample: sample.rows.map((r) => ({ filename: r.filename, category: r.category, objectPath: String(r.object_path).replace(/https:\/\/storage.googleapis.com\/[^/]+/, "gcs"), publicUrl: String(r.public_url).slice(0, 40) })) }, null, 2));
await pool.end();
