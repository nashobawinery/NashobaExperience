import { db } from "../server/db.ts";
import { sql } from "drizzle-orm";

const zeros = await db.execute(sql`
  SELECT id, vendor_name, document_kind, invoice_number, bill_date, amount, gl_account,
         qb_bill_id, subject, original_filename, created_at
  FROM accounting_payables
  WHERE document_kind <> 'statement'
    AND (amount IS NULL OR amount::numeric = 0)
  ORDER BY created_at DESC
  LIMIT 40
`);
console.log("zeroOrBlank", JSON.stringify(zeros.rows, null, 2));

const counts = await db.execute(sql`
  SELECT
    COUNT(*) FILTER (WHERE document_kind <> 'statement' AND qb_bill_id IS NULL AND (amount IS NULL OR amount::numeric = 0))::int AS open_zero,
    COUNT(*) FILTER (WHERE document_kind <> 'statement' AND qb_bill_id IS NULL)::int AS open_all,
    COUNT(*) FILTER (WHERE document_kind <> 'statement' AND qb_bill_id IS NOT NULL AND (amount IS NULL OR amount::numeric = 0))::int AS posted_zero
  FROM accounting_payables
`);
console.log("counts", JSON.stringify(counts.rows));
process.exit(0);
