import { postQuickBooks, queryQuickBooks } from "../server/quickbooks-routes";
import { pool } from "../server/db";

function fault(error: unknown) {
  const err = error as { response?: { data?: { Fault?: { Error?: { Detail?: string; Message?: string }[] } } }; message?: string };
  const item = err.response?.data?.Fault?.Error?.[0];
  return item?.Detail || item?.Message || err.message || "QuickBooks request failed";
}

try {
  const created = await postQuickBooks("/journalentry", {
    TxnDate: "2026-12-27",
    DocNumber: "USF-30602",
    PrivateNote: "The April 3, 2025 US Foods payment was 81.25. QuickBooks would not keep the 39.70 purchase credit on that payment, so the payment now shows 120.95. This restores the 39.70.",
    Line: [
      {
        Amount: 39.7,
        Description: "Restore US Foods payment 30602 to 81.25",
        DetailType: "JournalEntryLineDetail",
        JournalEntryLineDetail: { PostingType: "Debit", AccountRef: { value: "475" } },
      },
      {
        Amount: 39.7,
        Description: "Restore US Foods payment 30602 to 81.25",
        DetailType: "JournalEntryLineDetail",
        JournalEntryLineDetail: {
          PostingType: "Credit",
          AccountRef: { value: "434" },
          Entity: { Type: "Vendor", EntityRef: { value: "614" } },
        },
      },
    ],
  });
  const vendor = await queryQuickBooks("SELECT Balance FROM Vendor WHERE Id = '614'");
  console.log(JSON.stringify({
    journalId: created?.JournalEntry?.Id ?? null,
    vendorBalance: vendor.data?.QueryResponse?.Vendor?.[0]?.Balance ?? null,
  }, null, 2));
} catch (error) {
  console.log(fault(error));
}
await pool.end();
