import { sql } from "drizzle-orm";
import { db } from "./db";
import { calculateHealthcareAllocation } from "./accounting-routes";
import { postAndPayGablesHealthcare } from "./gables-healthcare";
import { postQuickBooks, queryQuickBooks, uploadQuickBooksAttachment } from "./quickbooks-routes";
import sgMail from "@sendgrid/mail";

const UHC_VENDOR_ID = "513";
const GABLES_CUSTOMER_ID = "128";
const GABLES_ITEM_ID = "281";
const CLINTON_BANK_ID = "475";

type QbRow = Record<string, unknown>;

type Subscriber = { name: string; amount: number };

type InvoiceReading = {
  invoiceNumber: string;
  billDate: string;
  dueDate: string;
  coverageMonth: string;
  total: number;
  subscribers: Subscriber[];
};

type BookedPerson = {
  fullName: string;
  companyName: string;
  premium: number;
  employer: number;
  employee: number;
  elections: { category: string; premium: number; employer: number; employee: number }[];
};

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

function quote(value: string) {
  return value.replace(/'/g, "\\'");
}

function faultMessage(error: unknown) {
  const err = error as { response?: { data?: { Fault?: { Error?: { Detail?: string; Message?: string }[] } } }; message?: string };
  const item = err.response?.data?.Fault?.Error?.[0];
  return item?.Detail || item?.Message || err.message || "QuickBooks request failed";
}

async function nashobaQuery(statement: string, entity: string) {
  const result = await queryQuickBooks(statement);
  return rows(result.data as { QueryResponse?: Record<string, unknown> }, entity);
}

export function isUnitedHealthcareBill(input: { text: string; vendorName?: string | null; filename?: string | null }) {
  const haystack = `${input.vendorName || ""}\n${input.filename || ""}\n${input.text}`.toLowerCase();
  return /united\s*health/.test(haystack) || haystack.includes("1481121");
}

function normalizeName(value: string) {
  return value.toLowerCase().replace(/[^a-z\s]/g, " ").replace(/\s+/g, " ").trim();
}

function nameMatches(invoiceName: string, fullName: string) {
  const invoice = normalizeName(invoiceName);
  const full = normalizeName(fullName);
  if (!invoice || !full) return false;
  if (invoice === full || full.includes(invoice) || invoice.includes(full)) return true;
  const invoiceParts = invoice.split(" ");
  const fullParts = full.split(" ");
  const last = fullParts[fullParts.length - 1];
  if (last && invoiceParts.includes(last)) return true;
  if (/chef matt|sciabarrasi/.test(invoice) && /sciabarrasi/.test(full)) return true;
  if (/^rich\b/.test(invoice) && /richard pelletier/.test(full)) return true;
  if (/^cindy\b/.test(invoice) && /cynthia pelletier/.test(full)) return true;
  if (/dangona|d angona/.test(invoice) && /dangona/.test(full)) return true;
  return false;
}

async function readUnitedHealthcareInvoice(input: { text: string; filename: string; mime: string; content: Buffer | null }): Promise<InvoiceReading> {
  const OpenAI = (await import("openai")).default;
  const openai = new OpenAI();
  const content: { type: "text" | "image_url"; text?: string; image_url?: { url: string } }[] = [{
    type: "text",
    text: `File: ${input.filename}\n\nUnitedHealthcare bill text:\n${input.text.slice(0, 18000)}`,
  }];
  if (input.content && /^image\//i.test(input.mime)) {
    content.push({ type: "image_url", image_url: { url: `data:${input.mime};base64,${input.content.toString("base64")}` } });
  }
  const response = await openai.chat.completions.create({
    model: "gpt-4o",
    temperature: 0,
    response_format: { type: "json_object" },
    messages: [
      {
        role: "system",
        content: "You read a UnitedHealthcare premium invoice for Nashoba Valley. Return JSON with invoiceNumber, billDate, dueDate, coverageMonth, total, and subscribers. Dates are YYYY-MM-DD. coverageMonth is YYYY-MM for the coverage period, usually the month after the invoice date. total is the invoice total. subscribers is an array of {name, amount} for each covered employee or subscriber and that person's premium on this invoice. Use the name printed on the invoice. Use null when a value is not on the document.",
      },
      { role: "user", content },
    ],
  });
  const parsed = JSON.parse(response.choices[0]?.message?.content || "{}") as {
    invoiceNumber?: string | null;
    billDate?: string | null;
    dueDate?: string | null;
    coverageMonth?: string | null;
    total?: number | null;
    subscribers?: { name?: string; amount?: number | null }[];
  };
  const billDate = String(parsed.billDate || "").slice(0, 10);
  const coverageMonth = /^\d{4}-\d{2}$/.test(String(parsed.coverageMonth || ""))
    ? String(parsed.coverageMonth)
    : /^\d{4}-\d{2}-\d{2}$/.test(billDate)
      ? nextMonth(billDate.slice(0, 7))
      : "";
  return {
    invoiceNumber: String(parsed.invoiceNumber || "").trim(),
    billDate,
    dueDate: String(parsed.dueDate || billDate).slice(0, 10),
    coverageMonth,
    total: money(parsed.total),
    subscribers: (parsed.subscribers || []).flatMap((row) => {
      const name = String(row.name || "").trim();
      const amount = money(row.amount);
      return name && amount > 0 ? [{ name, amount }] : [];
    }),
  };
}

function nextMonth(billingMonth: string) {
  const [year, month] = billingMonth.split("-").map(Number);
  const date = new Date(year, month, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

async function accountId(name: string) {
  const found = await nashobaQuery(`SELECT Id, FullyQualifiedName FROM Account WHERE FullyQualifiedName = '${quote(name)}' MAXRESULTS 1`, "Account");
  return text(found[0]?.Id);
}

async function priorEmployerAccounts() {
  const bills = await nashobaQuery(`SELECT * FROM Bill WHERE VendorRef = '${UHC_VENDOR_ID}' ORDERBY TxnDate DESC MAXRESULTS 1`, "Bill");
  const lines = Array.isArray(bills[0]?.Line) ? bills[0].Line as QbRow[] : [];
  const accounts = new Map<string, string>();
  for (const line of lines) {
    const description = text(line.Description);
    if (!/employer/i.test(description) || /gables/i.test(description)) continue;
    const detail = line.AccountBasedExpenseLineDetail as { AccountRef?: { value?: string } } | undefined;
    const account = text(detail?.AccountRef?.value);
    if (account) accounts.set(normalizeName(description), account);
  }
  return accounts;
}

function employerAccountFor(personName: string, prior: Map<string, string>, restaurantId: string, wineryId: string) {
  for (const [description, account] of prior) {
    if (nameMatches(description, personName) || nameMatches(personName, description)) return account;
  }
  if (/dangona|sciabarrasi/i.test(personName)) return restaurantId;
  return wineryId;
}

async function sendUnmatchedEmail(input: { invoiceNumber: string; coverageMonth: string; names: string; filename: string }) {
  const apiKey = process.env.SENDGRID_API_KEY;
  if (!apiKey) throw new Error("Email is not configured");
  sgMail.setApiKey(apiKey);
  const subject = `UnitedHealthcare invoice ${input.invoiceNumber} stopped: name not on the employee list`;
  const text = [
    `UnitedHealthcare invoice ${input.invoiceNumber} for ${input.coverageMonth} was not booked.`,
    `These names are not identified in the Health Care employee allocation: ${input.names}.`,
    "Add each missing person to the Health Care employee list and assign the company. Then open the bill in Bill Pay and push the entry.",
    `File: ${input.filename}`,
  ].join("\n");
  await sgMail.send({
    to: "email@nashobawinery.com",
    from: process.env.SENDGRID_FROM_EMAIL || "email@nashobawinery.com",
    subject,
    text,
    html: `<p>${text.replace(/\n/g, "<br>")}</p>`,
  });
}

async function saveNote(id: string, note: string, billId?: string) {
  await db.execute(sql`
    UPDATE accounting_payables
    SET post_note = ${note},
        qb_bill_id = COALESCE(${billId ?? null}, qb_bill_id),
        vendor_name = 'United Healthcare',
        qb_vendor_id = ${UHC_VENDOR_ID}
    WHERE id = ${id}
  `);
}

export async function bookUnitedHealthcareBill(input: {
  payableId: string;
  text: string;
  filename: string;
  mime: string;
  content: Buffer | null;
}) {
  const reading = await readUnitedHealthcareInvoice(input);
  if (!reading.invoiceNumber || !/^\d{4}-\d{2}-\d{2}$/.test(reading.billDate) || reading.total <= 0 || !/^\d{4}-\d{2}$/.test(reading.coverageMonth)) {
    const note = "The UnitedHealthcare invoice number, date, coverage month, or total could not be read, so the books were not changed.";
    await saveNote(input.payableId, note);
    return { posted: false, note };
  }

  const provider = await db.execute(sql`SELECT id FROM accounting_benefit_providers WHERE name = 'UnitedHealthcare' LIMIT 1`);
  const providerId = (provider.rows[0] as { id?: string } | undefined)?.id;
  if (!providerId) {
    const note = "UnitedHealthcare is not set up in Health Care Insurance Allocation.";
    await saveNote(input.payableId, note);
    return { posted: false, note };
  }

  const allocation = await calculateHealthcareAllocation(reading.coverageMonth, providerId);
  if (!allocation.ready) {
    const note = allocation.warnings[0] || "The health care allocation is not ready, so the books were not changed.";
    await saveNote(input.payableId, note);
    return { posted: false, note };
  }

  const people = allocation.companies.flatMap((company) => company.participants.map((person) => ({
    fullName: person.fullName,
    companyName: person.companyName,
    premium: person.premium,
    employer: person.employer,
    employee: person.employee,
    elections: person.elections.flatMap((election) => election.premium == null || election.employer == null || election.employee == null ? [] : [{
      category: election.category,
      premium: election.premium,
      employer: election.employer,
      employee: election.employee,
    }]),
  })));

  const unmatched = reading.subscribers.filter((subscriber) => !people.some((person) => nameMatches(subscriber.name, person.fullName)));
  if (unmatched.length > 0) {
    const names = unmatched.map((row) => row.name).join(", ");
    let note = `Stopped. These names are not identified in the Health Care employee allocation: ${names}. Add each person to the list and assign the company, then push the entry.`;
    try {
      await sendUnmatchedEmail({
        invoiceNumber: reading.invoiceNumber,
        coverageMonth: reading.coverageMonth,
        names,
        filename: input.filename,
      });
      note = `${note} An email was sent to email@nashobawinery.com.`;
    } catch (error) {
      note = `${note} The email to email@nashobawinery.com did not send: ${error instanceof Error ? error.message : "email failed"}.`;
    }
    await saveNote(input.payableId, note);
    return { posted: false, note };
  }

  const allocatedTotal = money(people.reduce((sum, person) => sum + person.premium, 0));
  if (Math.abs(allocatedTotal - reading.total) > 1) {
    const note = `The allocation total ${allocatedTotal.toFixed(2)} does not match the UnitedHealthcare invoice ${reading.total.toFixed(2)}, so the books were not changed.`;
    await saveNote(input.payableId, note);
    return { posted: false, note };
  }

  try {
    const employeeAccount = await accountId("Medical, Dental, Eye  Insurance EE") || "298";
    const receivableAccount = await accountId("Medical Receivable from Gables");
    const restaurantAccount = await accountId("Wages, Salaries and Payroll Exp:Employee Benefits:Group Insurance - Restaurant");
    const wineryAccount = await accountId("Wages, Salaries and Payroll Exp:Employee Benefits:Group Insurance - Winery");
    if (!employeeAccount || !receivableAccount || !restaurantAccount || !wineryAccount) {
      const note = "A Nashoba health insurance account was not found, so the books were not changed.";
      await saveNote(input.payableId, note);
      return { posted: false, note };
    }

    const nashobaPeople = people.filter((person) => person.companyName === "Nashoba Valley");
    const gablesPeople = people.filter((person) => person.companyName !== "Nashoba Valley");
    const gablesAmount = money(gablesPeople.reduce((sum, person) => sum + person.premium, 0));
    const priorAccounts = await priorEmployerAccounts();

    let bill = (await nashobaQuery(`SELECT * FROM Bill WHERE DocNumber = '${quote(reading.invoiceNumber)}' AND VendorRef = '${UHC_VENDOR_ID}' MAXRESULTS 1`, "Bill"))[0];
    if (!bill) {
      const lines = [
        ...nashobaPeople.flatMap((person) => person.elections.flatMap((election) => {
          const employerAccount = employerAccountFor(person.fullName, priorAccounts, restaurantAccount, wineryAccount);
          return [
            election.employee > 0 ? {
              Amount: election.employee,
              DetailType: "AccountBasedExpenseLineDetail",
              Description: `${person.fullName} ${election.category} employee`,
              AccountBasedExpenseLineDetail: { AccountRef: { value: employeeAccount } },
            } : null,
            election.employer > 0 ? {
              Amount: election.employer,
              DetailType: "AccountBasedExpenseLineDetail",
              Description: `${person.fullName} ${election.category} employer`,
              AccountBasedExpenseLineDetail: { AccountRef: { value: employerAccount } },
            } : null,
          ].filter((line) => line !== null);
        })),
        {
          Amount: gablesAmount,
          DetailType: "AccountBasedExpenseLineDetail",
          Description: "Gables Reimbursement",
          AccountBasedExpenseLineDetail: { AccountRef: { value: receivableAccount } },
        },
      ];
      const lineTotal = money(lines.reduce((sum, line) => sum + money(line?.Amount), 0));
      if (Math.abs(lineTotal - reading.total) > 1) {
        const note = `The Nashoba bill lines add to ${lineTotal.toFixed(2)}, and the invoice is ${reading.total.toFixed(2)}. The books were not changed.`;
        await saveNote(input.payableId, note);
        return { posted: false, note };
      }
      const created = await postQuickBooks("/bill", {
        VendorRef: { value: UHC_VENDOR_ID },
        TxnDate: reading.billDate,
        DueDate: /^\d{4}-\d{2}-\d{2}$/.test(reading.dueDate) ? reading.dueDate : reading.billDate,
        DocNumber: reading.invoiceNumber.slice(0, 21),
        PrivateNote: `Coverage ${reading.coverageMonth}. UnitedHealthcare invoice ${reading.invoiceNumber}. Entered from bills@nashobawinery.com.`,
        Line: lines,
      });
      const billId = text(created?.Bill?.Id);
      if (!billId) {
        const note = "Nashoba QuickBooks did not return the UnitedHealthcare bill.";
        await saveNote(input.payableId, note);
        return { posted: false, note };
      }
      bill = (await nashobaQuery(`SELECT * FROM Bill WHERE Id = '${billId}'`, "Bill"))[0];
      if (input.content && !/text\/plain/i.test(input.mime)) {
        try {
          await uploadQuickBooksAttachment({
            entityType: "Bill",
            entityId: billId,
            filename: input.filename || "unitedhealthcare.pdf",
            mimeType: input.mime || "application/pdf",
            content: input.content,
          });
        } catch (error) {
          console.error("[UHC] Bill was created and the file was not attached:", error instanceof Error ? error.message : "attach failed");
        }
      }
    }

    const billId = text(bill?.Id);
    if (money(bill?.Balance) > 0) {
      await postQuickBooks("/billpayment", {
        VendorRef: { value: UHC_VENDOR_ID },
        TxnDate: reading.dueDate || reading.billDate,
        TotalAmt: money(bill?.Balance),
        PayType: "Check",
        DocNumber: "ACH",
        PrivateNote: `Paid UnitedHealthcare invoice ${reading.invoiceNumber}.`,
        CheckPayment: { BankAccountRef: { value: CLINTON_BANK_ID }, PrintStatus: "PrintComplete" },
        Line: [{ Amount: money(bill?.Balance), LinkedTxn: [{ TxnId: billId, TxnType: "Bill" }] }],
      });
    }

    let invoice = (await nashobaQuery(`SELECT * FROM Invoice WHERE DocNumber = '${quote(reading.invoiceNumber)}' AND CustomerRef = '${GABLES_CUSTOMER_ID}' MAXRESULTS 1`, "Invoice"))[0];
    if (!invoice && gablesAmount > 0) {
      const created = await postQuickBooks("/invoice", {
        CustomerRef: { value: GABLES_CUSTOMER_ID },
        TxnDate: reading.billDate,
        DocNumber: reading.invoiceNumber.slice(0, 21),
        PrivateNote: `Nashoba Valley health insurance invoice ${reading.invoiceNumber} for ${reading.coverageMonth}.`,
        Line: gablesPeople.flatMap((person) => person.elections.flatMap((election) => [
          election.employee > 0 ? {
            Amount: election.employee,
            DetailType: "SalesItemLineDetail",
            Description: `Reimburse Health Ins. Employee - ${person.fullName} ${election.category}`,
            SalesItemLineDetail: { ItemRef: { value: GABLES_ITEM_ID } },
          } : null,
          election.employer > 0 ? {
            Amount: election.employer,
            DetailType: "SalesItemLineDetail",
            Description: `Employer Contribution to Health - ${person.fullName} ${election.category}`,
            SalesItemLineDetail: { ItemRef: { value: GABLES_ITEM_ID } },
          } : null,
        ].filter((line) => line !== null))),
      });
      const invoiceId = text(created?.Invoice?.Id);
      if (!invoiceId) {
        const note = `UnitedHealthcare invoice ${reading.invoiceNumber} is in Nashoba QuickBooks. The Gables invoice was not created.`;
        await saveNote(input.payableId, note, billId);
        return { posted: true, note };
      }
      invoice = (await nashobaQuery(`SELECT * FROM Invoice WHERE Id = '${invoiceId}'`, "Invoice"))[0];
    }

    const invoiceId = text(invoice?.Id);
    let invoiceBalance = money(invoice?.Balance);
    if (invoiceId && invoiceBalance > 0) {
      const openPayments = await nashobaQuery(`SELECT * FROM Payment WHERE CustomerRef = '${GABLES_CUSTOMER_ID}' AND UnappliedAmt > '0' MAXRESULTS 20`, "Payment");
      for (const payment of openPayments) {
        if (invoiceBalance <= 0) break;
        const unapplied = money(payment.UnappliedAmt);
        const use = Math.min(unapplied, invoiceBalance);
        if (use <= 0) continue;
        const existingLines = Array.isArray(payment.Line) ? payment.Line as QbRow[] : [];
        await postQuickBooks("/payment", {
          Id: text(payment.Id),
          SyncToken: text(payment.SyncToken),
          sparse: true,
          CustomerRef: { value: GABLES_CUSTOMER_ID },
          TotalAmt: money(payment.TotalAmt),
          Line: [
            ...existingLines.map((line) => ({
              Amount: money(line.Amount),
              LinkedTxn: line.LinkedTxn,
            })),
            { Amount: use, LinkedTxn: [{ TxnId: invoiceId, TxnType: "Invoice" }] },
          ],
        });
        invoice = (await nashobaQuery(`SELECT * FROM Invoice WHERE Id = '${invoiceId}'`, "Invoice"))[0];
        invoiceBalance = money(invoice?.Balance);
      }
    }
    if (invoiceId && invoiceBalance > 0) {
      await postQuickBooks("/payment", {
        CustomerRef: { value: GABLES_CUSTOMER_ID },
        TxnDate: reading.billDate,
        TotalAmt: invoiceBalance,
        DepositToAccountRef: { value: CLINTON_BANK_ID },
        PrivateNote: `Gables payment of health insurance invoice ${reading.invoiceNumber}.`,
        Line: [{ Amount: invoiceBalance, LinkedTxn: [{ TxnId: invoiceId, TxnType: "Invoice" }] }],
      });
    }

    const gables = gablesAmount > 0
      ? await postAndPayGablesHealthcare({
        invoiceNumber: reading.invoiceNumber,
        amount: gablesAmount,
        billingMonth: reading.coverageMonth,
        employer: money(gablesPeople.reduce((sum, person) => sum + person.employer, 0)),
        employee: money(gablesPeople.reduce((sum, person) => sum + person.employee, 0)),
        txnDate: reading.billDate,
      })
      : { posted: true, paid: true, note: "This invoice has no Gables employees." };

    const note = [
      `UnitedHealthcare invoice ${reading.invoiceNumber} for ${reading.coverageMonth} was booked in Nashoba and paid from Clinton Savings.`,
      `The Gables invoice is ${gablesAmount.toFixed(2)}.`,
      gables.note,
    ].join(" ");
    await saveNote(input.payableId, note, billId);
    return { posted: true, paid: gables.paid, note };
  } catch (error) {
    const note = faultMessage(error);
    await saveNote(input.payableId, note);
    return { posted: false, note };
  }
}
