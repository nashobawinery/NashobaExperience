import "dotenv/config";
import { Pool } from "@neondatabase/serverless";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

const ascapDescription = [
  "Proof that the 2027 ASCAP music license for Nashoba Valley Winery was paid.",
  "Richard Pelletier forwarded the payment notice to support on January 1, 2027.",
  "American Express large-purchase alert: ASCAP LICENSING GLS, $817.00, Friday, January 1, 2027.",
  "The alert notes the amount may not reflect the final posted charge.",
  "Original support ticket: b4aa01e8-7463-48af-866b-c3964fc0b358.",
  "",
  "Forwarded email:",
  "There was a large purchase on your Card.",
  "ASCAP LICENSING GLS",
  "$817.00",
  "Fri, Jan 1, 2027",
].join("\n");

const bmiDescription = [
  "Proof that the BMI music license for Nashoba Valley Winery was paid for 2027.",
  "Richard Pelletier forwarded the payment notice to support on January 1, 2027.",
  "BMI auto-payment notice for account 2691588: recurring charge of $520.00 for Nashoba Valley Winery.",
  "BMI says the monthly payment plan is only available with automatic recurring payments.",
  "Original support ticket: b4aa01e8-7463-48af-866b-c3964fc0b358.",
  "",
  "Forwarded email:",
  "Your Auto Payment Is Scheduled",
  "BMI is processing a recurring charge of $520.00 for Nashoba Valley Winery.",
  "Broadcast Music, LLC, 10 Music Square East, Nashville, TN 37203",
].join("\n");

await pool.query(
  `UPDATE compliance_tasks SET description = $1, due_date = NULL, updated_at = NOW()
   WHERE id = 'd4e680ba-edd6-4256-b833-2ff3a90b33f9'`,
  [ascapDescription],
);
await pool.query(
  `UPDATE compliance_tasks SET description = $1, due_date = NULL, updated_at = NOW()
   WHERE id = '66730310-5129-4dc3-acfa-00fdde1592a9'`,
  [bmiDescription],
);

const saved = await pool.query(`
  SELECT task_name, status::text, due_date, actual_cost, confirmation_number, left(description, 180) AS description
  FROM compliance_tasks
  WHERE id IN ('d4e680ba-edd6-4256-b833-2ff3a90b33f9', '66730310-5129-4dc3-acfa-00fdde1592a9')
  ORDER BY task_name
`);
console.log(JSON.stringify(saved.rows, null, 2));
await pool.end();
