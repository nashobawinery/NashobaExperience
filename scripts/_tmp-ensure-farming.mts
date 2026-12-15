import { ensureFarming } from "../server/ensure-farming.ts";
import { pool } from "../server/db.ts";

try {
  await ensureFarming();
  const tables = await pool.query(
    "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name LIKE 'farm\\_%' ORDER BY 1"
  );
  console.log(tables.rows.map((row: { table_name: string }) => row.table_name).join("\n"));
  const settings = await pool.query("SELECT id, establishment_name FROM farm_settings");
  console.log(JSON.stringify(settings.rows));
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  await pool.end();
}
