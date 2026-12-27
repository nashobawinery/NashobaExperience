import { reviewUsFoods } from "../server/us-foods-sync";
import { sql } from "drizzle-orm";
import { db, pool } from "../server/db";

const review = await reviewUsFoods();
const unposted = await db.execute(sql`
  SELECT invoice_number, bill_date, amount
  FROM accounting_payables
  WHERE (qb_vendor_id = '614' OR vendor_name ILIKE '%us food%')
    AND document_kind = 'invoice'
    AND qb_bill_id IS NULL
  ORDER BY bill_date
`);
console.log(JSON.stringify({
  vendorBalance: review.vendorBalance,
  openBillSum: review.openBillSum,
  open: review.openBills.map((bill) => ({ doc: bill.doc, date: bill.date, due: bill.due, balance: bill.balance })),
  waiting: review.expenses.filter((expense) => expense.status === "unmatched" || expense.status === "ambiguous").map((expense) => ({ date: expense.date, amount: expense.amount, note: expense.note })),
  unposted: unposted.rows,
}, null, 2));
await pool.end();
