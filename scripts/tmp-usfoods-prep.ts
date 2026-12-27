import { randomUUID } from "crypto";
import { sql } from "drizzle-orm";
import { db, pool } from "../server/db";
import { reviewUsFoods } from "../server/us-foods-sync";

await db.execute(sql`
  INSERT INTO accounting_us_foods_actions (id, purchase_id, draft_key, action, note, amount)
  VALUES (
    ${randomUUID()},
    ${"47713"},
    ${"2026-12-03|EFT1203"},
    ${"bill-payment"},
    ${"QuickBooks would not delete the matched December 3 expense of 3341.71. Paid invoice 562188 without a second withdrawal."},
    ${3341.71}
  )
`);
const review = await reviewUsFoods();
const december3 = review.expenses.find((expense) => expense.date === "2026-12-03" && expense.amount === 3341.71);
console.log(JSON.stringify({
  december3: december3 ? { status: december3.status, note: december3.note } : null,
  vendorBalance: review.vendorBalance,
  openBillSum: review.openBillSum,
  inBalance: review.inBalance,
}, null, 2));
await pool.end();
