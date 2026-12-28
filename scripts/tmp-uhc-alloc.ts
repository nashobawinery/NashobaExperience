import { queryQuickBooks } from "../server/quickbooks-routes";
import { pool } from "../server/db";

function rows(result: { data?: { QueryResponse?: Record<string, unknown> } }, key: string) {
  const value = result.data?.QueryResponse?.[key];
  return Array.isArray(value) ? value : [];
}

const journals = rows(await queryQuickBooks("SELECT * FROM JournalEntry WHERE TxnDate >= '2021-01-01' MAXRESULTS 200"), "JournalEntry") as {
  Id?: string;
  TxnDate?: string;
  DocNumber?: string;
  PrivateNote?: string;
  Line?: { Amount?: number; Description?: string; JournalEntryLineDetail?: { PostingType?: string; AccountRef?: { name?: string }; Entity?: { EntityRef?: { name?: string; value?: string } } } }[];
}[];
const hits = journals.flatMap((journal) => (journal.Line || []).flatMap((line) => {
  const entity = line.JournalEntryLineDetail?.Entity?.EntityRef;
  if (entity?.value !== "128" && entity?.name !== "The Gables of Fitchburg") return [];
  return [{ id: journal.Id, date: journal.TxnDate, doc: journal.DocNumber, note: journal.PrivateNote, amount: line.Amount, posting: line.JournalEntryLineDetail?.PostingType, account: line.JournalEntryLineDetail?.AccountRef?.name, description: line.Description }];
}));
console.log(JSON.stringify(hits, null, 2));
await pool.end();
