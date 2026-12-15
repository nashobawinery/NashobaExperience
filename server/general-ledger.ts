import fs from "fs";
import * as XLSX from "xlsx";
import { salesBucket } from "./financial-statements";

export const DEFAULT_GENERAL_LEDGER = "D:\\Restaurant 365\\General Ledger compeat 2014 to 2018.xlsx";

const MIX_ORDER = ["Wine", "Spirits", "Brewery", "Orchard", "Restaurant", "Retail", "Tasting", "Other"];

export type LedgerKind = "income" | "cogs" | "labor" | "expense" | "statistical" | "balance";
export type LedgerLine = { name: string; amount: number | null; kind: "section" | "line" | "total" | "net" };
export type LedgerMonth = { month: number; sales: number | null; net: number | null };
export type LedgerYear = {
  year: number;
  partial: boolean;
  end: string;
  sales: number;
  costOfSales: number;
  grossProfit: number;
  labor: number;
  depreciation: number;
  net: number;
  mix: { name: string; amount: number }[];
  lines: LedgerLine[];
  months: LedgerMonth[];
};
export type LedgerBooks = {
  start: string;
  end: string;
  years: LedgerYear[];
};

type Activity = { debit: number; credit: number };
type Account = {
  code: string;
  name: string;
  kind: LedgerKind;
  years: Map<number, { total: Activity; months: Map<number, Activity> }>;
};

let cache: { file: string; books: LedgerBooks } | null = null;

function roundMoney(value: number) {
  return Math.round(value * 100) / 100;
}

function signed(kind: LedgerKind, activity: Activity) {
  return roundMoney(kind === "income" ? activity.credit - activity.debit : activity.debit - activity.credit);
}

export function excelSerialDate(serial: number) {
  if (!Number.isFinite(serial)) return null;
  const utc = new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * 86400000);
  const day = utc.toISOString().slice(0, 10);
  const year = Number(day.slice(0, 4));
  if (year < 1990 || year > 2100) return null;
  return day;
}

export function ledgerKind(code: string, name: string): LedgerKind {
  const number = Number(code.split("-")[0]);
  if (!Number.isFinite(number)) return "balance";
  if (number >= 90000) return "statistical";
  if (number < 30000) return "balance";
  if (number < 40000) return "income";
  if (/wage|payroll|fica|tax burden|workman|unemployment|indirect labor|group insurance/i.test(name)) return "labor";
  if (number < 42000) return "cogs";
  return "expense";
}

function add(activity: Activity, debit: number, credit: number) {
  activity.debit = roundMoney(activity.debit + debit);
  activity.credit = roundMoney(activity.credit + credit);
}

function amountOf(value: unknown) {
  const number = typeof value === "number" ? value : Number(String(value ?? "").replace(/,/g, ""));
  return Number.isFinite(number) ? number : 0;
}

export function buildLedgerBooks(rows: unknown[][]): LedgerBooks {
  const accounts = new Map<string, Account>();
  let current: Account | null = null;
  let start = "";
  let end = "";
  for (const row of rows) {
    const code = String(row?.[0] ?? "").trim();
    if (/^\d{4,6}-\d{2}$/.test(code) && /beginning balance/i.test(String(row?.[6] ?? ""))) {
      current = accounts.get(code) || {
        code,
        name: String(row?.[1] ?? "").replace(/\s+/g, " ").trim(),
        kind: ledgerKind(code, String(row?.[1] ?? "")),
        years: new Map(),
      };
      accounts.set(code, current);
      continue;
    }
    if (!current || typeof row?.[0] !== "number") continue;
    const day = excelSerialDate(row[0]);
    if (!day) continue;
    if (!start || day < start) start = day;
    if (!end || day > end) end = day;
    const year = Number(day.slice(0, 4));
    const month = Number(day.slice(5, 7));
    const yearActivity = current.years.get(year) || { total: { debit: 0, credit: 0 }, months: new Map() };
    const monthActivity = yearActivity.months.get(month) || { debit: 0, credit: 0 };
    const debit = amountOf(row?.[5]);
    const credit = amountOf(row?.[6]);
    add(yearActivity.total, debit, credit);
    add(monthActivity, debit, credit);
    yearActivity.months.set(month, monthActivity);
    current.years.set(year, yearActivity);
  }

  const years = [...new Set([...accounts.values()].flatMap((account) => [...account.years.keys()]))].sort((a, b) => a - b);
  return {
    start,
    end,
    years: years.map((year) => statementForYear(year, accounts, end)),
  };
}

function statementForYear(year: number, accounts: Map<string, Account>, ledgerEnd: string): LedgerYear {
  const end = ledgerEnd.startsWith(String(year)) ? ledgerEnd : `${year}-12-31`;
  const partial = end.slice(5) !== "12-31";
  const lastMonth = partial ? Number(end.slice(5, 7)) : 12;
  const groups: Record<"income" | "cogs" | "labor" | "expense", { code: string; name: string; amount: number }[]> = {
    income: [],
    cogs: [],
    labor: [],
    expense: [],
  };
  const mix = new Map<string, number>();
  const monthTotals = new Map<number, { sales: number; net: number }>();
  let depreciation = 0;
  for (const account of accounts.values()) {
    const activity = account.years.get(year);
    if (!activity || account.kind === "balance" || account.kind === "statistical") continue;
    const amount = signed(account.kind, activity.total);
    if (Math.abs(amount) >= 0.005) groups[account.kind].push({ code: account.code, name: account.name, amount });
    if (account.kind === "income") mix.set(salesBucket(account.name), roundMoney((mix.get(salesBucket(account.name)) || 0) + amount));
    if (account.kind === "expense" && /depreciat|amortiz|section 179/i.test(account.name)) depreciation = roundMoney(depreciation + amount);
    for (const [month, monthActivity] of activity.months) {
      const current = monthTotals.get(month) || { sales: 0, net: 0 };
      const monthAmount = signed(account.kind, monthActivity);
      if (account.kind === "income") current.sales = roundMoney(current.sales + monthAmount);
      current.net = roundMoney(current.net + (account.kind === "income" ? monthAmount : -monthAmount));
      monthTotals.set(month, current);
    }
  }
  const sales = roundMoney(groups.income.reduce((sum, line) => sum + line.amount, 0));
  const costOfSales = roundMoney(groups.cogs.reduce((sum, line) => sum + line.amount, 0));
  const labor = roundMoney(groups.labor.reduce((sum, line) => sum + line.amount, 0));
  const expenses = roundMoney(groups.expense.reduce((sum, line) => sum + line.amount, 0));
  const net = roundMoney(sales - costOfSales - labor - expenses);
  const lines: LedgerLine[] = [];
  const sections: [keyof typeof groups, string, number][] = [
    ["income", "Sales", sales],
    ["cogs", "Cost of sales", costOfSales],
    ["labor", "Labor", labor],
    ["expense", "Expenses", expenses],
  ];
  for (const [key, label, total] of sections) {
    const items = groups[key].sort((a, b) => a.code.localeCompare(b.code));
    if (!items.length) continue;
    lines.push({ name: label, amount: null, kind: "section" });
    for (const item of items) lines.push({ name: `${item.code} ${item.name}`, amount: item.amount, kind: "line" });
    lines.push({ name: `Total ${label.toLowerCase()}`, amount: total, kind: "total" });
  }
  lines.push({ name: "Net profit", amount: net, kind: "net" });
  return {
    year,
    partial,
    end,
    sales,
    costOfSales,
    grossProfit: roundMoney(sales - costOfSales),
    labor,
    depreciation,
    net,
    mix: MIX_ORDER.map((name) => ({ name, amount: roundMoney(mix.get(name) || 0) })).filter((item) => Math.abs(item.amount) >= 0.005),
    lines,
    months: Array.from({ length: 12 }, (_, index) => {
      const month = index + 1;
      if (month > lastMonth) return { month, sales: null, net: null };
      const total = monthTotals.get(month);
      return { month, sales: total?.sales ?? 0, net: total?.net ?? 0 };
    }),
  };
}

function spreadsheet() {
  const library = XLSX.readFile ? XLSX : (XLSX as { default?: typeof XLSX }).default;
  if (!library?.readFile || !library.utils) throw new Error("The spreadsheet reader is not available.");
  return library;
}

function readWorkbook(file: string) {
  return spreadsheet().readFile(file);
}

export function loadGeneralLedger(file = process.env.GENERAL_LEDGER_PATH || DEFAULT_GENERAL_LEDGER) {
  if (cache?.file === file) return cache.books;
  if (!fs.existsSync(file)) throw new Error(`The Compeat general ledger was not found at ${file}`);
  const workbook = readWorkbook(file);
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  const rows = spreadsheet().utils.sheet_to_json(sheet, { header: 1, raw: true, defval: null }) as unknown[][];
  const books = buildLedgerBooks(rows);
  cache = { file, books };
  return books;
}
