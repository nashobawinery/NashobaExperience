import fs from "fs";
import path from "path";
import * as XLSX from "xlsx";

export const DEFAULT_HISTORICAL_DIR = "D:\\Restaurant 365 Historical Data\\Financials";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MIX_ORDER = ["Wine", "Spirits", "Brewery", "Orchard", "Restaurant", "Retail", "Tasting", "Other"];

export type LineKind = "section" | "line" | "total" | "net";
export type StatementLine = { name: string; amount: number | null; kind: LineKind };
export type MixSlice = { name: string; amount: number };
export type MonthPoint = { year: number; month: number; sales: number | null; net: number | null; projected: boolean };

export type StatementRollup = {
  sales: number | null;
  costOfSales: number | null;
  discounts: number | null;
  grossProfit: number | null;
  labor: number | null;
  depreciation: number | null;
  section179: number | null;
  net: number | null;
  mix: MixSlice[];
};

export type HistoricalYear = {
  year: number;
  sales: number | null;
  net: number | null;
  projectedMonths: number[];
  statementMonths: number[];
  statement: (StatementRollup & { lines: StatementLine[] }) | null;
};

export type HistoricalBooks = {
  years: HistoricalYear[];
  months: MonthPoint[];
};

type Group = "sales" | "cogs" | "discount" | "labor" | "expense" | "other";
type Side = { year: number; month: number | null; lines: StatementLine[]; rollup: StatementRollup };

let cache: { dir: string; books: HistoricalBooks; months: Map<string, Side> } | null = null;

function roundMoney(value: number) {
  return Math.round(value * 100) / 100;
}

function amountOf(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return roundMoney(value);
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value.replace(/,/g, ""));
    if (Number.isFinite(parsed)) return roundMoney(parsed);
  }
  return null;
}

export function salesBucket(name: string) {
  const text = name.toLowerCase();
  if (/tasting/.test(text)) return "Tasting";
  if (/restaurant|picnic|snack|jaas|food truck|function|admission|food sales/.test(text)) return "Restaurant";
  if (/distill|spirit|liquor/.test(text)) return "Spirits";
  if (/malt|brew|beer/.test(text)) return "Brewery";
  if (/orchard|apple/.test(text)) return "Orchard";
  if (/retail/.test(text)) return "Retail";
  if (/wine/.test(text)) return "Wine";
  return "Other";
}

function groupFor(name: string, current: Group): Group {
  const text = name.toLowerCase();
  if (text === "sales") return "sales";
  if (text.startsWith("cost of sales")) return "cogs";
  if (text.startsWith("discount")) return "discount";
  if (text.startsWith("salary") || text.includes("wages & employee")) return "labor";
  if (text.startsWith("corporate")) return "other";
  if (
    text.startsWith("operating expense")
    || text.startsWith("occupancy")
    || text.startsWith("utilities")
    || text.startsWith("maintenance")
    || text.startsWith("professional")
    || text.startsWith("insurance")
    || text.startsWith("office")
    || text.startsWith("marketing")
    || text.startsWith("financial")
    || text.startsWith("income tax")
    || text.startsWith("depreciation")
    || text.startsWith("rent")
    || text.startsWith("security")
  ) return "expense";
  return current;
}

function lineKind(name: string, amount: number | null): LineKind {
  if (amount == null) return "section";
  if (/^net profit$/i.test(name) || /^net income$/i.test(name)) return "net";
  if (/^total\b/i.test(name)) return "total";
  return "line";
}

export function parsePeriodHeader(line: string) {
  const found = [...line.matchAll(/(\d{2})\/(\d{2})\/(\d{4})\s*-\s*(\d{2})\/(\d{2})\/(\d{4})/g)];
  if (found.length < 2) return null;
  return {
    left: periodOf(found[0]),
    right: periodOf(found[1]),
  };
}

function periodOf(match: RegExpMatchArray) {
  const startMonth = Number(match[1]);
  const startDay = Number(match[2]);
  const startYear = Number(match[3]);
  const endMonth = Number(match[4]);
  const endDay = Number(match[5]);
  const endYear = Number(match[6]);
  const fullYear = startYear === endYear && startMonth === 1 && startDay === 1 && endMonth === 12 && endDay === 31;
  const oneMonth = startYear === endYear && startMonth === endMonth;
  return { year: startYear, month: fullYear ? null : oneMonth ? startMonth : null };
}

function amountColumns(rows: unknown[][]) {
  for (const row of rows.slice(0, 12)) {
    const cells = (row || []).map((cell) => String(cell || "").trim().toLowerCase());
    const left = cells.indexOf("actual");
    const right = cells.indexOf("versus");
    if (left >= 0 && right > left) return { left, right };
  }
  return null;
}

function skipName(name: string) {
  return /^profit & loss/i.test(name) || /^show all/i.test(name) || /^\d{2}\/\d{2}\/\d{4}/.test(name);
}

export function parseStatementSide(rows: unknown[][], amountIndex: number) {
  const lines: StatementLine[] = [];
  let group: Group = "sales";
  const mix = new Map<string, number>();
  for (const row of rows) {
    const name = String(row?.[0] ?? "").replace(/\s+/g, " ").trim();
    if (!name || skipName(name)) continue;
    const amount = amountOf(row?.[amountIndex]);
    const kind = lineKind(name, amount);
    if (kind === "section") {
      group = groupFor(name, group);
      lines.push({ name, amount: null, kind });
      continue;
    }
    if (kind === "line" && Math.abs(amount || 0) < 0.005) continue;
    if ((kind === "total" || kind === "net") && Math.abs(amount || 0) < 0.005 && !/^net /i.test(name) && !/^total sales$/i.test(name) && !/^total cost of sales$/i.test(name)) continue;
    lines.push({ name, amount, kind });
    if (group === "sales" && kind === "line" && amount != null) {
      const bucket = salesBucket(name);
      mix.set(bucket, roundMoney((mix.get(bucket) || 0) + amount));
    }
  }
  const kept: StatementLine[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (line.kind !== "section") {
      kept.push(line);
      continue;
    }
    const next = lines.slice(index + 1).findIndex((item) => item.kind === "section");
    const block = lines.slice(index + 1, next === -1 ? undefined : index + 1 + next);
    if (block.some((item) => item.amount != null && Math.abs(item.amount) >= 0.005)) kept.push(line);
  }
  return { lines: kept, mix };
}

function lastAmount(lines: StatementLine[], label: RegExp) {
  let found: number | null = null;
  for (const line of lines) {
    if (label.test(line.name) && line.amount != null) found = line.amount;
  }
  return found;
}

export function rollupStatement(lines: StatementLine[], mix = new Map<string, number>()): StatementRollup {
  const sales = lastAmount(lines, /^total sales$/i);
  const costOfSales = lastAmount(lines, /^total cost of sales$/i);
  const discounts = lastAmount(lines, /^total discounts - customer retail$/i);
  const labor = lastAmount(lines, /^total salary, wages & employee benefits$/i);
  const depreciation = lastAmount(lines, /^total depreciation & amortization expenses$/i);
  const net = lastAmount(lines, /^net profit$/i);
  const section179 = lastAmount(lines, /section 179/i);
  return {
    sales,
    costOfSales,
    discounts,
    grossProfit: sales == null || costOfSales == null ? null : roundMoney(sales - costOfSales),
    labor,
    depreciation,
    section179,
    net,
    mix: MIX_ORDER.map((name) => ({ name, amount: roundMoney(mix.get(name) || 0) })).filter((item) => Math.abs(item.amount) >= 0.005),
  };
}

export function parseComparisonRows(rows: unknown[][]) {
  const header = rows.slice(0, 8).map((row) => String(row?.[0] || "")).join(" ");
  const periods = parsePeriodHeader(header);
  const columns = amountColumns(rows);
  if (!periods || !columns) return null;
  const left = parseStatementSide(rows, columns.left);
  const right = parseStatementSide(rows, columns.right);
  return {
    left: { ...periods.left, lines: left.lines, rollup: rollupStatement(left.lines, left.mix) },
    right: { ...periods.right, lines: right.lines, rollup: rollupStatement(right.lines, right.mix) },
  };
}

function yearColumns(rows: unknown[][]) {
  for (let index = 0; index < Math.min(rows.length, 6); index += 1) {
    const columns: { index: number; year: number }[] = [];
    for (let column = 0; column < (rows[index]?.length || 0); column += 1) {
      const year = Number(rows[index]?.[column]);
      if (Number.isInteger(year) && year >= 1990 && year <= 2100) columns.push({ index: column, year });
    }
    if (columns.length >= 2) return { header: index, columns };
  }
  return null;
}

export function parseSummarySheet(rows: unknown[][], formulas: (string | null)[][]) {
  const header = yearColumns(rows);
  if (!header) return [];
  const points: { year: number; month: number; amount: number; projected: boolean }[] = [];
  for (let index = header.header + 1; index < rows.length; index += 1) {
    const month = MONTHS.findIndex((name) => name.toLowerCase() === String(rows[index]?.[0] || "").trim().toLowerCase());
    if (month < 0) continue;
    for (const column of header.columns) {
      const amount = amountOf(rows[index]?.[column.index]);
      if (amount == null) continue;
      const formula = formulas[index]?.[column.index] || "";
      points.push({
        year: column.year,
        month: month + 1,
        amount,
        projected: Boolean(formula) && !/^sum\(/i.test(formula),
      });
    }
  }
  return points;
}

function sheetGrid(sheet: XLSX.WorkSheet) {
  const ref = sheet["!ref"];
  if (!ref) return { rows: [] as unknown[][], formulas: [] as (string | null)[][] };
  const range = XLSX.utils.decode_range(ref);
  const rows: unknown[][] = [];
  const formulas: (string | null)[][] = [];
  for (let r = range.s.r; r <= range.e.r; r += 1) {
    const row: unknown[] = [];
    const formula: (string | null)[] = [];
    for (let c = range.s.c; c <= range.e.c; c += 1) {
      const cell = sheet[XLSX.utils.encode_cell({ r, c })];
      row.push(cell?.v ?? null);
      formula.push(cell?.f ?? null);
    }
    rows.push(row);
    formulas.push(formula);
  }
  return { rows, formulas };
}

function readWorkbook(file: string) {
  const workbook = XLSX.readFile ? XLSX : (XLSX as { default?: typeof XLSX }).default;
  if (!workbook?.readFile) throw new Error("The spreadsheet reader is not available.");
  return workbook.readFile(file, { cellFormula: true });
}

function remember(months: Map<string, Side>, side: Side, rank: number, ranks: Map<string, number>) {
  if (side.month == null) return;
  const key = `${side.year}-${side.month}`;
  const current = ranks.get(key) || 0;
  if (rank < current) return;
  ranks.set(key, rank);
  months.set(key, side);
}

export function loadHistoricalBooks(dir = process.env.HISTORICAL_FINANCIALS_DIR || DEFAULT_HISTORICAL_DIR): HistoricalBooks {
  return ensureHistorical(dir).books;
}

export function getHistoricalStatement(year: number, month: number, dir = process.env.HISTORICAL_FINANCIALS_DIR || DEFAULT_HISTORICAL_DIR) {
  const side = ensureHistorical(dir).months.get(`${year}-${month}`);
  if (!side) return null;
  return { year, month, lines: side.lines, ...side.rollup };
}

function ensureHistorical(dir: string) {
  if (cache?.dir === dir) return cache;
  if (!fs.existsSync(dir)) {
    throw new Error(`Restaurant 365 financials were not found at ${dir}`);
  }
  const files = fs.readdirSync(dir);
  const summaryFile = files.find((file) => /summary of revenue/i.test(file) && file.endsWith(".xlsx"));
  if (!summaryFile) throw new Error("The summary of revenue and net was not in the Restaurant 365 financials folder.");
  const summary = readWorkbook(path.join(dir, summaryFile));
  const salesSheet = summary.Sheets["Total Sales"] || summary.Sheets[summary.SheetNames[0]];
  const netSheet = summary.Sheets["Net Profit"] || summary.Sheets[summary.SheetNames[1]];
  const salesGrid = sheetGrid(salesSheet);
  const netGrid = sheetGrid(netSheet);
  const salesPoints = parseSummarySheet(salesGrid.rows, salesGrid.formulas);
  const netPoints = parseSummarySheet(netGrid.rows, netGrid.formulas);
  const months: MonthPoint[] = [];
  const years = [...new Set([...salesPoints, ...netPoints].map((point) => point.year))].sort((a, b) => a - b);
  for (const year of years) {
    for (let month = 1; month <= 12; month += 1) {
      const sales = salesPoints.find((point) => point.year === year && point.month === month);
      const net = netPoints.find((point) => point.year === year && point.month === month);
      if (!sales && !net) continue;
      months.push({
        year,
        month,
        sales: sales?.amount ?? null,
        net: net?.amount ?? null,
        projected: Boolean(sales?.projected || net?.projected),
      });
    }
  }

  const annual = new Map<number, Side>();
  const monthStatements = new Map<string, Side>();
  const ranks = new Map<string, number>();
  for (const file of files) {
    if (!/^profit and loss/i.test(file) || !file.endsWith(".xlsx")) continue;
    const workbook = readWorkbook(path.join(dir, file));
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    const parsed = parseComparisonRows(sheetGrid(sheet).rows);
    if (!parsed) continue;
    const fullYear = /full year/i.test(file);
    for (const [side, rank] of [[parsed.left, 2], [parsed.right, 1]] as const) {
      if (fullYear && side.month == null) annual.set(side.year, side);
      else remember(monthStatements, side, rank, ranks);
    }
  }

  const books: HistoricalBooks = {
    months,
    years: years.map((year) => {
      const points = months.filter((point) => point.year === year);
      const statement = annual.get(year);
      return {
        year,
        sales: points.some((point) => point.sales != null) ? roundMoney(points.reduce((sum, point) => sum + (point.sales || 0), 0)) : null,
        net: points.some((point) => point.net != null) ? roundMoney(points.reduce((sum, point) => sum + (point.net || 0), 0)) : null,
        projectedMonths: points.filter((point) => point.projected).map((point) => point.month),
        statementMonths: [...monthStatements.keys()]
          .filter((key) => key.startsWith(`${year}-`))
          .map((key) => Number(key.split("-")[1]))
          .sort((a, b) => a - b),
        statement: statement ? { ...statement.rollup, lines: statement.lines } : null,
      };
    }),
  };
  cache = { dir, books, months: monthStatements };
  return cache;
}

type QbColumn = { value?: string; id?: string };
type QbNode = {
  group?: string;
  ColData?: QbColumn[];
  Header?: { ColData?: QbColumn[] };
  Summary?: { ColData?: QbColumn[] };
  Rows?: { Row?: QbNode[] | QbNode };
};

export type QuickBooksStatement = StatementRollup & {
  expenses: number | null;
  lines: StatementLine[];
  months: { month: number; income: number | null; net: number | null }[];
};

function qbNodes(value: QbNode[] | QbNode | undefined) {
  if (!value) return [];
  return Array.isArray(value) ? value : [value];
}

function qbAmount(columns: QbColumn[] | undefined, index: number) {
  return amountOf(columns?.[index]?.value);
}

function isLaborAccount(name: string) {
  return /wage|salary|payroll|fica|benefit|compensation|employer tax|employee tax|workers?\s*comp|\btips?\b|paid time|\bpto\b/i.test(name);
}

export function readQuickBooksProfitAndLoss(report: { Rows?: { Row?: QbNode[] | QbNode }; Columns?: { Column?: { ColType?: string }[] } } | null | undefined): QuickBooksStatement {
  const columns = report?.Columns?.Column || [];
  const amountIndex = Math.max(1, columns.findIndex((column) => column.ColType === "Money"));
  const lines: StatementLine[] = [];
  const mix = new Map<string, number>();
  let labor = 0;
  let laborSeen = false;
  let depreciation = 0;
  let depreciationSeen = false;
  const totals = new Map<string, number>();

  function rememberTotal(name: string, amount: number | null) {
    if (amount == null) return;
    const label = name.toLowerCase();
    if (label === "total income") totals.set("sales", amount);
    if (label === "total cost of goods sold") totals.set("cogs", amount);
    if (label === "gross profit") totals.set("gross", amount);
    if (label === "total expenses") totals.set("expenses", amount);
    if (label === "net income") totals.set("net", amount);
  }

  function walk(node: QbNode, group: string) {
    const next = node.group || group;
    const header = node.Header?.ColData?.[0]?.value?.trim();
    if (header) lines.push({ name: header, amount: null, kind: "section" });
    const account = node.ColData?.[0];
    if (account?.id && account.value && !/^total\b/i.test(account.value)) {
      const amount = qbAmount(node.ColData, amountIndex);
      if (amount != null && Math.abs(amount) >= 0.005) {
        lines.push({ name: account.value, amount, kind: "line" });
        if (next === "Income") mix.set(salesBucket(account.value), roundMoney((mix.get(salesBucket(account.value)) || 0) + amount));
        if (isLaborAccount(account.value)) {
          labor = roundMoney(labor + amount);
          laborSeen = true;
        }
        if (/depreciat|amortiz|section 179/i.test(account.value)) {
          depreciation = roundMoney(depreciation + amount);
          depreciationSeen = true;
        }
      }
    }
    for (const child of qbNodes(node.Rows?.Row)) walk(child, next);
    const summary = node.Summary?.ColData;
    const summaryName = summary?.[0]?.value?.trim();
    if (summaryName) {
      const amount = qbAmount(summary, amountIndex);
      rememberTotal(summaryName, amount);
      if (amount != null && Math.abs(amount) >= 0.005) {
        lines.push({ name: summaryName, amount, kind: /^net income$/i.test(summaryName) ? "net" : "total" });
      }
    }
  }

  for (const row of qbNodes(report?.Rows?.Row)) walk(row, "");
  const sales = totals.get("sales") ?? null;
  const costOfSales = totals.get("cogs") ?? null;
  return {
    sales,
    costOfSales,
    discounts: null,
    grossProfit: totals.get("gross") ?? (sales == null || costOfSales == null ? null : roundMoney(sales - costOfSales)),
    labor: laborSeen ? labor : null,
    depreciation: depreciationSeen ? depreciation : null,
    section179: null,
    net: totals.get("net") ?? null,
    expenses: totals.get("expenses") ?? null,
    mix: MIX_ORDER.map((name) => ({ name, amount: roundMoney(mix.get(name) || 0) })).filter((item) => Math.abs(item.amount) >= 0.005),
    lines,
    months: [],
  };
}

export function readQuickBooksMonths(report: { Columns?: { Column?: { ColType?: string; MetaData?: { Name?: string; Value?: string }[] }[] }; Rows?: { Row?: QbNode[] | QbNode } } | null | undefined) {
  const columns = report?.Columns?.Column || [];
  const months: { index: number; month: number }[] = [];
  columns.forEach((column, index) => {
    const start = column.MetaData?.find((item) => item.Name === "StartDate")?.Value || "";
    const match = /^(\d{4})-(\d{2})-01$/.exec(start);
    if (column.ColType === "Money" && match) months.push({ index, month: Number(match[2]) });
  });
  const found = new Map<string, { month: number; amount: number | null }[]>();
  function walk(node: QbNode) {
    const summary = node.Summary?.ColData?.[0]?.value?.trim().toLowerCase();
    if (summary === "total income" || summary === "net income") {
      found.set(summary, months.map((column) => ({ month: column.month, amount: qbAmount(node.Summary?.ColData, column.index) })));
    }
    for (const child of qbNodes(node.Rows?.Row)) walk(child);
  }
  for (const row of qbNodes(report?.Rows?.Row)) walk(row);
  const income = found.get("total income") || [];
  const net = found.get("net income") || [];
  return months.map((column) => ({
    month: column.month,
    income: income.find((item) => item.month === column.month)?.amount ?? null,
    net: net.find((item) => item.month === column.month)?.amount ?? null,
  }));
}
