import { queryQuickBooks, postQuickBooks } from "../server/quickbooks-routes";
import { pool } from "../server/db";

function first(result: { data?: { QueryResponse?: Record<string, unknown> } }, key: string) {
  const value = result.data?.QueryResponse?.[key];
  return Array.isArray(value) ? value[0] : undefined;
}

function fault(result: unknown) {
  const data = result as { Fault?: { Error?: { Message?: string; Detail?: string }[] }; message?: string };
  const error = data?.Fault?.Error?.[0];
  return error ? `${error.Message || ""} ${error.Detail || ""}`.trim() : "";
}

const templateBill = first(await queryQuickBooks("SELECT * FROM Bill WHERE Id = '44842'"), "Bill") as {
  Line: { Amount: number; Description?: string; DetailType: string; AccountBasedExpenseLineDetail?: { AccountRef: { value: string } } }[];
};
const templateInvoice = first(await queryQuickBooks("SELECT * FROM Invoice WHERE Id = '44844'"), "Invoice") as {
  Line: { Amount: number; Description?: string; DetailType: string; SalesItemLineDetail?: { ItemRef: { value: string }; Qty?: number; UnitPrice?: number } }[];
};

const billTotal = templateBill.Line.reduce((sum, line) => sum + (line.DetailType === "AccountBasedExpenseLineDetail" ? Number(line.Amount) : 0), 0);
const invoiceTotal = templateInvoice.Line.reduce((sum, line) => sum + (line.DetailType === "SalesItemLineDetail" ? Number(line.Amount) : 0), 0);
if (Math.round(billTotal * 100) !== 1056606 || Math.round(invoiceTotal * 100) !== 343017) {
  throw new Error(`Template totals changed: bill ${billTotal} invoice ${invoiceTotal}`);
}

const months = [
  { billDate: "2026-09-10", due: "2026-10-01", paid: "2026-09-08", doc: "596936301250", note: "Coverage Oct 1-31, 2026" },
  { billDate: "2026-10-10", due: "2026-11-01", paid: "2026-10-07", doc: "UHC-2026-11", note: "Coverage Nov 1-30, 2026. Clinton draft 10566.06. Carrier invoice number not in hand." },
  { billDate: "2026-11-10", due: "2026-12-01", paid: "2026-11-05", doc: "UHC-2026-12", note: "Coverage Dec 1-31, 2026. Clinton draft 10566.06. Carrier invoice number not in hand." },
];

const created: { doc: string; billId: string; paymentId: string; invoiceId: string }[] = [];

for (const month of months) {
  const existingBill = first(await queryQuickBooks(`SELECT * FROM Bill WHERE DocNumber = '${month.doc}'`), "Bill") as { Id?: string } | undefined;
  const existingInvoice = first(await queryQuickBooks(`SELECT * FROM Invoice WHERE DocNumber = '${month.doc}'`), "Invoice") as { Id?: string } | undefined;
  if (existingBill?.Id || existingInvoice?.Id) {
    throw new Error(`Already exists for ${month.doc}: bill ${existingBill?.Id || ""} invoice ${existingInvoice?.Id || ""}`);
  }

  const billResult = await postQuickBooks("/bill", {
    VendorRef: { value: "513" },
    APAccountRef: { value: "434" },
    TxnDate: month.billDate,
    DueDate: month.due,
    DocNumber: month.doc,
    PrivateNote: month.note,
    Line: templateBill.Line.filter((line) => line.DetailType === "AccountBasedExpenseLineDetail").map((line) => ({
      Amount: line.Amount,
      Description: line.Description,
      DetailType: "AccountBasedExpenseLineDetail",
      AccountBasedExpenseLineDetail: { AccountRef: { value: line.AccountBasedExpenseLineDetail?.AccountRef.value } },
    })),
  });
  const billId = (billResult as { Bill?: { Id?: string } }).Bill?.Id;
  if (!billId) throw new Error(`Bill ${month.doc} failed: ${fault(billResult) || "no id"}`);

  const paymentResult = await postQuickBooks("/billpayment", {
    VendorRef: { value: "513" },
    PayType: "Check",
    CheckPayment: { BankAccountRef: { value: "475" }, PrintStatus: "NotSet" },
    TxnDate: month.paid,
    DocNumber: "ACH",
    TotalAmt: 10566.06,
    PrivateNote: month.note,
    Line: [{ Amount: 10566.06, LinkedTxn: [{ TxnId: billId, TxnType: "Bill" }] }],
  });
  const paymentId = (paymentResult as { BillPayment?: { Id?: string } }).BillPayment?.Id;
  if (!paymentId) throw new Error(`Payment ${month.doc} failed: ${fault(paymentResult) || "no id"}`);

  const invoiceResult = await postQuickBooks("/invoice", {
    CustomerRef: { value: "128" },
    TxnDate: month.billDate,
    DueDate: month.due,
    DocNumber: month.doc,
    PrivateNote: month.note,
    Line: templateInvoice.Line.filter((line) => line.DetailType === "SalesItemLineDetail").map((line) => ({
      Amount: line.Amount,
      Description: line.Description,
      DetailType: "SalesItemLineDetail",
      SalesItemLineDetail: {
        ItemRef: { value: "281" },
        Qty: line.SalesItemLineDetail?.Qty ?? 1,
        UnitPrice: line.SalesItemLineDetail?.UnitPrice ?? line.Amount,
      },
    })),
  });
  const invoiceId = (invoiceResult as { Invoice?: { Id?: string } }).Invoice?.Id;
  if (!invoiceId) throw new Error(`Invoice ${month.doc} failed: ${fault(invoiceResult) || "no id"}`);
  created.push({ doc: month.doc, billId, paymentId, invoiceId });
}

const current = first(await queryQuickBooks("SELECT * FROM Payment WHERE Id = '47970'"), "Payment") as {
  Id: string;
  SyncToken: string;
  CustomerRef: { value: string };
  TotalAmt: number;
  TxnDate: string;
  DepositToAccountRef?: { value: string };
  PrivateNote?: string;
  Line: { Amount: number; LinkedTxn: { TxnId: string; TxnType: string }[] }[];
};

const applyLines = [
  ...current.Line.map((line) => ({ Amount: line.Amount, LinkedTxn: line.LinkedTxn })),
  ...created.map((row) => ({ Amount: 3430.17, LinkedTxn: [{ TxnId: row.invoiceId, TxnType: "Invoice" }] })),
];
const applied = applyLines.reduce((sum, line) => sum + Number(line.Amount), 0);
if (Math.round(applied * 100) !== 3701532) throw new Error(`Applied total ${applied} does not match 37015.32`);

const update = await postQuickBooks("/payment", {
  Id: current.Id,
  SyncToken: current.SyncToken,
  sparse: true,
  CustomerRef: current.CustomerRef,
  TotalAmt: current.TotalAmt,
  TxnDate: current.TxnDate,
  DepositToAccountRef: current.DepositToAccountRef,
  PrivateNote: current.PrivateNote,
  Line: applyLines,
});
const updated = (update as { Payment?: { Id?: string; UnappliedAmt?: number } }).Payment;
if (!updated?.Id) throw new Error(`Payment apply failed: ${fault(update) || "no id"}`);

const customer = first(await queryQuickBooks("SELECT * FROM Customer WHERE Id = '128'"), "Customer") as { Balance?: number };
console.log(JSON.stringify({ created, unapplied: updated.UnappliedAmt, customerBalance: customer?.Balance }, null, 2));
await pool.end();
