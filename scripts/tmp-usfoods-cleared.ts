import { getQuickBooksReport } from "../server/quickbooks-routes";
import { pool } from "../server/db";

function walk(rows: unknown, hits: string[][]) {
  if (!rows || typeof rows !== "object") return;
  const node = rows as { Row?: unknown[]; ColData?: { value?: string }[] };
  if (Array.isArray(node.ColData)) {
    const values = node.ColData.map((col) => col.value || "");
    if (values.some((value) => /9665\.83|9,665\.83/.test(value))) hits.push(values);
  }
  if (Array.isArray(node.Row)) node.Row.forEach((row) => walk(row, hits));
}

const report = await getQuickBooksReport("TransactionList", {
  start_date: "2026-11-12",
  end_date: "2026-11-12",
  account: "475",
  columns: "tx_date,txn_type,name,memo,is_cleared,subt_nat_amount",
});
const hits: string[][] = [];
walk(report?.Rows, hits);
console.log(JSON.stringify({ hits }, null, 2));
await pool.end();
