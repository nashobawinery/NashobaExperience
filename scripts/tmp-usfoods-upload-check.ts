import fs from "fs";
import { compareInvoiceHistory, parseInvoiceHistory, parsePaymentActivity, previewDrafts } from "../server/us-foods-sync";
import { pool } from "../server/db";

const invoicePath = "C:/Users/email/Downloads/All Invoices 20261227 07032299.xlsx";
const paymentPath = "C:/Users/email/Downloads/Payment Activity 20261227 07041104.xlsx";

const invoices = parseInvoiceHistory(fs.readFileSync(invoicePath));
const review = await compareInvoiceHistory(invoices);
const openOnFile = invoices.filter((row) => (row.amountDue ?? 0) > 0.005 || /unpaid|overdue|partial|open/i.test(row.status));
const fileOpenSum = Math.round(openOnFile.reduce((sum, row) => sum + (row.amountDue ?? row.amount), 0) * 100) / 100;

let payments: unknown = null;
try {
  const drafts = parsePaymentActivity(fs.readFileSync(paymentPath));
  const previews = await previewDrafts(drafts);
  payments = previews.map((draft) => ({ date: draft.date, reference: draft.reference, net: draft.net, status: draft.status, note: draft.note, lines: draft.lines }));
} catch (error) {
  payments = error instanceof Error ? error.message : "payment file failed";
}

console.log(JSON.stringify({
  invoiceCount: invoices.length,
  start: review.start,
  end: review.end,
  matched: review.matched,
  inBalance: review.inBalance,
  fileOpenCount: openOnFile.length,
  fileOpenSum,
  exceptions: review.exceptions,
  booksOnly: review.booksOnly,
  drafts: review.drafts,
  payments,
}, null, 2));
await pool.end();
