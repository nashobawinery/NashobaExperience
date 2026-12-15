import sgMail from "@sendgrid/mail";
import { sql } from "drizzle-orm";
import { db } from "./db";
import { attentionText, type NoticeLine } from "./accounting-notice-text";

const TO = "email@nashobawinery.com";
let tableReady = false;

async function ensureNoticeTable() {
  if (tableReady) return;
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS accounting_attention_notices (
      notice_key varchar PRIMARY KEY,
      subject text NOT NULL,
      created_at timestamp NOT NULL DEFAULT now()
    )
  `);
  tableReady = true;
}

async function forget(keys: string[]) {
  for (const key of keys) {
    await db.execute(sql`DELETE FROM accounting_attention_notices WHERE notice_key = ${key}`);
  }
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[char] || char));
}

export async function sendStatementResult(input: {
  analysisId: string;
  to: string[];
  vendorName: string;
  inBalance: boolean;
  statementDate: string | null;
  statementBalance: number | null;
  qbBalance: number | null;
  recommendations: { title: string; detail: string }[];
}) {
  const recipients = [...new Set(input.to.map((email) => email.trim().toLowerCase()).filter(Boolean))];
  if (!recipients.length || !input.analysisId) return { sent: false };
  const key = `statement-result:${input.analysisId}`.slice(0, 500);
  const subject = `Statement received: ${input.vendorName} is ${input.inBalance ? "in balance" : "out of balance"}`;
  const money = (value: number | null) => value == null ? "not read" : value.toLocaleString("en-US", { style: "currency", currency: "USD" });
  const dated = input.statementDate ? ` dated ${input.statementDate}` : "";
  const lines = [
    `A statement was received from ${input.vendorName}${dated}.`,
    `Statement balance: ${money(input.statementBalance)}. QuickBooks balance: ${money(input.qbBalance)}.`,
    input.inBalance
      ? "The statement is in balance with QuickBooks."
      : "The statement is out of balance with QuickBooks.",
    ...input.recommendations.map((item) => `${item.title}. ${item.detail}`),
  ];
  try {
    await ensureNoticeTable();
    const inserted = await db.execute(sql`
      INSERT INTO accounting_attention_notices (notice_key, subject)
      VALUES (${key}, ${subject})
      ON CONFLICT (notice_key) DO NOTHING
      RETURNING notice_key
    `);
    if (!inserted.rows[0]) return { sent: false };
    const apiKey = process.env.SENDGRID_API_KEY;
    if (!apiKey) {
      await forget([key]);
      console.error("[Accounting] Email is not configured, so the statement notice was not sent.");
      return { sent: false };
    }
    const text = ["Nashoba Experience", "", ...lines, "", "Open Statements in Accounting: https://nashobawinery.org/accounting"].join("\n");
    const html = `<div style="font-family:sans-serif;color:#111;max-width:640px;">${lines.map((line) => `<p>${escapeHtml(line)}</p>`).join("")}<p>Open <a href="https://nashobawinery.org/accounting">Statements in Accounting</a>.</p></div>`;
    try {
      sgMail.setApiKey(apiKey);
      await sgMail.send({
        to: recipients,
        from: { email: process.env.SENDGRID_FROM_EMAIL || TO, name: "Nashoba Experience" },
        subject,
        text,
        html,
      });
      console.log(`[Accounting] Statement notice sent to ${recipients.length} recipient(s): ${subject}`);
      return { sent: true };
    } catch (error) {
      await forget([key]);
      console.error("[Accounting] The statement notice was not sent:", error instanceof Error ? error.message : "send failed");
      return { sent: false };
    }
  } catch (error) {
    console.error("[Accounting] The statement notice could not be recorded:", error instanceof Error ? error.message : "notice failed");
    return { sent: false };
  }
}

export async function sendAccountingAttention(subject: string, intro: string, items: NoticeLine[]) {
  const unique = new Map<string, string>();
  for (const item of items) {
    const key = item.key.trim().slice(0, 500);
    const line = item.line.trim();
    if (key && line) unique.set(key, line);
  }
  if (!unique.size) return { sent: false, count: 0 };
  try {
    await ensureNoticeTable();
    const fresh: string[] = [];
    const lines: string[] = [];
    for (const [key, line] of unique) {
      const inserted = await db.execute(sql`
        INSERT INTO accounting_attention_notices (notice_key, subject)
        VALUES (${key}, ${subject})
        ON CONFLICT (notice_key) DO NOTHING
        RETURNING notice_key
      `);
      if (inserted.rows[0]) {
        fresh.push(key);
        lines.push(line);
      }
    }
    if (!lines.length) return { sent: false, count: 0 };
    const apiKey = process.env.SENDGRID_API_KEY;
    if (!apiKey) {
      await forget(fresh);
      console.error("[Accounting] Email is not configured, so the notice was not sent.");
      return { sent: false, count: 0 };
    }
    const text = attentionText(intro, lines);
    const html = `<div style="font-family:sans-serif;color:#111;max-width:640px;"><p>${intro.replace(/[&<>]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[char] || char))}</p><ul>${lines.map((line) => `<li>${line.replace(/[&<>]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[char] || char))}</li>`).join("")}</ul><p>Log in at <a href="https://nashobawinery.org/accounting">Accounting</a> and look into this.</p></div>`;
    try {
      sgMail.setApiKey(apiKey);
      await sgMail.send({
        to: TO,
        from: { email: process.env.SENDGRID_FROM_EMAIL || TO, name: "Nashoba Experience" },
        subject,
        text,
        html,
      });
      console.log(`[Accounting] Emailed ${TO} about ${lines.length} item(s): ${subject}`);
      return { sent: true, count: lines.length };
    } catch (error) {
      await forget(fresh);
      console.error("[Accounting] The notice email was not sent:", error instanceof Error ? error.message : "send failed");
      return { sent: false, count: 0 };
    }
  } catch (error) {
    console.error("[Accounting] The notice could not be recorded:", error instanceof Error ? error.message : "notice failed");
    return { sent: false, count: 0 };
  }
}
