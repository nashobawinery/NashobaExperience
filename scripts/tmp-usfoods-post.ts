import { postQuickBooks, queryQuickBooks } from "../server/quickbooks-routes";
import { sql } from "drizzle-orm";
import { db, pool } from "../server/db";

function fault(error: unknown) {
  const err = error as { response?: { data?: { Fault?: { Error?: { Detail?: string; Message?: string }[] } } }; message?: string };
  const item = err.response?.data?.Fault?.Error?.[0];
  return item?.Detail || item?.Message || err.message || "QuickBooks request failed";
}

async function billByDoc(doc: string) {
  const result = await queryQuickBooks(`SELECT * FROM Bill WHERE VendorRef = '614' AND DocNumber = '${doc}'`);
  return result.data?.QueryResponse?.Bill?.[0] ?? null;
}

async function readBill(id: string) {
  const result = await queryQuickBooks(`SELECT * FROM Bill WHERE Id = '${id}'`);
  return result.data?.QueryResponse?.Bill?.[0] ?? null;
}

function expenseLines(bill: { Line?: { Id?: string; Amount?: number; Description?: string; DetailType?: string; AccountBasedExpenseLineDetail?: { AccountRef?: { value?: string } } }[] }) {
  return (bill.Line || []).filter((line) => line.DetailType === "AccountBasedExpenseLineDetail");
}

async function addBillLine(id: string, amount: number, description: string) {
  const bill = await readBill(id);
  if (!bill?.Id || bill.SyncToken == null) throw new Error(`Bill ${id} was not found.`);
  const lines = expenseLines(bill);
  const accountId = lines[0]?.AccountBasedExpenseLineDetail?.AccountRef?.value;
  if (!accountId) throw new Error(`Bill ${bill.DocNumber} has no expense account.`);
  const updated = await postQuickBooks("/bill", {
    Id: bill.Id,
    SyncToken: String(bill.SyncToken),
    sparse: true,
    VendorRef: bill.VendorRef,
    TxnDate: bill.TxnDate,
    DueDate: bill.DueDate,
    DocNumber: bill.DocNumber,
    Line: [
      ...lines.map((line) => ({
        Id: line.Id,
        Amount: line.Amount,
        Description: line.Description,
        DetailType: "AccountBasedExpenseLineDetail",
        AccountBasedExpenseLineDetail: { AccountRef: { value: line.AccountBasedExpenseLineDetail?.AccountRef?.value || accountId } },
      })),
      {
        Amount: amount,
        Description: description,
        DetailType: "AccountBasedExpenseLineDetail",
        AccountBasedExpenseLineDetail: { AccountRef: { value: accountId } },
      },
    ],
  });
  return updated?.Bill as { Id?: string; DocNumber?: string; TotalAmt?: number; Balance?: number };
}

async function createBill(doc: string, date: string, due: string, amount: number) {
  const existing = await billByDoc(doc);
  if (existing?.Id) throw new Error(`Invoice ${doc} is already in QuickBooks.`);
  const created = await postQuickBooks("/bill", {
    VendorRef: { value: "614" },
    TxnDate: date,
    DueDate: due,
    DocNumber: doc,
    PrivateNote: `US Foods invoice ${doc} from the December 27 invoice history.`,
    Line: [{
      Amount: amount,
      DetailType: "AccountBasedExpenseLineDetail",
      Description: `Invoice ${doc}`,
      AccountBasedExpenseLineDetail: { AccountRef: { value: "507" } },
    }],
  });
  const billId = created?.Bill?.Id as string | undefined;
  if (!billId) throw new Error(`QuickBooks did not return invoice ${doc}.`);
  return billId;
}

const notes: string[] = [];

try {
  const corrected562 = await addBillLine("47112", -9.75, "US Foods invoice 562188 was paid at 3341.71");
  if (Number(corrected562?.TotalAmt) !== 3341.71) throw new Error(`Invoice 562188 is ${corrected562?.TotalAmt}, not 3341.71.`);
  notes.push(`Corrected invoice 562188 to ${Number(corrected562.TotalAmt).toFixed(2)}.`);

  const purchaseRead = await queryQuickBooks("SELECT * FROM Purchase WHERE Id = '47713'");
  const purchase = purchaseRead.data?.QueryResponse?.Purchase?.[0];
  if (!purchase?.Id || purchase.SyncToken == null) throw new Error("The December 3 draft is no longer in QuickBooks.");
  if (Number(purchase.TotalAmt) !== 3341.71) throw new Error("The December 3 draft is no longer 3341.71.");
  const paid562 = await postQuickBooks("/billpayment", {
    VendorRef: { value: "614" },
    TxnDate: "2026-12-03",
    TotalAmt: 3341.71,
    PayType: "Check",
    DocNumber: "USF-47713",
    PrivateNote: "Replaces the US Foods expense from 2026-12-03. Pays invoice 562188.",
    CheckPayment: { BankAccountRef: { value: "475" }, PrintStatus: "PrintComplete" },
    Line: [{ Amount: 3341.71, LinkedTxn: [{ TxnId: "47112", TxnType: "Bill" }] }],
  });
  const payment562 = paid562?.BillPayment as { Id?: string; SyncToken?: string } | undefined;
  if (!payment562?.Id || payment562.SyncToken == null) throw new Error("QuickBooks did not return the December 3 bill payment.");
  try {
    await postQuickBooks("/purchase?operation=delete", { Id: purchase.Id, SyncToken: String(purchase.SyncToken) });
    notes.push(`Paid invoice 562188 and removed the December 3 expense. Payment ${payment562.Id}.`);
  } catch (error) {
    if (!/matched to a transaction that was downloaded/i.test(fault(error))) {
      await postQuickBooks("/billpayment?operation=delete", { Id: payment562.Id, SyncToken: String(payment562.SyncToken) });
      throw error;
    }
    await postQuickBooks("/billpayment?operation=delete", { Id: payment562.Id, SyncToken: String(payment562.SyncToken) });
    const offset = await postQuickBooks("/vendorcredit", {
      VendorRef: { value: "614" },
      TxnDate: "2026-12-03",
      DocNumber: "BANK-47713",
      PrivateNote: "QuickBooks would not delete the December 3 US Foods expense because it is matched to the bank. This reverses the food expense so invoice 562188 is paid without a second withdrawal.",
      Line: [{
        Amount: 3341.71,
        DetailType: "AccountBasedExpenseLineDetail",
        Description: "US Foods invoice 562188",
        AccountBasedExpenseLineDetail: { AccountRef: { value: "507" } },
      }],
    });
    const creditId = offset?.VendorCredit?.Id as string | undefined;
    if (!creditId) throw new Error("QuickBooks did not return the credit for the matched December 3 expense.");
    await postQuickBooks("/billpayment", {
      VendorRef: { value: "614" },
      TxnDate: "2026-12-03",
      TotalAmt: 0,
      PayType: "Check",
      PrivateNote: "Pays invoice 562188. The bank expense stays because QuickBooks would not delete it.",
      CheckPayment: { BankAccountRef: { value: "475" }, PrintStatus: "PrintComplete" },
      Line: [
        { Amount: 3341.71, LinkedTxn: [{ TxnId: "47112", TxnType: "Bill" }] },
        { Amount: 3341.71, LinkedTxn: [{ TxnId: creditId, TxnType: "VendorCredit" }] },
      ],
    });
    notes.push("Paid invoice 562188 and left the matched December 3 bank expense in place.");
  }

  const corrected157 = await addBillLine("47822", 94.91, "US Foods invoice 1579360 amount before the unused credit");
  if (Number(corrected157?.TotalAmt) !== 3884.96) throw new Error(`Invoice 1579360 is ${corrected157?.TotalAmt}, not 3884.96.`);
  const credit157 = await postQuickBooks("/vendorcredit", {
    VendorRef: { value: "614" },
    TxnDate: "2026-12-01",
    DocNumber: "1579360",
    PrivateNote: "US Foods credit 1579360, secondary number 2995111, unused on the December 27 invoice history.",
    Line: [{
      Amount: 94.91,
      DetailType: "AccountBasedExpenseLineDetail",
      Description: "US Foods credit 1579360",
      AccountBasedExpenseLineDetail: { AccountRef: { value: "507" } },
    }],
  });
  if (!credit157?.VendorCredit?.Id) throw new Error("QuickBooks did not return credit 1579360.");
  notes.push(`Set invoice 1579360 to 3884.96 and recorded the unused credit of 94.91 as ${credit157.VendorCredit.Id}.`);

  const bill184 = await createBill("1841462", "2026-12-08", "2027-01-07", 3536.65);
  const bill212 = await createBill("2122028", "2026-12-15", "2027-01-14", 2390.41);
  const bill238 = await createBill("2387357", "2026-12-22", "2027-01-21", 1533.63);
  await db.execute(sql`
    UPDATE accounting_payables
    SET qb_bill_id = ${bill184}, qb_vendor_id = '614', post_note = 'Posted to balance US Foods.'
    WHERE invoice_number = '1841462' AND qb_bill_id IS NULL
  `);
  await db.execute(sql`
    UPDATE accounting_payables
    SET qb_bill_id = ${bill212}, qb_vendor_id = '614', post_note = 'Posted to balance US Foods.'
    WHERE invoice_number = '2122028' AND qb_bill_id IS NULL
  `);
  notes.push(`Posted invoices 1841462 as ${bill184}, 2122028 as ${bill212}, and 2387357 as ${bill238}.`);

  const pay1217 = await postQuickBooks("/billpayment", {
    VendorRef: { value: "614" },
    TxnDate: "2026-12-17",
    TotalAmt: 3504.88,
    PayType: "Check",
    PrivateNote: "US Foods draft EFT1217. Match the bank feed to this payment. Do not categorize it as food.",
    CheckPayment: { BankAccountRef: { value: "475" }, PrintStatus: "PrintComplete" },
    Line: [{ Amount: 3504.88, LinkedTxn: [{ TxnId: "47500", TxnType: "Bill" }] }],
  });
  if (!pay1217?.BillPayment?.Id) throw new Error("QuickBooks did not return the December 17 payment.");
  const pay1224 = await postQuickBooks("/billpayment", {
    VendorRef: { value: "614" },
    TxnDate: "2026-12-24",
    TotalAmt: 2452.61,
    PayType: "Check",
    PrivateNote: "US Foods draft EFT1224. Match the bank feed to this payment. Do not categorize it as food.",
    CheckPayment: { BankAccountRef: { value: "475" }, PrintStatus: "PrintComplete" },
    Line: [{ Amount: 2452.61, LinkedTxn: [{ TxnId: "47826", TxnType: "Bill" }] }],
  });
  if (!pay1224?.BillPayment?.Id) throw new Error("QuickBooks did not return the December 24 payment.");
  notes.push(`Paid invoice 1102632 with payment ${pay1217.BillPayment.Id} and invoice 1363489 with payment ${pay1224.BillPayment.Id}.`);

  const oldBill = await readBill("45571");
  if (!oldBill?.Id || oldBill.DocNumber !== "813580" || Number(oldBill.Balance) !== 3271.49) {
    throw new Error("Bill 813580 changed before it could be removed.");
  }
  await postQuickBooks("/bill?operation=delete", { Id: oldBill.Id, SyncToken: String(oldBill.SyncToken) });
  notes.push("Removed bill 813580. It is not on the US Foods invoice history.");

  const vendor = await queryQuickBooks("SELECT Balance FROM Vendor WHERE Id = '614'");
  const open = await queryQuickBooks("SELECT DocNumber, TxnDate, TotalAmt, Balance FROM Bill WHERE VendorRef = '614' AND Balance > '0' MAXRESULTS 50");
  const openRows = (open.data?.QueryResponse?.Bill ?? []) as { DocNumber?: string; TxnDate: string; TotalAmt: number; Balance: number }[];
  const credits = await queryQuickBooks("SELECT * FROM VendorCredit WHERE VendorRef = '614' AND DocNumber = '1579360'");
  const creditRow = credits.data?.QueryResponse?.VendorCredit?.[0];
  console.log(JSON.stringify({
    notes,
    vendorBalance: vendor.data?.QueryResponse?.Vendor?.[0]?.Balance ?? null,
    openBills: openRows.map((bill) => ({ doc: bill.DocNumber, date: bill.TxnDate, total: Number(bill.TotalAmt), balance: Number(bill.Balance) })),
    openSum: Math.round(openRows.reduce((sum, bill) => sum + Number(bill.Balance), 0) * 100) / 100,
    credit157: creditRow ? { id: creditRow.Id, total: creditRow.TotalAmt, balance: creditRow.Balance } : null,
  }, null, 2));
} catch (error) {
  console.log(JSON.stringify({ notes, error: fault(error) }, null, 2));
}
await pool.end();
