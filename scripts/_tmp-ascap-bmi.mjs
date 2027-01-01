import "dotenv/config";
import { writeFileSync } from "fs";
import { Pool } from "@neondatabase/serverless";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const messages = await pool.query(`
  SELECT id, sender_name, created_at, content, metadata
  FROM support_messages
  WHERE request_id = 'b4aa01e8-7463-48af-866b-c3964fc0b358'
  ORDER BY created_at
`);
const attachments = await pool.query(`
  SELECT id, message_id, file_name, mime_type, file_size
  FROM support_attachments
  WHERE request_id = 'b4aa01e8-7463-48af-866b-c3964fc0b358'
`);
const liquor = await pool.query(`
  SELECT task_name, description, category, subcategory, jurisdiction, regulatory_body,
         recurrence, due_date, reminder_days, status, priority, estimated_cost, actual_cost,
         completion_notes, confirmation_number, tags
  FROM compliance_tasks
  WHERE id = '09d34ac6-6a03-4219-87ac-82e5c3982554'
`);
writeFileSync("scripts/_tmp-ascap-bmi-out.json", JSON.stringify({
  messages: messages.rows,
  attachments: attachments.rows,
  liquor: liquor.rows,
}, null, 2));
console.log(JSON.stringify({
  messageCount: messages.rows.length,
  lengths: messages.rows.map((row) => ({ id: row.id, created_at: row.created_at, chars: String(row.content || "").length, metaKeys: row.metadata ? Object.keys(row.metadata) : [] })),
  attachments: attachments.rows,
  liquor: liquor.rows,
}, null, 2));
await pool.end();
