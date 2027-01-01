import "dotenv/config";
import { Pool } from "@neondatabase/serverless";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const tasks = await pool.query(`
  SELECT task_name, status::text, actual_cost, confirmation_number,
         length(description) AS description_chars,
         description ILIKE '%Forwarded email:%' AS has_email,
         description ILIKE '%ASCAP LICENSING GLS%' AS has_ascap,
         description ILIKE '%account 2691588%' OR description ILIKE '%Account Number # 2691588%' OR confirmation_number = '2691588' AS has_bmi
  FROM compliance_tasks
  WHERE task_name IN ('2027 ASCAP music license', '2027 BMI music license')
`);
const ticket = await pool.query(`
  SELECT status, closed_by_name FROM support_requests WHERE id = 'b4aa01e8-7463-48af-866b-c3964fc0b358'
`);
console.log(JSON.stringify({ tasks: tasks.rows, ticket: ticket.rows[0] }, null, 2));
await pool.end();
