import { queryQuickBooks } from "../server/quickbooks-routes";
import { pool } from "../server/db";

const purchases = await queryQuickBooks("SELECT * FROM Purchase WHERE TxnDate >= '2026-12-16' AND TxnDate <= '2026-12-27' MAXRESULTS 200");
const rows = (purchases.data?.QueryResponse?.Purchase ?? []) as { Id: string; TxnDate: string; TotalAmt: number; EntityRef?: { name?: string } }[];
const hits = rows.filter((row) => Math.abs(Number(row.TotalAmt) - 3504.88) < 0.02 || Math.abs(Number(row.TotalAmt) - 2452.61) < 0.02);
console.log(JSON.stringify(hits.map((row) => ({ id: row.Id, date: row.TxnDate, amount: Number(row.TotalAmt), vendor: row.EntityRef?.name || "" }))));
await pool.end();
