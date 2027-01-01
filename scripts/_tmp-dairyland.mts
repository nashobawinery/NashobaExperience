import { db } from "../server/db.ts";
import { sql } from "drizzle-orm";

const row = await db.execute(sql`
  SELECT id, vendor_name, document_kind, invoice_number, bill_date, due_date, amount,
         gl_account, qb_vendor_id, qb_account_id, qb_bill_id, account_reason,
         original_filename, stored_filename, storage_key, subject, from_email, coding_note, created_at
  FROM accounting_payables
  WHERE invoice_number = '75339742'
     OR vendor_name ILIKE '%Dairyland%'
     OR vendor_name ILIKE '%Sid Wainer%'
     OR subject ILIKE '%Dairyland%'
     OR original_filename ILIKE '%Dairyland%'
  ORDER BY created_at DESC
  LIMIT 25
`);
console.log(JSON.stringify(row.rows, null, 2));

const accts = await db.execute(sql`
  SELECT qb_id, account_number, fully_qualified_name, account_type
  FROM accounting_qb_accounts
  WHERE fully_qualified_name ILIKE '%Food%'
     OR account_number LIKE '406000%'
  ORDER BY fully_qualified_name
`);
console.log("accounts", JSON.stringify(accts.rows, null, 2));
process.exit(0);
