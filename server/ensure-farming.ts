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

async function run() {
  const file = join(
    process.cwd(),
    "server",
    "migrations",
    "016_farming_operations.sql"
  );
  const sql = readFileSync(file, "utf8");
  const statements = sql
    .split(/;\s*\n/)
    .map((s) => s.replace(/^--.*$/gm, "").trim())
    .filter((s) => s.length > 10);
  for (const statement of statements) {
    await pool.query(statement);
  }
}
