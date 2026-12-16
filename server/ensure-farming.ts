import { readFileSync } from "fs";
import { join } from "path";
import { pool } from "./db";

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
}
