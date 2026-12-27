import { reviewUsFoods } from "../server/us-foods-sync";
import { queryQuickBooks } from "../server/quickbooks-routes";
import { sql } from "drizzle-orm";
import { db, pool } from "../server/db";

const review = await reviewUsFoods();
const payables = await db.execute(sql`
  SELECT invoice_number, bill_date, amount, qb_bill_id
  FROM accounting_payables
  WHERE (qb_vendor_id = '614' OR vendor_name ILIKE '%us food%')
    AND document_kind = 'invoice'
    AND invoice_number IS NOT NULL
  ORDER BY bill_date
`);
const bills = await queryQuickBooks("SELECT DocNumber, TxnDate, TotalAmt, Balance FROM Bill WHERE VendorRef = '614' AND TxnDate >= '2026-08-01' MAXRESULTS 100");
const billRows = (bills.data?.QueryResponse?.Bill ?? []) as { DocNumber?: string; TxnDate: string; TotalAmt: number; Balance: number }[];
const payableRows = payables.rows as { invoice_number: string; bill_date: string; amount: string; qb_bill_id: string | null }[];
const mismatches = billRows.flatMap((bill) => {
  const payable = payableRows.find((row) => row.invoice_number === bill.DocNumber || row.invoice_number === String(bill.DocNumber || "").replace(/^0+/, ""));
  if (!payable || Math.abs(Number(payable.amount) - Number(bill.TotalAmt)) < 0.02) return [];
  return [{ doc: bill.DocNumber, billPay: Number(payable.amount), quickbooks: Number(bill.TotalAmt), balance: Number(bill.Balance) }];
});
console.log(JSON.stringify({
  vendorBalance: review.vendorBalance,
  usFoodsShown: 11581.56,
  gap: Math.round((review.vendorBalance - 11581.56) * 100) / 100,
  open: review.openBills,
  mismatches,
  unposted: payableRows.filter((row) => !row.qb_bill_id),
}, null, 2));
await pool.end();
