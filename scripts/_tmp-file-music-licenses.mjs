import "dotenv/config";
import { randomUUID } from "crypto";
import { Pool } from "@neondatabase/serverless";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const ticketId = "b4aa01e8-7463-48af-866b-c3964fc0b358";

const messages = await pool.query(
  `SELECT content, created_at FROM support_messages WHERE request_id = $1 ORDER BY created_at`,
  [ticketId],
);
if (messages.rows.length < 2) throw new Error("Expected both forwarded license emails on the support ticket");

const bmiEmail = String(messages.rows[0].content || "").trim();
const ascapEmail = String(messages.rows[1].content || "").trim();
if (!/BMI is processing a recurring charge of \$520\.00/i.test(bmiEmail)) throw new Error("BMI email text was not found");
if (!/ASCAP LICENSING GLS/i.test(ascapEmail) || !/\$817\.00/.test(ascapEmail)) throw new Error("ASCAP email text was not found");

const existing = await pool.query(
  `SELECT id, task_name FROM compliance_tasks
   WHERE is_active = true
     AND (task_name ILIKE '%ASCAP%2027%' OR task_name ILIKE '%BMI%2027%' OR task_name ILIKE '2027 ASCAP%' OR task_name ILIKE '2027 BMI%')`,
);
if (existing.rows.length) {
  console.log(JSON.stringify({ alreadyFiled: existing.rows }, null, 2));
  await pool.end();
  process.exit(0);
}

const tasks = [
  {
    id: randomUUID(),
    taskName: "2027 ASCAP music license",
    regulatoryBody: "ASCAP",
    amount: "817.00",
    confirmation: "ASCAP LICENSING GLS",
    recurrence: "annual",
    description: [
      "Proof that the 2027 ASCAP music license for Nashoba Valley Winery was paid.",
      "Richard Pelletier forwarded the payment notice to support on January 1, 2027.",
      "The forwarded email is an American Express large-purchase alert for ASCAP LICENSING GLS, $817.00, dated Friday, January 1, 2027.",
      `Support ticket: ${ticketId}`,
      "",
      "Forwarded email:",
      ascapEmail,
    ].join("\n"),
    notes: "Filed from the January 1, 2027 support email. American Express alert shows ASCAP LICENSING GLS charged $817.00 on January 1, 2027.",
  },
  {
    id: randomUUID(),
    taskName: "2027 BMI music license",
    regulatoryBody: "BMI",
    amount: "520.00",
    confirmation: "2691588",
    recurrence: "monthly",
    description: [
      "Proof that the BMI music license for Nashoba Valley Winery was paid for 2027.",
      "Richard Pelletier forwarded the payment notice to support on January 1, 2027.",
      "The forwarded email is BMI's auto-payment notice for account 2691588: a recurring charge of $520.00 for Nashoba Valley Winery.",
      `Support ticket: ${ticketId}`,
      "",
      "Forwarded email:",
      bmiEmail,
    ].join("\n"),
    notes: "Filed from the January 1, 2027 support email. BMI account 2691588 auto-payment notice for a $520.00 recurring charge.",
  },
];

for (const task of tasks) {
  await pool.query(
    `INSERT INTO compliance_tasks (
       id, task_name, description, category, subcategory, jurisdiction, regulatory_body,
       recurrence, due_date, reminder_days, assigned_to_name, assigned_to_email,
       status, priority, estimated_cost, actual_cost, completed_at, completion_notes,
       confirmation_number, tags, is_active
     ) VALUES (
       $1, $2, $3, 'licensing', 'Music License', 'United States', $4,
       $5, '2027-01-01', '{60,30,14,7}', 'Richard Pelletier', 'email@nashobawinery.com',
       'completed', 'medium', $6, $6, NOW(), $7,
       $8, $9::text[], true
     )`,
    [
      task.id,
      task.taskName,
      task.description,
      task.regulatoryBody,
      task.recurrence,
      task.amount,
      task.notes,
      task.confirmation,
      `{${task.regulatoryBody.toLowerCase()},music-license,2027}`,
    ],
  );
  await pool.query(
    `INSERT INTO compliance_task_history (task_id, changed_by_name, action, new_value)
     VALUES ($1, 'Richard Pelletier', 'created', $2),
            ($1, 'Richard Pelletier', 'completed', $3)`,
    [task.id, task.taskName, task.notes],
  );
}

await pool.query(
  `INSERT INTO support_messages (request_id, sender_type, sender_name, content, is_internal)
   VALUES ($1, 'agent', 'Nashoba Experience', $2, true)`,
  [
    ticketId,
    "Filed the ASCAP and BMI 2027 license payment emails under Compliance, Licensing: 2027 ASCAP music license and 2027 BMI music license.",
  ],
);
await pool.query(
  `UPDATE support_requests
   SET status = 'closed', closed_at = NOW(), closed_by_name = 'Nashoba Experience', updated_at = NOW()
   WHERE id = $1`,
  [ticketId],
);

const saved = await pool.query(
  `SELECT id, task_name, category::text, subcategory, regulatory_body, status::text, actual_cost, confirmation_number, completed_at
   FROM compliance_tasks
   WHERE id = ANY($1::varchar[])
   ORDER BY task_name`,
  [tasks.map((task) => task.id)],
);
console.log(JSON.stringify({ filed: saved.rows, ticketClosed: ticketId }, null, 2));
await pool.end();
