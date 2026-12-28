import { queryQuickBooks } from "../server/quickbooks-routes";
import { pool } from "../server/db";

function rows(result: { data?: { QueryResponse?: Record<string, unknown> } }, key: string) {
  const value = result.data?.QueryResponse?.[key];
  return Array.isArray(value) ? value : [];
}

for (const id of ["35658", "35666"]) {
  const invoice = rows(await queryQuickBooks(`SELECT * FROM Invoice WHERE Id = '${id}'`), "Invoice")[0] as { DocNumber?: string; PrivateNote?: string; Line?: { Amount?: number; Description?: string; DetailType?: string }[] };
  console.log(JSON.stringify({
    id,
    doc: invoice?.DocNumber,
    note: invoice?.PrivateNote,
    lines: (invoice?.Line || []).filter((line) => line.DetailType === "SalesItemLineDetail").map((line) => ({ amount: line.Amount, description: line.Description })),
  }));
}
await pool.end();
