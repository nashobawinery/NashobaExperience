import { db } from "../server/db.ts";
import { sql } from "drizzle-orm";
import { queryQuickBooks } from "../server/quickbooks-routes.ts";

function rows(entity: string, data: any) {
  return (data?.QueryResponse?.[entity] ?? []) as Record<string, unknown>[];
}

const bills: Record<string, unknown>[] = [];
let start = 1;
while (true) {
  const page = await queryQuickBooks(`SELECT * FROM Bill WHERE VendorRef = '1285' STARTPOSITION ${start} MAXRESULTS 100`);
  const batch = rows("Bill", page.data);
  bills.push(...batch);
  if (batch.length < 100) break;
  start += 100;
}

type Line = { amount: number; account: string; accountId: string };
const exceptions: Array<Record<string, unknown>> = [];
const recent: Array<Record<string, unknown>> = [];
for (const bill of bills) {
  const lines = (Array.isArray(bill.Line) ? bill.Line : []) as Record<string, any>[];
  const accounts: Line[] = lines
    .filter((line) => line.DetailType === "AccountBasedExpenseLineDetail" || line.DetailType === "ItemBasedExpenseLineDetail")
    .map((line) => {
      const detail = line.AccountBasedExpenseLineDetail || line.ItemBasedExpenseLineDetail || {};
      return {
        amount: Number(line.Amount || 0),
        account: String(detail.AccountRef?.name || detail.ItemRef?.name || ""),
        accountId: String(detail.AccountRef?.value || ""),
      };
    });
  const off = accounts.filter((line) => line.accountId !== "507");
  const row = {
    id: bill.Id,
    doc: bill.DocNumber,
    date: bill.TxnDate,
    total: bill.TotalAmt,
    balance: bill.Balance,
    accounts: off.length ? accounts : accounts.map((line) => line.accountId),
  };
  if (off.length) exceptions.push(row);
  if (String(bill.TxnDate || "") >= "2026-11-01") recent.push({ ...row, accounts });
}

exceptions.sort((a, b) => String(a.date).localeCompare(String(b.date)));
console.log(JSON.stringify({
  billCount: bills.length,
  exceptionCount: exceptions.length,
  exceptionDates: [exceptions[0]?.date, exceptions[exceptions.length - 1]?.date],
  exceptions: exceptions.map((bill) => ({
    id: bill.id,
    doc: bill.doc,
    date: bill.date,
    total: bill.total,
    balance: bill.balance,
    offAccounts: (bill.accounts as Line[]).filter((line) => line.accountId !== "507"),
  })),
  recentCount: recent.length,
  recent,
}, null, 2));

const posted = await db.execute(sql`
  SELECT invoice_number, amount, gl_account, qb_account_id, qb_bill_id, bill_date
  FROM accounting_payables
  WHERE qb_vendor_id = '1285' AND qb_bill_id IS NOT NULL
  ORDER BY bill_date DESC
  LIMIT 15
`);
console.log("nePosted", JSON.stringify(posted.rows, null, 2));
process.exit(0);
