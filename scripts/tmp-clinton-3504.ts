import { queryQuickBooks } from "../server/quickbooks-routes";
import { pool } from "../server/db";

const purchases = await queryQuickBooks("SELECT * FROM Purchase WHERE TxnDate >= '2026-12-16' AND TxnDate <= '2026-12-27' MAXRESULTS 200");
const rows = (purchases.data?.QueryResponse?.Purchase ?? []) as { Id: string; TxnDate: string; TotalAmt: number; EntityRef?: { name?: string }; PrivateNote?: string; AccountRef?: { name?: string } }[];
const payments = await queryQuickBooks("SELECT * FROM BillPayment WHERE TxnDate >= '2026-12-16' AND TxnDate <= '2026-12-27' MAXRESULTS 100");
const paymentRows = (payments.data?.QueryResponse?.BillPayment ?? []) as { Id: string; TxnDate: string; TotalAmt: number; VendorRef?: { name?: string } }[];
console.log(JSON.stringify({
  purchases: rows.map((row) => ({ id: row.Id, date: row.TxnDate, amount: Number(row.TotalAmt), vendor: row.EntityRef?.name || "", account: row.AccountRef?.name || "", note: row.PrivateNote || "" })),
  payments: paymentRows.map((row) => ({ id: row.Id, date: row.TxnDate, amount: Number(row.TotalAmt), vendor: row.VendorRef?.name || "" })),
}, null, 2));
await pool.end();
