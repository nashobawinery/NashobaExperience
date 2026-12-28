import { sql } from "drizzle-orm";
import { db } from "../server/db";

const columns = await db.execute(sql`
  SELECT column_name
  FROM information_schema.columns
  WHERE table_name = 'accounting_participants'
  ORDER BY ordinal_position
`);
console.log("PARTICIPANT_COLUMNS", columns.rows.map((row) => (row as { column_name: string }).column_name).join(","));

const people = await db.execute(sql`
  SELECT p.full_name as "fullName", c.name as "companyName", p.active, p.hire_date as "hireDate"
  FROM accounting_participants p
  JOIN accounting_companies c ON c.id = p.company_id
  ORDER BY c.name, p.full_name
`);
for (const person of people.rows as { fullName: string; companyName: string; active: boolean; hireDate: string }[]) {
  console.log("PERSON", person.companyName, person.active ? "active" : "inactive", person.fullName, String(person.hireDate).slice(0, 10));
}

const provider = await db.execute(sql`SELECT id FROM accounting_benefit_providers WHERE name = 'UnitedHealthcare' LIMIT 1`);
console.log("PROVIDER", (provider.rows[0] as { id?: string } | undefined)?.id || "missing");
