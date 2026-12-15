import { Router } from "express";
import { getQuickBooksReport } from "./quickbooks-routes";
import { requirePlatformRole } from "./platformAuth";
import { getHistoricalStatement, loadHistoricalBooks, readQuickBooksMonths, readQuickBooksProfitAndLoss, type QuickBooksStatement } from "./financial-statements";
import { loadGeneralLedger } from "./general-ledger";

type StoredYear = QuickBooksStatement & { year: number; start: string; end: string; partial: boolean };
const qbCache = new Map<number, { at: number; value: StoredYear }>();
const QB_TTL = 10 * 60 * 1000;

function messageOf(error: unknown) {
  const message = error instanceof Error ? error.message : "Financial analysis failed";
  return message.replace(/\s+/g, " ").slice(0, 400);
}

function today() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
}

function parseYears(value: unknown) {
  const current = Number(today().slice(0, 4));
  const years = String(value || "")
    .split(",")
    .map((part) => Number(part.trim()))
    .filter((year) => Number.isInteger(year) && year >= 2000 && year <= current);
  return [...new Set(years)].sort((a, b) => a - b).slice(0, 8);
}

async function quickBooksYear(year: number): Promise<StoredYear> {
  const cached = qbCache.get(year);
  if (cached && Date.now() - cached.at < QB_TTL) return cached.value;
  const current = Number(today().slice(0, 4));
  const start = `${year}-01-01`;
  const end = year < current ? `${year}-12-31` : today();
  const params = { start_date: start, end_date: end, accounting_method: "Accrual" };
  const [annual, monthly] = await Promise.all([
    getQuickBooksReport("ProfitAndLoss", params),
    getQuickBooksReport("ProfitAndLoss", { ...params, summarize_column_by: "Month" }),
  ]);
  const statement = readQuickBooksProfitAndLoss(annual);
  const value: StoredYear = {
    ...statement,
    months: readQuickBooksMonths(monthly),
    year,
    start,
    end,
    partial: end.slice(5) !== "12-31",
  };
  qbCache.set(year, { at: Date.now(), value });
  return value;
}

export function registerFinancialAnalysisRoutes(router: Router) {
  const isAdmin = requirePlatformRole(["super_admin"]);

  router.get("/financial-analysis", isAdmin, async (_req, res) => {
    try {
      const books = loadHistoricalBooks();
      let ledger = null;
      let ledgerError: string | null = null;
      try {
        ledger = loadGeneralLedger();
      } catch (error) {
        ledgerError = messageOf(error);
      }
      res.json({ ...books, ledger, ledgerError });
    } catch (error) {
      console.error("[Financial analysis] historical:", messageOf(error));
      res.status(500).json({ message: messageOf(error) });
    }
  });

  router.get("/financial-analysis/statement", isAdmin, async (req, res) => {
    try {
      const year = Number(req.query.year);
      const month = Number(req.query.month);
      if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
        return res.status(400).json({ message: "Choose a year and a month." });
      }
      const statement = getHistoricalStatement(year, month);
      if (!statement) return res.status(404).json({ message: `There is no Restaurant 365 statement for that month of ${year}.` });
      res.json(statement);
    } catch (error) {
      console.error("[Financial analysis] statement:", messageOf(error));
      res.status(500).json({ message: messageOf(error) });
    }
  });

  router.get("/financial-analysis/quickbooks", isAdmin, async (req, res) => {
    try {
      const years = parseYears(req.query.years);
      if (!years.length) return res.status(400).json({ message: "Choose a QuickBooks year." });
      const loaded = await Promise.all(years.map(async (year) => {
        try {
          return await quickBooksYear(year);
        } catch (error) {
          return { year, error: messageOf(error) };
        }
      }));
      if (loaded.every((year) => "error" in year && /not connected/i.test(year.error))) {
        return res.json({ connected: false, years: [], message: "QuickBooks is not connected." });
      }
      res.json({ connected: true, years: loaded });
    } catch (error) {
      console.error("[Financial analysis] quickbooks:", messageOf(error));
      res.status(500).json({ message: messageOf(error) });
    }
  });
}
