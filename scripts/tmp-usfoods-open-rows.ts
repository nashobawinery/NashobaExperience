import fs from "fs";
import { parseInvoiceHistory, reviewUsFoods } from "../server/us-foods-sync";
import { pool } from "../server/db";

const invoices = parseInvoiceHistory(fs.readFileSync("C:/Users/email/Downloads/All Invoices 20261227 07032299.xlsx"));
const open = invoices.filter((row) => (row.amountDue ?? 0) > 0.005 || /unpaid|overdue|partial|open/i.test(row.status));
const review = await reviewUsFoods();
console.log(JSON.stringify({
  open: open.map((row) => ({ doc: row.doc, date: row.date, amount: row.amount, amountDue: row.amountDue, status: row.status, credit: row.credit })),
  drafts: review.expenses.filter((expense) => expense.date >= "2026-12-03").map((expense) => ({ date: expense.date, amount: expense.amount, status: expense.status })),
}, null, 2));
await pool.end();
