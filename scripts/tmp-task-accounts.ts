import { queryQuickBooks } from "../server/quickbooks-routes";
import { sql } from "drizzle-orm";
import { db, pool } from "../server/db";

const page = await queryQuickBooks("SELECT Id, Name, FullyQualifiedName, AccountType FROM Account WHERE Active = true AND AccountType IN ('Bank', 'Credit Card') MAXRESULTS 100");
const accounts = (page.data?.QueryResponse?.Account ?? []) as { Name?: string; FullyQualifiedName?: string; AccountType?: string }[];
const statements = await db.execute(sql`
  SELECT COUNT(*)::int AS total,
         COUNT(*) FILTER (WHERE reviewed_at IS NULL)::int AS unreviewed,
         COUNT(*) FILTER (WHERE reviewed_at IS NULL AND created_at >= now() - interval '45 days')::int AS recent
  FROM accounting_vendor_analyses
`);
console.log(JSON.stringify({
  accounts: accounts.map((account) => ({ name: account.FullyQualifiedName || account.Name, type: account.AccountType })),
  statements: statements.rows[0],
}, null, 2));
await pool.end();
