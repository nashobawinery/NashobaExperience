import { queryQuickBooks } from "../server/quickbooks-routes";

function rows(data: { QueryResponse?: Record<string, unknown> } | undefined, entity: string) {
  const value = data?.QueryResponse?.[entity];
  return Array.isArray(value) ? value as Record<string, unknown>[] : [];
}

function money(value: unknown) {
  const amount = Number(value);
  return Number.isFinite(amount) ? Math.round(amount * 100) / 100 : 0;
}

async function nashoba(statement: string, entity: string) {
  const result = await queryQuickBooks(statement);
  return rows(result.data as { QueryResponse?: Record<string, unknown> }, entity);
}

const laterBills = await nashoba("SELECT * FROM Bill WHERE VendorRef = '513' AND TxnDate >= '2026-12-01' ORDERBY TxnDate MAXRESULTS 20", "Bill");
console.log("LATER_UHC_BILLS", laterBills.length);
for (const bill of laterBills) {
  console.log("LATER_BILL", bill.TxnDate, bill.DocNumber, money(bill.TotalAmt), bill.PrivateNote || "");
}

const laterInvoices = await nashoba("SELECT * FROM Invoice WHERE CustomerRef = '128' AND TxnDate >= '2026-12-01' ORDERBY TxnDate MAXRESULTS 20", "Invoice");
console.log("LATER_GABLES_INVOICES", laterInvoices.length);
for (const invoice of laterInvoices) {
  console.log("LATER_INVOICE", invoice.TxnDate, invoice.DocNumber, money(invoice.TotalAmt), money(invoice.Balance));
}

const accounts = await nashoba("SELECT * FROM Account WHERE Name LIKE '%Gables%' MAXRESULTS 20", "Account");
for (const account of accounts) {
  console.log("ACCOUNT", account.Id, account.Name, account.AccountType, money(account.CurrentBalance));
}

const receivable = await nashoba("SELECT * FROM Account WHERE Id = '1150040019'", "Account");
for (const account of receivable) {
  console.log("RECEIVABLE", account.Name, money(account.CurrentBalance));
}
