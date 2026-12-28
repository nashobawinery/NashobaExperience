import { getGablesQuickBooksStatus, postQuickBooksBooks, queryQuickBooksBooks } from "./quickbooks-routes";

const GABLES_VENDOR = "Nashoba Valley Spirits";
const GABLES_EXPENSE_ACCOUNT = "Salaries:Health Insurance:Medical - Er Contribution";
const GABLES_EXPENSE_NUMBER = "42500";
const GABLES_BANK_NUMBER = "1067";

type QbRow = Record<string, unknown>;

function rows(data: { QueryResponse?: Record<string, unknown> } | undefined, entity: string) {
  const value = data?.QueryResponse?.[entity];
  return Array.isArray(value) ? value as QbRow[] : [];
}

function text(value: unknown) {
  return value == null ? "" : String(value);
}

function money(value: unknown) {
  const amount = Number(value);
  return Number.isFinite(amount) ? Math.round(amount * 100) / 100 : 0;
}

function refValue(ref: unknown) {
  if (!ref || typeof ref !== "object") return "";
  return text((ref as { value?: unknown }).value);
}

function faultMessage(error: unknown) {
  const err = error as { response?: { data?: { Fault?: { Error?: { Detail?: string; Message?: string }[] } } }; message?: string };
  const item = err.response?.data?.Fault?.Error?.[0];
  return item?.Detail || item?.Message || err.message || "QuickBooks request failed";
}

async function gablesQuery(statement: string) {
  const result = await queryQuickBooksBooks("gables", statement);
  return result.data as { QueryResponse?: Record<string, unknown> };
}

async function findOne(statement: string, entity: string) {
  return rows(await gablesQuery(statement), entity)[0];
}

function quote(value: string) {
  return value.replace(/'/g, "\\'");
}

type OpenCredit = { id: string; type: "VendorCredit" | "Check" | "BillPayment"; balance: number };

async function openCredits(vendorId: string) {
  const credits: OpenCredit[] = [];
  const vendorCredits = rows(await gablesQuery(`SELECT * FROM VendorCredit WHERE VendorRef = '${vendorId}' AND Balance > '0' MAXRESULTS 100`), "VendorCredit");
  for (const credit of vendorCredits) {
    const balance = money(credit.Balance);
    if (balance > 0) credits.push({ id: text(credit.Id), type: "VendorCredit", balance });
  }

  const payments = rows(await gablesQuery(`SELECT * FROM BillPayment WHERE VendorRef = '${vendorId}' MAXRESULTS 200`), "BillPayment");
  for (const payment of payments) {
    const unapplied = money(payment.UnappliedAmt ?? payment.Balance);
    if (unapplied > 0) credits.push({ id: text(payment.Id), type: "BillPayment", balance: unapplied });
  }

  const purchases = rows(await gablesQuery(`SELECT * FROM Purchase WHERE TxnDate >= '2026-01-01' MAXRESULTS 1000`), "Purchase");
  for (const purchase of purchases) {
    if (refValue(purchase.EntityRef) !== vendorId) continue;
    const lines = Array.isArray(purchase.Line) ? purchase.Line as QbRow[] : [];
    const paysPayable = lines.some((line) => {
      const detail = line.AccountBasedExpenseLineDetail as { AccountRef?: { name?: string; value?: string } } | undefined;
      const accountName = text(detail?.AccountRef?.name);
      return /accounts payable/i.test(accountName) || text(detail?.AccountRef?.value) === "20000";
    });
    if (!paysPayable && text(purchase.PaymentType) !== "Check") continue;
    const linked = lines.flatMap((line) => Array.isArray(line.LinkedTxn) ? line.LinkedTxn as { TxnId?: string; TxnType?: string }[] : []);
    if (linked.some((link) => link.TxnType === "Bill")) continue;
    const balance = money(purchase.Balance ?? purchase.UnappliedAmt);
    const openAmount = balance > 0 ? balance : 0;
    if (openAmount > 0) credits.push({ id: text(purchase.Id), type: "Check", balance: openAmount });
  }

  return credits;
}

export async function postAndPayGablesHealthcare(input: {
  invoiceNumber: string;
  amount: number;
  billingMonth: string;
  employer: number;
  employee: number;
  txnDate: string;
}) {
  const status = await getGablesQuickBooksStatus();
  if (!status.connected) {
    return { posted: false, paid: false, note: "The Gables QuickBooks is not connected, so the Gables bill was not entered." };
  }

  const amount = money(input.amount);
  if (amount <= 0) return { posted: false, paid: false, note: "The Gables invoice amount is missing." };

  try {
    const vendor = await findOne(`SELECT * FROM Vendor WHERE DisplayName = '${quote(GABLES_VENDOR)}' MAXRESULTS 1`, "Vendor");
    if (!vendor?.Id) return { posted: false, paid: false, note: "Nashoba Valley Spirits was not found in Gables QuickBooks." };

    const account = await findOne(`SELECT * FROM Account WHERE FullyQualifiedName = '${quote(GABLES_EXPENSE_ACCOUNT)}' MAXRESULTS 1`, "Account")
      || await findOne(`SELECT * FROM Account WHERE AcctNum = '${GABLES_EXPENSE_NUMBER}' MAXRESULTS 1`, "Account");
    if (!account?.Id) return { posted: false, paid: false, note: "The Gables health insurance account was not found." };

    const bank = await findOne(`SELECT * FROM Account WHERE AcctNum = '${GABLES_BANK_NUMBER}' MAXRESULTS 1`, "Account");
    if (!bank?.Id) return { posted: false, paid: false, note: "Rollstone checking 1067 was not found in Gables QuickBooks." };

    const vendorId = text(vendor.Id);
    const invoiceNumber = input.invoiceNumber.slice(0, 21);
    let bill = await findOne(`SELECT * FROM Bill WHERE DocNumber = '${quote(invoiceNumber)}' AND VendorRef = '${vendorId}' MAXRESULTS 1`, "Bill");
    if (!bill) {
      const created = await postQuickBooksBooks("gables", "/bill", {
        VendorRef: { value: vendorId },
        TxnDate: input.txnDate,
        DocNumber: invoiceNumber,
        PrivateNote: `Nashoba Valley health insurance invoice ${invoiceNumber} for ${input.billingMonth}. Employer ${input.employer.toFixed(2)}. Employee ${input.employee.toFixed(2)}.`,
        Line: [{
          Amount: amount,
          DetailType: "AccountBasedExpenseLineDetail",
          Description: `Nashoba Valley health insurance ${input.billingMonth}`,
          AccountBasedExpenseLineDetail: { AccountRef: { value: text(account.Id) } },
        }],
      });
      const billId = text(created?.Bill?.Id);
      if (!billId) return { posted: false, paid: false, note: "Gables QuickBooks did not return the bill." };
      bill = await findOne(`SELECT * FROM Bill WHERE Id = '${billId}'`, "Bill");
    }

    const billId = text(bill?.Id);
    let balance = money(bill?.Balance ?? amount);
    if (!billId) return { posted: false, paid: false, note: "The Gables bill could not be read after it was entered." };
    if (balance <= 0) {
      return { posted: true, paid: true, billId, note: `Gables bill ${invoiceNumber} is already paid.` };
    }

    const credits = await openCredits(vendorId);
    const applied: { amount: number; id: string; type: OpenCredit["type"] }[] = [];
    let creditLeft = balance;
    for (const credit of credits) {
      if (creditLeft <= 0) break;
      const use = Math.min(credit.balance, creditLeft);
      if (use <= 0) continue;
      applied.push({ amount: use, id: credit.id, type: credit.type });
      creditLeft = money(creditLeft - use);
    }

    const cash = money(balance - applied.reduce((sum, credit) => sum + credit.amount, 0));
    if (cash > 0) {
      const vendorNow = await findOne(`SELECT * FROM Vendor WHERE Id = '${vendorId}'`, "Vendor");
      const vendorBalance = money(vendorNow?.Balance);
      if (vendorBalance + 0.001 < cash) {
        return {
          posted: true,
          paid: false,
          billId,
          note: `Gables bill ${invoiceNumber} was entered. An open credit is still on Nashoba Valley Spirits, so no new check was written.`,
        };
      }
    }
    const payment = await postQuickBooksBooks("gables", "/billpayment", {
      VendorRef: { value: vendorId },
      TxnDate: input.txnDate,
      TotalAmt: cash,
      PayType: "Check",
      PrivateNote: `Paid Nashoba Valley health insurance invoice ${invoiceNumber}.`,
      CheckPayment: { BankAccountRef: { value: text(bank.Id) }, PrintStatus: cash > 0 ? "NeedToPrint" : "NotSet" },
      Line: [
        { Amount: balance, LinkedTxn: [{ TxnId: billId, TxnType: "Bill" }] },
        ...applied.map((credit) => ({
          Amount: credit.amount,
          LinkedTxn: [{ TxnId: credit.id, TxnType: credit.type }],
        })),
      ],
    });
    const paymentId = text(payment?.BillPayment?.Id);
    if (!paymentId) return { posted: true, paid: false, billId, note: `Gables bill ${invoiceNumber} was entered. QuickBooks did not return the payment.` };

    const paidBill = await findOne(`SELECT * FROM Bill WHERE Id = '${billId}'`, "Bill");
    balance = money(paidBill?.Balance);
    if (balance > 0) {
      return { posted: true, paid: false, billId, paymentId, note: `Gables bill ${invoiceNumber} was entered. ${balance.toFixed(2)} is still open.` };
    }
    const creditUsed = applied.reduce((sum, credit) => sum + credit.amount, 0);
    const note = cash > 0
      ? `Gables bill ${invoiceNumber} was entered and a ${cash.toFixed(2)} check from Rollstone checking is ready to print.${creditUsed > 0 ? ` ${creditUsed.toFixed(2)} came from the open credit.` : ""}`
      : `Gables bill ${invoiceNumber} was entered and paid from the open credit.`;
    return { posted: true, paid: true, billId, paymentId, note };
  } catch (error) {
    return { posted: false, paid: false, note: faultMessage(error) };
  }
}
