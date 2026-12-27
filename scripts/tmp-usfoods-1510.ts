import { queryQuickBooks } from "../server/quickbooks-routes";
import { pool } from "../server/db";

const payments = await queryQuickBooks("SELECT * FROM BillPayment WHERE TxnDate >= '2026-12-06' AND TxnDate <= '2026-12-08' MAXRESULTS 50");
const rows = (payments.data?.QueryResponse?.BillPayment ?? []) as { Id: string; TxnDate: string; TotalAmt: number; VendorRef?: { value?: string; name?: string }; Line?: { Amount?: number; LinkedTxn?: { TxnId?: string; TxnType?: string }[] }[] }[];
const hit = rows.find((row) => String(row.VendorRef?.value || "") === "614" && Math.abs(Number(row.TotalAmt) - 1510.67) < 0.02);
const billIds = (hit?.Line ?? []).flatMap((line) => (line.LinkedTxn ?? []).filter((txn) => txn.TxnType === "Bill").map((txn) => txn.TxnId));
const bills = [];
for (const id of billIds) {
  if (!id) continue;
  const result = await queryQuickBooks(`SELECT Id, DocNumber, TotalAmt, Balance FROM Bill WHERE Id = '${id}'`);
  const bill = result.data?.QueryResponse?.Bill?.[0] as { DocNumber?: string; TotalAmt?: number; Balance?: number } | undefined;
  if (bill) bills.push({ doc: bill.DocNumber, total: Number(bill.TotalAmt), balance: Number(bill.Balance) });
}
console.log(JSON.stringify({ payment: hit ? { id: hit.Id, date: hit.TxnDate, amount: Number(hit.TotalAmt) } : null, bills }, null, 2));
await pool.end();
