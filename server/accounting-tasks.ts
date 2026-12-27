import { Router } from "express";
import { sql } from "drizzle-orm";
import { db } from "./db";
import { queryQuickBooks } from "./quickbooks-routes";
import { requirePlatformRole } from "./platformAuth";
import { reviewUsFoods } from "./us-foods-sync";
import { scanToastDays } from "./toast-books";
import { sendTaskNotice, sendUsFoodsLoginNotice } from "./accounting-notice";

const isAdmin = requirePlatformRole(["super_admin"]);
let ready = false;

type TaskRow = {
  id: string;
  period_key: string;
  task_key: string;
  title: string;
  cadence: string;
  status: string;
  detail: string | null;
  done_at: string | null;
};

function easternToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
}

function addDays(iso: string, days: number) {
  const date = new Date(`${iso}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function weekStart(today = easternToday()) {
  const date = new Date(`${today}T12:00:00Z`);
  const day = date.getUTCDay();
  const back = day === 0 ? 6 : day - 1;
  date.setUTCDate(date.getUTCDate() - back);
  return date.toISOString().slice(0, 10);
}

function closedMonth(today = easternToday()) {
  const [year, month] = today.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 2, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

function monthLabel(month: string) {
  const [year, number] = month.split("-");
  return new Date(Number(year), Number(number) - 1, 1).toLocaleString("en-US", { month: "long", year: "numeric" });
}

async function ensureTables() {
  if (ready) return;
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS accounting_tasks (
      id varchar PRIMARY KEY,
      period_key varchar NOT NULL,
      task_key varchar NOT NULL,
      title varchar NOT NULL,
      cadence varchar NOT NULL,
      status varchar NOT NULL DEFAULT 'open',
      detail text,
      done_at timestamp,
      UNIQUE (period_key, task_key)
    );
    CREATE TABLE IF NOT EXISTS accounting_task_recipients (
      email varchar PRIMARY KEY
    );
    CREATE TABLE IF NOT EXISTS accounting_reconcile_statements (
      id varchar PRIMARY KEY,
      account_id varchar NOT NULL,
      account_name varchar NOT NULL,
      account_type varchar NOT NULL,
      filename varchar NOT NULL,
      period_start varchar NOT NULL,
      period_end varchar NOT NULL,
      created_at timestamp DEFAULT now()
    );
  `);
  await db.execute(sql`
    INSERT INTO accounting_task_recipients (email)
    VALUES ('email@nashobawinery.com')
    ON CONFLICT (email) DO NOTHING
  `);
  ready = true;
}

async function recipients() {
  await ensureTables();
  const result = await db.execute(sql`SELECT email FROM accounting_task_recipients ORDER BY email`);
  return (result.rows as { email: string }[]).map((row) => row.email);
}

async function bankAndCardAccounts() {
  const rows: { Id: string; FullyQualifiedName?: string; Name?: string; AccountType?: string; Active?: boolean }[] = [];
  for (let start = 1; start <= 2000; start += 500) {
    const page = await queryQuickBooks(`SELECT Id, Name, FullyQualifiedName, AccountType, Active FROM Account WHERE Active = true STARTPOSITION ${start} MAXRESULTS 500`);
    const batch = (page.data?.QueryResponse?.Account ?? []) as typeof rows;
    rows.push(...batch);
    if (batch.length < 500) break;
  }
  return rows
    .filter((account) => account.AccountType === "Bank" || account.AccountType === "Credit Card")
    .map((account) => ({
      id: account.Id,
      name: account.FullyQualifiedName || account.Name || account.Id,
      type: account.AccountType || "",
    }));
}

async function statementCovers(accountId: string, month: string) {
  const start = `${month}-01`;
  const result = await db.execute(sql`
    SELECT id FROM accounting_reconcile_statements
    WHERE account_id = ${accountId}
      AND period_start <= ${start}
      AND period_end >= ${start}
    LIMIT 1
  `);
  return Boolean(result.rows[0]);
}

async function liveDetail(taskKey: string) {
  if (taskKey === "dsr") {
    const through = addDays(easternToday(), -1);
    const days = await scanToastDays(through, 7);
    const open = days.filter((day) => !day.matched);
    if (!open.length) return { balanced: true, detail: `The seven days through ${through} match QuickBooks.` };
    return { balanced: false, detail: `${open.length} day${open.length === 1 ? "" : "s"} through ${through} do not match QuickBooks. ${open[0].note}` };
  }
  if (taskKey === "us-foods") {
    const review = await reviewUsFoods();
    const waiting = review.expenses.filter((expense) => expense.status === "unmatched" || expense.status === "ambiguous");
    if (review.inBalance && waiting.length === 0) return { balanced: true, detail: "The US Foods balance matches the open invoices, and no bank draft is waiting." };
    const draft = waiting[0];
    return {
      balanced: false,
      detail: draft
        ? `${waiting.length} bank draft${waiting.length === 1 ? " is" : "s are"} not applied. ${draft.date}: ${draft.note}`
        : "The US Foods balance does not match the open invoices.",
    };
  }
  if (taskKey === "amex-allocate") {
    const since = addDays(easternToday(), -7);
    const result = await db.execute(sql`SELECT description FROM accounting_card_lines WHERE txn_date >= ${since}`);
    const lines = result.rows as { description: string }[];
    if (!lines.length) return { balanced: false, detail: "No American Express lines from the last 7 days are stored. Upload the activity, then assign each line to an account." };
    const rules = await db.execute(sql`SELECT pattern FROM accounting_classify_rules WHERE kind <> 'product'`);
    const patterns = (rules.rows as { pattern: string }[]).map((rule) => rule.pattern.toLowerCase()).filter(Boolean);
    const open = lines.filter((line) => !patterns.some((pattern) => line.description.toLowerCase().includes(pattern)));
    if (!open.length) return { balanced: true, detail: `${lines.length} American Express line${lines.length === 1 ? "" : "s"} from the last 7 days have an account.` };
    return { balanced: false, detail: `${open.length} of ${lines.length} American Express lines from the last 7 days still need an account.` };
  }
  if (taskKey === "statements") {
    const result = await db.execute(sql`
      SELECT COUNT(*)::int AS open
      FROM accounting_vendor_analyses
      WHERE reviewed_at IS NULL
        AND created_at >= now() - interval '14 days'
    `);
    const open = Number((result.rows[0] as { open: number }).open || 0);
    if (!open) return { balanced: true, detail: "No vendor statement is waiting for review." };
    return { balanced: false, detail: `${open} vendor statement${open === 1 ? "" : "s"} still need review.` };
  }
  if (taskKey === "amex-reconcile" || taskKey.startsWith("bank:")) {
    const month = closedMonth();
    const accountId = taskKey === "amex-reconcile" ? "" : taskKey.slice(5);
    if (taskKey === "amex-reconcile") {
      const accounts = await bankAndCardAccounts();
      const amex = accounts.find((account) => account.type === "Credit Card" && /american exp|amex/i.test(account.name));
      if (!amex) return { balanced: false, detail: `No American Express account was found in QuickBooks for ${monthLabel(month)}.` };
      const covered = await statementCovers(amex.id, month);
      return covered
        ? { balanced: true, detail: `A ${monthLabel(month)} statement is stored for ${amex.name}.` }
        : { balanced: false, detail: `Upload and reconcile the ${monthLabel(month)} statement for ${amex.name}.` };
    }
    const covered = await statementCovers(accountId, month);
    return covered
      ? { balanced: true, detail: `A ${monthLabel(month)} statement is stored for this account.` }
      : { balanced: false, detail: `Upload and reconcile the ${monthLabel(month)} bank statement.` };
  }
  return { balanced: false, detail: "Open this task and finish the reconciliation." };
}

async function ensurePeriodTasks() {
  await ensureTables();
  const week = weekStart();
  const month = closedMonth();
  const weekly = [
    { key: "dsr", title: "Reconcile DSR" },
    { key: "us-foods", title: "Reconcile US Foods" },
    { key: "amex-allocate", title: "Allocate American Express charges" },
    { key: "statements", title: "Review vendor statements" },
  ];
  for (const task of weekly) {
    await db.execute(sql`
      INSERT INTO accounting_tasks (id, period_key, task_key, title, cadence, status)
      VALUES (${`week:${week}:${task.key}`}, ${week}, ${task.key}, ${task.title}, 'weekly', 'open')
      ON CONFLICT (period_key, task_key) DO NOTHING
    `);
  }
  const accounts = await bankAndCardAccounts();
  await db.execute(sql`
    DELETE FROM accounting_tasks
    WHERE cadence = 'monthly'
      AND period_key = ${month}
      AND (title ILIKE '%holding%' OR title ILIKE '%closing%')
  `);
  for (const account of accounts.filter((item) => item.type === "Bank" && !/holding|closing/i.test(item.name))) {
    const key = `bank:${account.id}`;
    await db.execute(sql`
      INSERT INTO accounting_tasks (id, period_key, task_key, title, cadence, status)
      VALUES (${`month:${month}:${key}`}, ${month}, ${key}, ${`Reconcile ${account.name}`}, 'monthly', 'open')
      ON CONFLICT (period_key, task_key) DO NOTHING
    `);
  }
  await db.execute(sql`
    INSERT INTO accounting_tasks (id, period_key, task_key, title, cadence, status)
    VALUES (${`month:${month}:amex-reconcile`}, ${month}, 'amex-reconcile', ${`Reconcile American Express for ${monthLabel(month)}`}, 'monthly', 'open')
    ON CONFLICT (period_key, task_key) DO NOTHING
  `);
}

export async function listAccountingTasks() {
  await ensurePeriodTasks();
  const week = weekStart();
  const month = closedMonth();
  const result = await db.execute(sql`
    SELECT id, period_key, task_key, title, cadence, status, detail, done_at
    FROM accounting_tasks
    WHERE (cadence = 'weekly' AND period_key = ${week})
       OR (cadence = 'monthly' AND period_key = ${month})
    ORDER BY cadence, title
  `);
  const tasks = [];
  for (const row of result.rows as TaskRow[]) {
    let live = { balanced: false, detail: row.detail || "" };
    try {
      live = await liveDetail(row.task_key);
    } catch (error) {
      live = { balanced: false, detail: error instanceof Error ? error.message : "This task could not be checked." };
    }
    const status = row.status === "done" && live.balanced ? "done" : "open";
    if (status === "open" && row.status === "done") {
      await db.execute(sql`UPDATE accounting_tasks SET status = 'open', done_at = NULL WHERE id = ${row.id}`);
    }
    tasks.push({
      id: row.id,
      taskKey: row.task_key,
      title: row.title,
      cadence: row.cadence,
      status,
      balanced: live.balanced,
      detail: live.detail,
      doneAt: status === "done" ? row.done_at : null,
    });
  }
  return {
    weekStart: week,
    month,
    monthLabel: monthLabel(month),
    recipients: await recipients(),
    tasks,
  };
}

export async function sendWeeklyTaskEmail() {
  const board = await listAccountingTasks();
  const open = board.tasks.filter((task) => task.status !== "done");
  if (!open.length) return { sent: false, reason: "Every task is done." };
  return sendTaskNotice({
    weekStart: board.weekStart,
    to: board.recipients,
    lines: open.map((task) => `${task.title}. ${task.detail}`),
  });
}

function nextMondayEightEastern() {
  const today = easternToday();
  const weekday = new Date(`${today}T12:00:00Z`).getUTCDay();
  let daysUntil = (1 - weekday + 7) % 7;
  const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23" }).format(new Date()));
  const minute = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", minute: "numeric" }).format(new Date()));
  if (daysUntil === 0 && hour * 60 + minute >= 8 * 60) daysUntil = 7;
  const target = addDays(today, daysUntil);
  const guess = new Date(`${target}T12:00:00Z`);
  const guessHour = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23" }).format(guess));
  const guessMinute = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", minute: "numeric" }).format(guess));
  return guess.getTime() + ((8 * 60) - (guessHour * 60 + guessMinute)) * 60000;
}

export function scheduleAccountingTasks() {
  const scheduleNext = () => {
    const when = nextMondayEightEastern();
    const waitMs = Math.max(1000, when - Date.now());
    console.log(`[Accounting] Next task email at ${new Date(when).toLocaleString("en-US", { timeZone: "America/New_York" })} Eastern`);
    setTimeout(() => {
      sendWeeklyTaskEmail()
        .catch((error) => console.error("[Accounting] Task email failed:", error instanceof Error ? error.message : error))
        .finally(scheduleNext);
    }, waitMs);
  };
  scheduleNext();
}

export function registerAccountingTaskRoutes(router: Router) {
  router.get("/tasks", isAdmin, async (_req, res) => {
    try {
      res.json(await listAccountingTasks());
    } catch (error) {
      res.status(500).json({ message: error instanceof Error ? error.message : "The tasks could not be read." });
    }
  });

  router.put("/tasks/:id/done", isAdmin, async (req, res) => {
    try {
      await ensureTables();
      const done = Boolean(req.body?.done);
      await db.execute(sql`
        UPDATE accounting_tasks
        SET status = ${done ? "done" : "open"}, done_at = ${done ? new Date().toISOString() : null}
        WHERE id = ${req.params.id}
      `);
      res.json(await listAccountingTasks());
    } catch (error) {
      res.status(500).json({ message: error instanceof Error ? error.message : "The task was not updated." });
    }
  });

  router.put("/task-notice", isAdmin, async (req, res) => {
    try {
      await ensureTables();
      const email = String(req.body?.email || "").trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        res.status(400).json({ message: "Enter the accounting person's email." });
        return;
      }
      await db.execute(sql`DELETE FROM accounting_task_recipients`);
      await db.execute(sql`INSERT INTO accounting_task_recipients (email) VALUES (${email})`);
      res.json({ recipients: await recipients() });
    } catch (error) {
      res.status(500).json({ message: error instanceof Error ? error.message : "The email was not saved." });
    }
  });

  router.post("/tasks/us-foods-login", isAdmin, async (_req, res) => {
    try {
      const to = await recipients();
      res.json(await sendUsFoodsLoginNotice(to));
    } catch (error) {
      res.status(500).json({ message: error instanceof Error ? error.message : "The login email was not sent." });
    }
  });
}
