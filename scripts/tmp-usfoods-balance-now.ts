import fs from "fs";
import { queryQuickBooks } from "../server/quickbooks-routes";
import { parseInvoiceHistory, parsePaymentActivity, reviewUsFoods } from "../server/us-foods-sync";
import { pool } from "../server/db";

const invoices = parseInvoiceHistory(fs.readFileSync("C:/Users/email/Downloads/All Invoices 20261227 08021031.xlsx"));
const payments = parsePaymentActivity(fs.readFileSync("C:/Users/email/Downloads/Payment Activity 20261227 07041104.xlsx"));
const review = await reviewUsFoods();
const docs = ["813580", "813579", "562188", "1102632", "1363489", "1579360", "1841462", "2122028", "2387357", "1661686", "1713648"];
const fileRows = invoices.filter((row) => docs.includes(row.doc.replace(/\D/g, "").replace(/^0+/, "") ) || docs.includes(row.doc));
const payLines = payments.flatMap((draft) => draft.lines.filter((line) => docs.includes(line.doc)).map((line) => ({ date: draft.date, reference: draft.reference, doc: line.doc, amount: line.amount })));

async function bill(doc: string) {
  const result = await queryQuickBooks(`SELECT * FROM Bill WHERE VendorRef = '614' AND DocNumber = '${doc}'`);
  const row = result.data?.QueryResponse?.Bill?.[0] as { Id: string; SyncToken: string; DocNumber?: string; TxnDate: string; TotalAmt: number; Balance: number; Line?: { Amount?: number; Description?: string; AccountBasedExpenseLineDetail?: { AccountRef?: { value?: string; name?: string } } }[] } | undefined;
  if (!row) return null;
  return { id: row.Id, sync: row.SyncToken, doc: row.DocNumber, date: row.TxnDate, total: Number(row.TotalAmt), balance: Number(row.Balance), lines: (row.Line ?? []).map((line) => ({ amount: line.Amount, description: line.Description, account: line.AccountBasedExpenseLineDetail?.AccountRef?.name, accountId: line.AccountBasedExpenseLineDetail?.AccountRef?.value })) };
}

const books = {};
for (const doc of docs) books[doc] = await bill(doc);

const purchases = await queryQuickBooks("SELECT * FROM Purchase WHERE TxnDate >= '2026-12-01' MAXRESULTS 300");
const purchaseRows = (purchases.data?.QueryResponse?.Purchase ?? []) as { Id: string; TxnDate: string; TotalAmt: number; EntityRef?: { value?: string; name?: string } }[];
const drafts = purchaseRows.filter((row) => [3341.71, 3504.88, 2452.61].some((amount) => Math.abs(Number(row.TotalAmt) - amount) < 0.02)).map((row) => ({ id: row.Id, date: row.TxnDate, amount: Number(row.TotalAmt), vendor: row.EntityRef?.name || "", vendorId: row.EntityRef?.value || "" }));

console.log(JSON.stringify({
  vendorBalance: review.vendorBalance,
  open: review.openBills.map((bill) => ({ doc: bill.doc, balance: bill.balance })),
  fileRows,
  payLines,
  books,
  drafts,
}, null, 2));
await pool.end();
