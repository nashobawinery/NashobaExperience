import fs from "fs";
import { compareInvoiceHistory, parseInvoiceHistory } from "../server/us-foods-sync";
import { pool } from "../server/db";

const invoices = parseInvoiceHistory(fs.readFileSync("C:/Users/email/Downloads/All Invoices 20261227 08021031.xlsx"));
const review = await compareInvoiceHistory(invoices);
const open = invoices.filter((row) => (row.amountDue ?? 0) > 0.005 || /unpaid|overdue|partial|open/i.test(row.status));
const openSum = Math.round(open.reduce((sum, row) => sum + (row.amountDue ?? row.amount), 0) * 100) / 100;
console.log(JSON.stringify({
  count: invoices.length,
  start: review.start,
  end: review.end,
  matched: review.matched,
  inBalance: review.inBalance,
  openSum,
  open: open.map((row) => ({ doc: row.doc, date: row.date, amount: row.amount, amountDue: row.amountDue, status: row.status })),
  exceptions: review.exceptions,
  booksOnly: review.booksOnly.filter((row) => !/^BANK-/.test(row.doc)),
  drafts: review.drafts,
}, null, 2));
await pool.end();
