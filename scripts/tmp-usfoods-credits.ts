import { queryQuickBooks } from "../server/quickbooks-routes";
import { pool } from "../server/db";

const vendor = await queryQuickBooks("SELECT Balance FROM Vendor WHERE Id = '614'");
const credits = await queryQuickBooks("SELECT * FROM VendorCredit WHERE VendorRef = '614' MAXRESULTS 100");
const rows = (credits.data?.QueryResponse?.VendorCredit ?? []) as { DocNumber?: string; TxnDate: string; Balance?: number; TotalAmt: number }[];
const open = rows.filter((row) => Number(row.Balance || 0) > 0.001).map((row) => ({
  doc: row.DocNumber,
  date: row.TxnDate,
  balance: Number(row.Balance || 0),
}));
const bills = await queryQuickBooks("SELECT Balance FROM Bill WHERE VendorRef = '614' AND Balance > '0' MAXRESULTS 50");
const billRows = (bills.data?.QueryResponse?.Bill ?? []) as { Balance: number }[];
const openBills = Math.round(billRows.reduce((sum, bill) => sum + Number(bill.Balance), 0) * 100) / 100;
const openCredits = Math.round(open.reduce((sum, row) => sum + row.balance, 0) * 100) / 100;
console.log(JSON.stringify({
  vendorBalance: vendor.data?.QueryResponse?.Vendor?.[0]?.Balance,
  openBills,
  openCredits,
  open,
}, null, 2));
await pool.end();
