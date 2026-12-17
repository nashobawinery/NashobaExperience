import { readFileSync } from "fs";
import { join } from "path";
import { pool } from "./db";
import { clearAbandonedCatalogImports, scheduleWeeklyCatalogImport } from "./farming-catalog";
import { scheduleReferenceChecks } from "./farming-references";

let ready: Promise<void> | null = null;

export function ensureFarming(): Promise<void> {
  if (!ready) {
    ready = run().catch((err) => {
      ready = null;
      throw err;
    });
  }
  return ready;
}

async function runSqlFile(name: string) {
  const sql = readFileSync(join(process.cwd(), "server", "migrations", name), "utf8");
  const statements = sql
    .split(/;\s*\n/)
    .map((statement) => statement.replace(/^--.*$/gm, "").trim())
    .filter((statement) => statement.length > 10);
  for (const statement of statements) {
    await pool.query(statement);
  }
}

async function run() {
  await runSqlFile("016_farming_operations.sql");
  await runSqlFile("018_farming_locations.sql");
  await runSqlFile("019_farming_product_catalog.sql");
  await runSqlFile("020_farming_product_search.sql");
  await runSqlFile("021_farming_scouting.sql");
  await runSqlFile("022_farming_label_rules.sql");
  await runSqlFile("023_farming_references.sql");
  await clearAbandonedCatalogImports();
  scheduleWeeklyCatalogImport();
  scheduleReferenceChecks();
}
