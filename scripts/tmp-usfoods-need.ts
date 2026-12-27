import { queryQuickBooks } from "../server/quickbooks-routes";
import { pool } from "../server/db";

const purchases = await queryQuickBooks("SELECT * FROM Purchase WHERE TxnDate >= '2026-12-15' AND TxnDate <= '2026-12-27' MAXRESULTS 200");
const rows = (purchases.data?.QueryResponse?.Purchase ?? []) as { Id: string; TxnDate: string; TotalAmt: number; EntityRef?: { name?: string }; PrivateNote?: string }[];
const hits = rows
  .filter((row) => Math.abs(Number(row.TotalAmt) - 3504.88) < 0.02 || Math.abs(Number(row.TotalAmt) - 2452.61) < 0.02 || Math.abs(Number(row.TotalAmt) - 3499.59) < 0.02)
  .map((row) => ({ id: row.Id, date: row.TxnDate, amount: Number(row.TotalAmt), vendor: row.EntityRef?.name || "" }));
console.log(JSON.stringify({ count: rows.length, hits }, null, 2));
await pool.end();
