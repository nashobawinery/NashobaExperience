import { randomUUID } from "crypto";
import { Router } from "express";
import multer from "multer";
import * as XLSX from "xlsx";
import { sql } from "drizzle-orm";
import { db } from "./db";
import { queryQuickBooks } from "./quickbooks-routes";
import { requirePlatformRole } from "./platformAuth";
import { sendAccountingAttention } from "./accounting-notice";

type AmazonItem = { orderId: string; orderDate: string; title: string; amount: number; transactionId?: string };
type CardLine = { txnDate: string; description: string; memo: string; amount: number };
type AccountChoice = { id: string; full: string };

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024 } });

function money(value: number) {
  return Math.round(value * 100) / 100;
}

function isoDate(value: string) {
  const text = value.trim();
  const iso = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) return `${iso[1]}-${iso[2].padStart(2, "0")}-${iso[3].padStart(2, "0")}`;
  const us = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (!us) return "";
  const year = us[3].length === 2 ? `20${us[3]}` : us[3];
  return `${year}-${us[1].padStart(2, "0")}-${us[2].padStart(2, "0")}`;
}

function numberOf(value: string) {
  const text = value.replace(/[$,]/g, "").trim();
  if (!text) return 0;
  const wrapped = /^\(.*\)$/.test(text);
  const amount = Number(text.replace(/[()]/g, ""));
  if (!Number.isFinite(amount)) return 0;
  return wrapped ? -Math.abs(amount) : amount;
}

function rowsFromUpload(buffer: Buffer) {
  const workbook = XLSX.read(buffer, { type: "buffer", raw: false });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  const grid = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: "" }) as unknown[][];
  return grid.map((row) => (Array.isArray(row) ? row.map((cell) => String(cell ?? "").trim()) : []));
}

function headerIndex(headers: string[], tests: RegExp[]) {
  return headers.findIndex((header) => tests.some((test) => test.test(header)));
}

function productPattern(title: string) {
  return title.toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim().split(" ").filter((word) => word.length > 2).slice(0, 6).join(" ");
}

function learnScore(pattern: string, text: string) {
  if (!pattern || !text) return 0;
  if (text.includes(pattern) || pattern.includes(text)) return pattern.split(" ").length + 2;
  const words = pattern.split(" ").filter((word) => word.length > 3);
  const hits = words.filter((word) => text.includes(word)).length;
  return words.length && hits === words.length ? hits : 0;
}

function amazonKey(item: { orderId: string; title: string; amount: number }) {
  return `${item.orderId}|${item.title.toLowerCase()}|${money(item.amount).toFixed(2)}`;
}

function cardKey(line: { txnDate: string; description: string; amount: number }) {
  return `${line.txnDate}|${line.description.toLowerCase()}|${money(line.amount).toFixed(2)}`;
}

function closedMonth(today = new Date()) {
  const year = today.getMonth() === 0 ? today.getFullYear() - 1 : today.getFullYear();
  const month = today.getMonth() === 0 ? 12 : today.getMonth();
  return `${year}-${String(month).padStart(2, "0")}`;
}

function monthLabel(month: string) {
  const [year, number] = month.split("-");
  return new Date(Number(year), Number(number) - 1, 1).toLocaleString("en-US", { month: "long", year: "numeric" });
}

export function parseAmazonExport(buffer: Buffer) {
  const grid = rowsFromUpload(buffer);
  const headerAt = grid.findIndex((row) => {
    const joined = row.join(" ").toLowerCase();
    return joined.includes("date") && (joined.includes("title") || joined.includes("product") || joined.includes("item"));
  });
  if (headerAt < 0) throw new Error("The Amazon file needs a date and a product title.");
  const headers = grid[headerAt].map((header) => header.toLowerCase());
  const dateAt = headerIndex(headers, [/order date/, /^date$/]);
  const orderAt = headerIndex(headers, [/order id/, /order number/]);
  const titleAt = headerIndex(headers, [/^title$/, /product/, /item name/, /^item$/]);
  const amountAt = headerIndex(headers, [/item net total/, /item total/, /amount/, /total/]);
  const transactionAt = headerIndex(headers, [/transaction id/, /payment reference/]);
  if (dateAt < 0 || titleAt < 0 || amountAt < 0) throw new Error("The Amazon file needs the order date, the product, and the amount.");
  const items: AmazonItem[] = [];
  for (const row of grid.slice(headerAt + 1)) {
    const orderDate = isoDate(row[dateAt] || "");
    const title = (row[titleAt] || "").slice(0, 240);
    const amount = money(Math.abs(numberOf(row[amountAt] || "")));
    if (!orderDate || !title || !amount) continue;
    items.push({
      orderId: (row[orderAt] || `${orderDate}-${title}`).slice(0, 80),
      orderDate,
      title,
      amount,
      transactionId: (row[transactionAt] || "").slice(0, 80),
    });
  }
  if (!items.length) throw new Error("No Amazon items were found in that file.");
  return items;
}

export function parseCardExport(buffer: Buffer) {
  const grid = rowsFromUpload(buffer);
  const headerAt = grid.findIndex((row) => {
    const joined = row.join(" ").toLowerCase();
    return joined.includes("date") && (joined.includes("description") || joined.includes("debit") || joined.includes("amount"));
  });
  if (headerAt < 0) throw new Error("The file needs a header row with a date and an amount.");
  const headers = grid[headerAt].map((header) => header.toLowerCase());
  const dateAt = headerIndex(headers, [/^date$/, /trans.*date/, /posted/, /txn date/]);
  const descAt = headerIndex(headers, [/description/, /payee/, /name/, /merchant/]);
  const memoAt = headerIndex(headers, [/^memo$/, /note/, /reference/, /detail/]);
  const debitAt = headerIndex(headers, [/amount debit/, /^debit$/]);
  const creditAt = headerIndex(headers, [/amount credit/, /^credit$/]);
  const amountAt = headerIndex(headers, [/^amount$/, /^amt$/]);
  if (dateAt < 0 || (amountAt < 0 && debitAt < 0 && creditAt < 0)) throw new Error("The file needs a date and an amount, or debit and credit columns.");
  const lines: CardLine[] = [];
  for (const row of grid.slice(headerAt + 1)) {
    const txnDate = isoDate(row[dateAt] || "");
    if (!txnDate) continue;
    let amount = 0;
    if (debitAt >= 0 || creditAt >= 0) {
      const debit = numberOf(row[debitAt] || "");
      const credit = numberOf(row[creditAt] || "");
      amount = debit < 0 || credit < 0 ? money(credit + debit) : money(credit - debit);
    } else {
      amount = money(numberOf(row[amountAt] || ""));
    }
    if (!amount) continue;
    lines.push({
      txnDate,
      description: (row[descAt] || "").slice(0, 240),
      memo: (row[memoAt] || "").slice(0, 400),
      amount,
    });
  }
  if (!lines.length) throw new Error("No transactions were found in that file.");
  const positive = lines.filter((line) => line.amount > 0).length;
  if (amountAt >= 0 && debitAt < 0 && positive > lines.length / 2) {
    for (const line of lines) line.amount = money(-line.amount);
  }
  return lines;
}

async function ensureCardTables() {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS accounting_amazon_items (
      id varchar PRIMARY KEY,
      order_id varchar NOT NULL,
      order_date varchar NOT NULL,
      title varchar NOT NULL,
      amount numeric NOT NULL
    )
  `);
  await db.execute(sql`ALTER TABLE accounting_amazon_items ADD COLUMN IF NOT EXISTS source varchar NOT NULL DEFAULT 'upload'`);
  await db.execute(sql`ALTER TABLE accounting_amazon_items ADD COLUMN IF NOT EXISTS transaction_id varchar NOT NULL DEFAULT ''`);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS accounting_card_lines (
      id varchar PRIMARY KEY,
      txn_date varchar NOT NULL,
      description varchar NOT NULL,
      memo varchar NOT NULL DEFAULT '',
      amount numeric NOT NULL,
      month varchar NOT NULL,
      source varchar NOT NULL DEFAULT 'upload',
      created_at timestamp DEFAULT now()
    )
  `);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS accounting_classify_rules (
      id varchar PRIMARY KEY,
      pattern varchar NOT NULL,
      kind varchar NOT NULL,
      account_id varchar NOT NULL,
      account_name varchar NOT NULL,
      uses integer NOT NULL DEFAULT 1,
      updated_at timestamp DEFAULT now(),
      UNIQUE (kind, pattern)
    )
  `);
}

async function insertAmazon(values: ReturnType<typeof sql>[]) {
  for (let index = 0; index < values.length; index += 40) {
    const batch = sql.join(values.slice(index, index + 40), sql`, `);
    await db.execute(sql`INSERT INTO accounting_amazon_items (id, order_id, order_date, title, amount, source, transaction_id) VALUES ${batch}`);
  }
}

export async function addMissingAmazonItems(items: AmazonItem[], source = "upload") {
  await ensureCardTables();
  const existing = await db.execute(sql`SELECT order_id, title, amount::float AS amount FROM accounting_amazon_items`);
  const counts = new Map<string, number>();
  for (const row of existing.rows as { order_id: string; title: string; amount: number }[]) {
    const key = amazonKey({ orderId: row.order_id, title: row.title, amount: Number(row.amount) });
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const grouped = new Map<string, AmazonItem[]>();
  for (const item of items) {
    const key = amazonKey(item);
    const list = grouped.get(key) || [];
    list.push(item);
    grouped.set(key, list);
  }
  const fresh: AmazonItem[] = [];
  for (const [key, list] of Array.from(grouped.entries())) {
    fresh.push(...list.slice(counts.get(key) || 0));
  }
  if (fresh.length) {
    const values = fresh.map((item) => sql`(${randomUUID()}, ${item.orderId}, ${item.orderDate}, ${item.title}, ${item.amount}, ${source}, ${item.transactionId || ""})`);
    await insertAmazon(values);
  }
  const count = await db.execute(sql`SELECT COUNT(*)::int AS items, COUNT(DISTINCT order_id)::int AS orders FROM accounting_amazon_items`);
  return { added: fresh.length, skipped: items.length - fresh.length, ...(count.rows[0] as { items: number; orders: number }) };
}

async function addMissingCardLines(lines: CardLine[]) {
  await ensureCardTables();
  const existing = await db.execute(sql`SELECT txn_date, description, amount::float AS amount FROM accounting_card_lines`);
  const counts = new Map<string, number>();
  for (const row of existing.rows as { txn_date: string; description: string; amount: number }[]) {
    const key = cardKey({ txnDate: row.txn_date, description: row.description, amount: Number(row.amount) });
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const grouped = new Map<string, CardLine[]>();
  for (const line of lines) {
    const key = cardKey(line);
    const list = grouped.get(key) || [];
    list.push(line);
    grouped.set(key, list);
  }
  const fresh: CardLine[] = [];
  for (const [key, list] of Array.from(grouped.entries())) {
    fresh.push(...list.slice(counts.get(key) || 0));
  }
  for (let index = 0; index < fresh.length; index += 40) {
    const values = sql.join(fresh.slice(index, index + 40).map((line) => sql`(${randomUUID()}, ${line.txnDate}, ${line.description}, ${line.memo}, ${line.amount}, ${line.txnDate.slice(0, 7)}, 'upload')`), sql`, `);
    await db.execute(sql`
      INSERT INTO accounting_card_lines (id, txn_date, description, memo, amount, month, source)
      VALUES ${values}
    `);
  }
  const count = await db.execute(sql`SELECT COUNT(*)::int AS lines FROM accounting_card_lines`);
  return { added: fresh.length, skipped: lines.length - fresh.length, lines: Number((count.rows[0] as { lines: number }).lines) };
}

let accountCache: { at: number; rows: AccountChoice[] } | null = null;

async function expenseAccounts() {
  if (accountCache && Date.now() - accountCache.at < 5 * 60 * 1000) return accountCache.rows;
  const rows: { Id?: string; FullyQualifiedName?: string; Name?: string; AccountType?: string; Active?: boolean }[] = [];
  for (let start = 1; start < 5000; start += 1000) {
    const result = await queryQuickBooks(`SELECT * FROM Account WHERE Active IN (true, false) STARTPOSITION ${start} MAXRESULTS 1000`);
    const page = (result.data?.QueryResponse?.Account || []) as typeof rows;
    rows.push(...page);
    if (page.length < 1000) break;
  }
  const mapped = rows
    .filter((account) => account.Active !== false && /Expense|Cost of Goods Sold/i.test(account.AccountType || ""))
    .map((account) => ({ id: account.Id || "", full: account.FullyQualifiedName || account.Name || "" }))
    .filter((account) => account.id && account.full)
    .sort((left, right) => left.full.localeCompare(right.full));
  accountCache = { at: Date.now(), rows: mapped };
  return mapped;
}

async function overview() {
  await ensureCardTables();
  const amazonRows = await db.execute(sql`
    SELECT order_id, order_date, title, amount::float AS amount, source
    FROM accounting_amazon_items
    ORDER BY order_date DESC
  `);
  const items = amazonRows.rows as { order_id: string; order_date: string; title: string; amount: number; source: string }[];
  const rules = await db.execute(sql`SELECT pattern, account_name FROM accounting_classify_rules WHERE kind = 'product'`);
  const productRules = rules.rows as { pattern: string; account_name: string }[];
  const questions = new Map<string, { title: string; count: number; amount: number }>();
  let remembered = 0;
  for (const item of items) {
    const pattern = productPattern(item.title);
    const known = productRules.some((rule) => learnScore(rule.pattern, pattern) > 0);
    if (known) {
      remembered += 1;
      continue;
    }
    const current = questions.get(item.title) || { title: item.title, count: 0, amount: 0 };
    current.count += 1;
    current.amount = money(current.amount + Number(item.amount));
    questions.set(item.title, current);
  }
  const cardRows = await db.execute(sql`
    SELECT txn_date, description, memo, amount::float AS amount, month
    FROM accounting_card_lines
    ORDER BY txn_date DESC
  `);
  const card = cardRows.rows as { txn_date: string; description: string; memo: string; amount: number; month: string }[];
  const months = new Map<string, { month: string; count: number; charges: number; credits: number }>();
  for (const line of card) {
    const current = months.get(line.month) || { month: line.month, count: 0, charges: 0, credits: 0 };
    current.count += 1;
    if (line.amount < 0) current.charges = money(current.charges + Math.abs(line.amount));
    else current.credits = money(current.credits + line.amount);
    months.set(line.month, current);
  }
  const due = closedMonth();
  return {
    amazon: {
      orders: new Set(items.map((item) => item.order_id)).size,
      items: items.length,
      remembered,
      questionCount: questions.size,
      questions: Array.from(questions.values()).sort((left, right) => right.amount - left.amount).slice(0, 30),
    },
    card: {
      lines: card.length,
      months: Array.from(months.values()).sort((left, right) => right.month.localeCompare(left.month)),
      recent: card.slice(0, 25).map((line) => ({
        date: line.txn_date,
        description: line.description,
        memo: line.memo,
        amount: Number(line.amount),
      })),
      closedMonth: due,
      closedMonthLabel: monthLabel(due),
      closedMonthUploaded: months.has(due),
    },
  };
}

export async function remindMissingCardStatement() {
  await ensureCardTables();
  const month = closedMonth();
  const count = await db.execute(sql`SELECT COUNT(*)::int AS lines FROM accounting_card_lines WHERE month = ${month}`);
  if (Number((count.rows[0] as { lines: number }).lines) > 0) return { sent: false };
  const label = monthLabel(month);
  return sendAccountingAttention(
    "Accounting: American Express statement is due",
    `The ${label} American Express statement is closed and has not been uploaded.`,
    [{ key: `amex-statement-${month}`, line: `Upload the ${label} American Express activity under Expenses, Cards.` }],
  );
}

export function initCardStatementReminder() {
  const run = () => remindMissingCardStatement().catch((error) => console.error("[Cards] Statement reminder failed:", error instanceof Error ? error.message : error));
  setTimeout(run, 25_000);
  setInterval(run, 24 * 60 * 60 * 1000);
}

function fault(error: unknown) {
  const err = error as { response?: { data?: { Fault?: { Error?: { Detail?: string; Message?: string }[] } } }; message?: string };
  const item = err.response?.data?.Fault?.Error?.[0];
  return item?.Detail || item?.Message || err.message || "The request failed.";
}

export function registerCardSpendRoutes(router: Router) {
  const isAdmin = requirePlatformRole(["super_admin"]);

  router.get("/card-spend", isAdmin, async (_req, res) => {
    try {
      const status = await overview();
      let accounts: AccountChoice[] = [];
      try {
        accounts = await expenseAccounts();
      } catch (error) {
        console.error("[Cards] Expense accounts were not read:", fault(error));
      }
      res.json({ ...status, accounts });
    } catch (error) {
      res.status(500).json({ message: fault(error) });
    }
  });

  router.post("/card-spend/amazon", isAdmin, upload.single("file"), async (req, res) => {
    try {
      const file = (req as { file?: { buffer: Buffer } }).file;
      if (!file?.buffer) return res.status(400).json({ message: "Upload the Amazon order history." });
      res.json(await addMissingAmazonItems(parseAmazonExport(file.buffer)));
    } catch (error) {
      res.status(400).json({ message: fault(error) });
    }
  });

  router.post("/card-spend/statement", isAdmin, upload.single("file"), async (req, res) => {
    try {
      const file = (req as { file?: { buffer: Buffer } }).file;
      if (!file?.buffer) return res.status(400).json({ message: "Upload the American Express activity." });
      res.json(await addMissingCardLines(parseCardExport(file.buffer)));
    } catch (error) {
      res.status(400).json({ message: fault(error) });
    }
  });

  router.post("/card-spend/remember", isAdmin, async (req, res) => {
    try {
      await ensureCardTables();
      const title = String(req.body?.title || "").trim();
      const accountId = String(req.body?.accountId || "").trim();
      if (title.length < 3) return res.status(400).json({ message: "Choose a product." });
      const accounts = await expenseAccounts();
      const account = accounts.find((item) => item.id === accountId);
      if (!account) return res.status(400).json({ message: "Choose an expense account." });
      const pattern = productPattern(title).slice(0, 160);
      if (pattern.length < 3) return res.status(400).json({ message: "That product name is too short to remember." });
      await db.execute(sql`
        INSERT INTO accounting_classify_rules (id, pattern, kind, account_id, account_name, uses)
        VALUES (${randomUUID()}, ${pattern}, 'product', ${account.id}, ${account.full}, 1)
        ON CONFLICT (kind, pattern) DO UPDATE
        SET account_id = ${account.id}, account_name = ${account.full}, uses = accounting_classify_rules.uses + 1, updated_at = now()
      `);
      res.json({ pattern, accountName: account.full });
    } catch (error) {
      res.status(400).json({ message: fault(error) });
    }
  });
}
