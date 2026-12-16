import { readFileSync } from "fs";
import { join } from "path";
import { pool } from "./db";
import {
  isGoogleAnalyticsPerformanceReport,
  parseGoogleAnalyticsReport,
  type GoogleAnalyticsPage,
  type GoogleAnalyticsReport,
} from "./google-analytics-mail";

export type WebsiteReportRecord = GoogleAnalyticsReport & {
  id: number;
  sourceSubject: string | null;
  createdAt: string;
};

let ready: Promise<void> | null = null;

export function ensureWebsiteReports(): Promise<void> {
  if (!ready) {
    ready = runEnsure().catch((err) => {
      ready = null;
      throw err;
    });
  }
  return ready;
}

async function runEnsure() {
  const file = join(process.cwd(), "server", "migrations", "017_rcc_website_reports.sql");
  const sql = readFileSync(file, "utf8");
  const statements = sql
    .split(/;\s*\n/)
    .map((statement) => statement.replace(/^--.*$/gm, "").trim())
    .filter((statement) => statement.length > 10);
  for (const statement of statements) {
    await pool.query(statement);
  }
}

export async function prepareWebsiteReports(): Promise<number> {
  await ensureWebsiteReports();
  return relocateGoogleAnalyticsInboxTickets();
}

export async function saveWebsiteReport(
  report: GoogleAnalyticsReport,
  meta: { subject?: string | null; messageId?: string | null } = {},
): Promise<void> {
  await ensureWebsiteReports();
  await pool.query(
    `INSERT INTO rcc_website_reports (
       period_start, period_end, active_users, active_users_change, new_users, new_users_change,
       avg_engagement_seconds, avg_engagement_change, event_count, event_count_change,
       pages, source_subject, email_message_id, updated_at
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13, now())
     ON CONFLICT (period_start, period_end) DO UPDATE SET
       active_users = EXCLUDED.active_users,
       active_users_change = EXCLUDED.active_users_change,
       new_users = EXCLUDED.new_users,
       new_users_change = EXCLUDED.new_users_change,
       avg_engagement_seconds = EXCLUDED.avg_engagement_seconds,
       avg_engagement_change = EXCLUDED.avg_engagement_change,
       event_count = EXCLUDED.event_count,
       event_count_change = EXCLUDED.event_count_change,
       pages = EXCLUDED.pages,
       source_subject = EXCLUDED.source_subject,
       email_message_id = COALESCE(EXCLUDED.email_message_id, rcc_website_reports.email_message_id),
       updated_at = now()`,
    [
      report.periodStart,
      report.periodEnd,
      report.activeUsers,
      report.activeUsersChange,
      report.newUsers,
      report.newUsersChange,
      report.avgEngagementSeconds,
      report.avgEngagementChange,
      report.eventCount,
      report.eventCountChange,
      JSON.stringify(report.pages),
      meta.subject || null,
      meta.messageId || null,
    ],
  );
}

export async function listWebsiteReports(limit = 48): Promise<WebsiteReportRecord[]> {
  await ensureWebsiteReports();
  const result = await pool.query(
    `SELECT id,
            period_start::text AS period_start,
            period_end::text AS period_end,
            active_users, active_users_change, new_users, new_users_change,
            avg_engagement_seconds, avg_engagement_change, event_count, event_count_change,
            pages, source_subject, created_at
     FROM rcc_website_reports
     ORDER BY period_end DESC, id DESC
     LIMIT $1`,
    [limit],
  );
  return result.rows.map(mapReport);
}

/** Pull Google Analytics performance mail out of the support inbox and into RCC. */
export async function relocateGoogleAnalyticsInboxTickets(): Promise<number> {
  await ensureWebsiteReports();
  const found = await pool.query(
    `SELECT r.id, r.subject, r.initial_message, r.email_message_id, r.created_at,
            (SELECT m.content FROM support_messages m
             WHERE m.request_id = r.id
             ORDER BY length(m.content) DESC
             LIMIT 1) AS message_body
     FROM support_requests r
     WHERE coalesce(r.subject, '') ILIKE '%google analytics performance report%'
        OR coalesce(r.initial_message, '') ILIKE '%google analytics performance report%'
        OR EXISTS (
          SELECT 1 FROM support_messages m
          WHERE m.request_id = r.id
            AND coalesce(m.content, '') ILIKE '%google analytics performance report%'
        )`,
  );

  let moved = 0;
  for (const row of found.rows) {
    const body = longestText(row.initial_message, row.message_body);
    const receivedAt = row.created_at ? new Date(row.created_at) : new Date();
    if (isGoogleAnalyticsPerformanceReport(row.subject || "", body)) {
      const report = parseGoogleAnalyticsReport(row.subject || "", body, receivedAt);
      if (report) {
        await saveWebsiteReport(report, {
          subject: row.subject,
          messageId: row.email_message_id,
        });
      }
    }
    await pool.query(`DELETE FROM support_requests WHERE id = $1`, [row.id]);
    moved += 1;
  }
  return moved;
}

function longestText(...parts: Array<string | null | undefined>): string {
  return parts
    .filter((part): part is string => Boolean(part))
    .sort((a, b) => b.length - a.length)[0] || "";
}

function mapReport(row: Record<string, unknown>): WebsiteReportRecord {
  const pages = (Array.isArray(row.pages) ? row.pages as GoogleAnalyticsPage[] : []).map((page) => ({
    ...page,
    name: String(page.name || "").replace(/\uFFFD/g, "-").replace(/\s+/g, " ").trim(),
  }));
  return {
    id: Number(row.id),
    periodStart: String(row.period_start),
    periodEnd: String(row.period_end),
    activeUsers: numberOrNull(row.active_users),
    activeUsersChange: numberOrNull(row.active_users_change),
    newUsers: numberOrNull(row.new_users),
    newUsersChange: numberOrNull(row.new_users_change),
    avgEngagementSeconds: numberOrNull(row.avg_engagement_seconds),
    avgEngagementChange: numberOrNull(row.avg_engagement_change),
    eventCount: numberOrNull(row.event_count),
    eventCountChange: numberOrNull(row.event_count_change),
    pages,
    sourceSubject: row.source_subject ? String(row.source_subject) : null,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
  };
}

function numberOrNull(value: unknown): number | null {
  if (value == null || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}
