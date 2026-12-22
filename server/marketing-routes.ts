import { Router } from "express";
import { sql } from "drizzle-orm";
import { db } from "./db";
import {
  DEFAULT_MARKETING_PLAN,
  MARKETING_BASELINE_YEAR,
  MARKETING_GOAL_YEAR,
  MARKETING_GROWTH,
  goalFromBaseline,
  type MarketingLever,
  type MarketingPlan,
  type MarketingQuarter,
} from "@shared/marketing-program";

const router = Router();

function requireAdmin(req: any, res: any, next: () => void) {
  const auth = req.session?.platformAuth;
  if (!auth?.platformUserId) return res.status(401).json({ message: "Sign in to open Marketing." });
  if (auth.globalRole !== "admin" && auth.globalRole !== "super_admin") {
    return res.status(403).json({ message: "Marketing is for admins." });
  }
  next();
}

function money(value: unknown): number {
  const amount = Number(value ?? 0);
  return Number.isFinite(amount) ? amount : 0;
}

function rowsOf(result: { rows?: unknown[] } | unknown[]): Record<string, unknown>[] {
  if (Array.isArray(result)) return result as Record<string, unknown>[];
  return (result.rows || []) as Record<string, unknown>[];
}

let tableReady: Promise<void> | null = null;

function ensurePlanTable() {
  if (!tableReady) {
    tableReady = db.execute(sql`
      CREATE TABLE IF NOT EXISTS marketing_plans (
        id serial PRIMARY KEY,
        year integer NOT NULL UNIQUE,
        growth_target_pct integer NOT NULL DEFAULT 25,
        tribe text NOT NULL,
        promise text NOT NULL,
        remarkable text NOT NULL,
        will_not text NOT NULL,
        levers text NOT NULL,
        quarters text NOT NULL,
        updated_at timestamp NOT NULL DEFAULT now()
      )
    `).then(() => undefined);
  }
  return tableReady;
}

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== "string" || !raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function planFromRow(row: Record<string, unknown> | undefined): MarketingPlan {
  if (!row) return DEFAULT_MARKETING_PLAN;
  return {
    year: Number(row.year) || MARKETING_GOAL_YEAR,
    growthTargetPct: Number(row.growth_target_pct) || 25,
    tribe: String(row.tribe || DEFAULT_MARKETING_PLAN.tribe),
    promise: String(row.promise || DEFAULT_MARKETING_PLAN.promise),
    remarkable: String(row.remarkable || DEFAULT_MARKETING_PLAN.remarkable),
    willNot: String(row.will_not || DEFAULT_MARKETING_PLAN.willNot),
    levers: parseJson<MarketingLever[]>(row.levers, DEFAULT_MARKETING_PLAN.levers),
    quarters: parseJson<MarketingQuarter[]>(row.quarters, DEFAULT_MARKETING_PLAN.quarters),
  };
}

async function loadPlan(): Promise<MarketingPlan> {
  await ensurePlanTable();
  const result = await db.execute(sql`SELECT * FROM marketing_plans WHERE year = ${MARKETING_GOAL_YEAR} LIMIT 1`);
  return planFromRow(rowsOf(result)[0]);
}

type MonthTotal = {
  year: number;
  month: number;
  toast: number;
  shopify: number;
  wholesale: number;
  other: number;
  total: number;
};

async function monthlyRevenue(): Promise<MonthTotal[]> {
  const result = await db.execute(sql`
    SELECT
      EXTRACT(YEAR FROM date)::int AS year,
      EXTRACT(MONTH FROM date)::int AS month,
      COALESCE(SUM(toast_revenue), 0) AS toast,
      COALESCE(SUM(shopify_revenue), 0) AS shopify,
      COALESCE(SUM(wholesale_revenue), 0) AS wholesale,
      COALESCE(SUM(other_revenue), 0) AS other
    FROM rcc_daily_revenue
    WHERE date >= '2025-01-01'
    GROUP BY 1, 2
    ORDER BY 1, 2
  `);
  return rowsOf(result).map((row) => {
    const toast = money(row.toast);
    const shopify = money(row.shopify);
    const wholesale = money(row.wholesale);
    const other = money(row.other);
    return {
      year: Number(row.year),
      month: Number(row.month),
      toast,
      shopify,
      wholesale,
      other,
      total: toast + shopify + wholesale + other,
    };
  });
}

async function baselineCoverage(today: Date) {
  const year = MARKETING_BASELINE_YEAR;
  const end = today.getFullYear() > year
    ? new Date(year, 11, 31)
    : today.getFullYear() < year
      ? new Date(year, 0, 0)
      : today;
  const daysExpected = today.getFullYear() < year
    ? 0
    : Math.round((Date.UTC(end.getFullYear(), end.getMonth(), end.getDate()) - Date.UTC(year, 0, 1)) / 86400000) + 1;
  const result = await db.execute(sql`
    SELECT date::text AS day
    FROM rcc_daily_revenue
    WHERE date >= ${`${year}-01-01`} AND date <= ${`${year}-12-31`}
  `);
  const recorded = new Set(rowsOf(result).map((row) => String(row.day).slice(0, 10)));
  const incompleteMonths: string[] = [];
  const monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const lastMonth = today.getFullYear() > year ? 12 : today.getFullYear() < year ? 0 : today.getMonth() + 1;
  for (let month = 1; month <= lastMonth; month += 1) {
    const lastDay = month === today.getMonth() + 1 && today.getFullYear() === year
      ? today.getDate()
      : new Date(year, month, 0).getDate();
    let missing = 0;
    for (let day = 1; day <= lastDay; day += 1) {
      const key = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      if (!recorded.has(key)) missing += 1;
    }
    if (missing > 0) incompleteMonths.push(`${monthNames[month - 1]} (${missing} days missing)`);
  }
  return { daysRecorded: recorded.size, daysExpected, incompleteMonths };
}

async function revenueThrough(year: number, monthDay: string): Promise<number> {
  const result = await db.execute(sql`
    SELECT
      COALESCE(SUM(toast_revenue), 0)
      + COALESCE(SUM(shopify_revenue), 0)
      + COALESCE(SUM(wholesale_revenue), 0)
      + COALESCE(SUM(other_revenue), 0) AS total
    FROM rcc_daily_revenue
    WHERE date >= ${`${year}-01-01`} AND date <= ${`${year}-${monthDay}`}
  `);
  return money(rowsOf(result)[0]?.total);
}

router.get("/api/marketing/overview", requireAdmin, async (_req, res) => {
  try {
    const plan = await loadPlan();
    const months = await monthlyRevenue();
    const today = new Date();
    const currentYear = today.getFullYear();
    const baselineMonths = months.filter((row) => row.year === MARKETING_BASELINE_YEAR);
    const baseline = baselineMonths.reduce((sum, row) => sum + row.total, 0);
    const coverage = await baselineCoverage(today);
    const prior = months.filter((row) => row.year === MARKETING_BASELINE_YEAR - 1).reduce((sum, row) => sum + row.total, 0);
    const goalYearTotal = months.filter((row) => row.year === MARKETING_GOAL_YEAR).reduce((sum, row) => sum + row.total, 0);
    const target = goalFromBaseline(baseline, plan.growthTargetPct / 100 || MARKETING_GROWTH);
    const baselineChannels = baselineMonths.reduce(
      (sum, row) => ({
        toast: sum.toast + row.toast,
        shopify: sum.shopify + row.shopify,
        wholesale: sum.wholesale + row.wholesale,
        other: sum.other + row.other,
      }),
      { toast: 0, shopify: 0, wholesale: 0, other: 0 },
    );

    const monthDay = `${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    const samePeriodBaseline = currentYear === MARKETING_GOAL_YEAR
      ? await revenueThrough(MARKETING_BASELINE_YEAR, monthDay)
      : baseline;

    res.json({
      asOf: today.toISOString().slice(0, 10),
      baselineYear: MARKETING_BASELINE_YEAR,
      goalYear: MARKETING_GOAL_YEAR,
      baselineOpen: currentYear <= MARKETING_BASELINE_YEAR,
      baseline,
      baselineDays: coverage.daysRecorded,
      baselineDaysExpected: coverage.daysExpected,
      incompleteMonths: coverage.incompleteMonths,
      baselineComplete: coverage.daysRecorded >= coverage.daysExpected,
      priorYear: prior,
      baselineChannels,
      target,
      growthTargetPct: plan.growthTargetPct,
      goalYearTotal,
      gap: Math.max(0, target - goalYearTotal),
      samePeriodBaseline,
      months: months.filter((row) => row.year >= MARKETING_BASELINE_YEAR - 1),
    });
  } catch (error) {
    console.error("[Marketing] Overview failed:", error);
    res.status(500).json({ message: "Revenue could not be assessed." });
  }
});

router.get("/api/marketing/plan", requireAdmin, async (_req, res) => {
  try {
    res.json(await loadPlan());
  } catch (error) {
    console.error("[Marketing] Plan lookup failed:", error);
    res.status(500).json({ message: "The marketing plan could not be opened." });
  }
});

router.put("/api/marketing/plan", requireAdmin, async (req, res) => {
  try {
    await ensurePlanTable();
    const current = await loadPlan();
    const text = (value: unknown, fallback: string) => String(value ?? fallback).trim().slice(0, 2000) || fallback;
    const levers = Array.isArray(req.body?.levers) ? req.body.levers : current.levers;
    const quarters = Array.isArray(req.body?.quarters) ? req.body.quarters : current.quarters;
    const next: MarketingPlan = {
      year: MARKETING_GOAL_YEAR,
      growthTargetPct: 25,
      tribe: text(req.body?.tribe, current.tribe),
      promise: text(req.body?.promise, current.promise),
      remarkable: text(req.body?.remarkable, current.remarkable),
      willNot: text(req.body?.willNot, current.willNot),
      levers: levers.slice(0, 8).map((lever: MarketingLever, index: number) => ({
        id: String(lever?.id || current.levers[index]?.id || `lever-${index}`),
        title: text(lever?.title, current.levers[index]?.title || "Lever"),
        aim: text(lever?.aim, current.levers[index]?.aim || ""),
        status: lever?.status === "underway" || lever?.status === "working" ? lever.status : "not_started",
        note: String(lever?.note || "").trim().slice(0, 1000),
      })),
      quarters: quarters.slice(0, 4).map((quarter: MarketingQuarter, index: number) => ({
        quarter: text(quarter?.quarter, current.quarters[index]?.quarter || `Q${index + 1}`),
        focus: text(quarter?.focus, current.quarters[index]?.focus || ""),
      })),
    };
    await db.execute(sql`
      INSERT INTO marketing_plans (year, growth_target_pct, tribe, promise, remarkable, will_not, levers, quarters, updated_at)
      VALUES (
        ${next.year},
        ${next.growthTargetPct},
        ${next.tribe},
        ${next.promise},
        ${next.remarkable},
        ${next.willNot},
        ${JSON.stringify(next.levers)},
        ${JSON.stringify(next.quarters)},
        now()
      )
      ON CONFLICT (year) DO UPDATE SET
        growth_target_pct = EXCLUDED.growth_target_pct,
        tribe = EXCLUDED.tribe,
        promise = EXCLUDED.promise,
        remarkable = EXCLUDED.remarkable,
        will_not = EXCLUDED.will_not,
        levers = EXCLUDED.levers,
        quarters = EXCLUDED.quarters,
        updated_at = now()
    `);
    res.json(next);
  } catch (error) {
    console.error("[Marketing] Plan save failed:", error);
    res.status(500).json({ message: "The marketing plan could not be saved." });
  }
});

router.get("/api/marketing/tracking", requireAdmin, async (_req, res) => {
  try {
    const campaigns = rowsOf(await db.execute(sql`
      SELECT id, channel, message, status, sent_at, result, reach_count, click_count, conversion_count, created_at
      FROM rcc_campaigns
      ORDER BY created_at DESC
      LIMIT 20
    `));
    const calendar = rowsOf(await db.execute(sql`
      SELECT id, date, channel, title, status
      FROM cc_content_calendar
      WHERE date >= CURRENT_DATE
      ORDER BY date
      LIMIT 8
    `));
    const scorecards = rowsOf(await db.execute(sql`
      SELECT id, period_label, metrics, insights, created_at
      FROM cc_marketing_scorecards
      ORDER BY created_at DESC
      LIMIT 1
    `));
    const totals = campaigns.reduce<{ reach: number; clicks: number; conversions: number }>(
      (sum, row) => ({
        reach: sum.reach + money(row.reach_count),
        clicks: sum.clicks + money(row.click_count),
        conversions: sum.conversions + money(row.conversion_count),
      }),
      { reach: 0, clicks: 0, conversions: 0 },
    );
    res.json({
      campaigns: campaigns.map((row) => ({
        id: Number(row.id),
        channel: String(row.channel || ""),
        message: String(row.message || ""),
        status: String(row.status || ""),
        sentAt: row.sent_at,
        result: row.result ? String(row.result) : "",
        reach: money(row.reach_count),
        clicks: money(row.click_count),
        conversions: money(row.conversion_count),
      })),
      totals,
      calendar: calendar.map((row) => ({
        id: Number(row.id),
        date: String(row.date || ""),
        channel: String(row.channel || ""),
        title: String(row.title || ""),
        status: String(row.status || ""),
      })),
      scorecard: scorecards[0]
        ? {
            periodLabel: String(scorecards[0].period_label || ""),
            insights: scorecards[0].insights ? String(scorecards[0].insights) : "",
            metrics: scorecards[0].metrics ? String(scorecards[0].metrics) : "",
          }
        : null,
    });
  } catch (error) {
    console.error("[Marketing] Tracking failed:", error);
    res.status(500).json({ message: "Marketing tracking could not be opened." });
  }
});

export default router;
