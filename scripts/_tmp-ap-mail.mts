import { db } from "../server/db.ts";
import { sql } from "drizzle-orm";

const fromCounts = await db.execute(sql`
  SELECT COALESCE(from_email, '') AS from_email, COUNT(*)::int AS n
  FROM accounting_payables
  GROUP BY from_email
  ORDER BY n DESC
  LIMIT 10
`);
console.log("from", JSON.stringify(fromCounts.rows, null, 2));

const fw = await db.execute(sql`
  SELECT
    COUNT(*) FILTER (WHERE from_email ILIKE 'ap@nashobawinery.com')::int AS from_ap,
    COUNT(*) FILTER (WHERE from_email ILIKE 'ap@nashobawinery.com' AND subject ILIKE 'FW:%')::int AS from_ap_fw,
    COUNT(*)::int AS total
  FROM accounting_payables
`);
console.log("counts", JSON.stringify(fw.rows));
process.exit(0);
