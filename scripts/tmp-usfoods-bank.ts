import { getQuickBooksReport } from "../server/quickbooks-routes";
import { pool } from "../server/db";

function fault(error: unknown) {
  const err = error as { response?: { data?: { Fault?: { Error?: { Detail?: string; Message?: string }[] } } }; message?: string };
  const item = err.response?.data?.Fault?.Error?.[0];
  return item?.Detail || item?.Message || err.message || "QuickBooks request failed";
}

function walk(rows: unknown, hits: string[][]) {
  if (!rows || typeof rows !== "object") return;
  const node = rows as { Row?: unknown[]; ColData?: { value?: string }[] };
  if (Array.isArray(node.ColData)) {
    const values = node.ColData.map((col) => col.value || "");
    if (values.some((value) => /3504\.88|2452\.61|3341\.71/.test(value))) hits.push(values);
  }
  if (Array.isArray(node.Row)) node.Row.forEach((row) => walk(row, hits));
}

try {
  const report = await getQuickBooksReport("TransactionList", {
    start_date: "2026-12-01",
    end_date: "2026-12-27",
    account: "475",
    columns: "tx_date,txn_type,doc_num,is_cleared,name,memo,account_name,other_account,subt_nat_amount",
  });
  const columns = (report?.Columns?.Column ?? []).map((column: { ColTitle?: string; ColType?: string }) => column.ColTitle || column.ColType || "");
  const hits: string[][] = [];
  walk(report?.Rows, hits);
  console.log(JSON.stringify({ columns, hits }, null, 2));
} catch (error) {
  console.log(fault(error));
}
await pool.end();
