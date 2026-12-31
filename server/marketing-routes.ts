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
import {
  SEED_2027_PROMOTIONS,
  emptyPromotionChecklist,
  isOfferType,
  isPromotionChannel,
  isPromotionStatus,
  isoDate,
  pickLiveAndNext,
  priorYearWindow,
  type MarketingPromotion,
  type MarketingPromotionChecklist,
  type MarketingPromotionRevenue,
} from "@shared/marketing-promotions";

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
let promotionsReady: Promise<void> | null = null;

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

function ensurePromotionsTable() {
  if (!promotionsReady) {
    promotionsReady = db.execute(sql`
      CREATE TABLE IF NOT EXISTS marketing_promotions (
        id serial PRIMARY KEY,
        year integer NOT NULL,
        name varchar(255) NOT NULL,
        start_date date NOT NULL,
        end_date date NOT NULL,
        offer text NOT NULL,
        sales_channel varchar(20) NOT NULL,
        audience text NOT NULL,
        offer_type varchar(20) NOT NULL,
        status varchar(20) NOT NULL DEFAULT 'planned',
        early_access_start date,
        early_access_end date,
        shipping_cutoff date,
        prep_notes text,
        setup_notes text,
        promo_code varchar(100),
        checklist_email boolean NOT NULL DEFAULT false,
        checklist_sms boolean NOT NULL DEFAULT false,
        checklist_social boolean NOT NULL DEFAULT false,
        checklist_onsite boolean NOT NULL DEFAULT false,
        checklist_shopify_live boolean NOT NULL DEFAULT false,
        checklist_toast_live boolean NOT NULL DEFAULT false,
        result_notes text,
        created_at timestamp NOT NULL DEFAULT now(),
        updated_at timestamp NOT NULL DEFAULT now(),
        UNIQUE (year, name)
      )
    `).then(() => undefined);
  }
  return promotionsReady;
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

function flag(value: unknown): boolean {
  return value === true || value === "t" || value === "true" || value === 1 || value === "1";
}

function textOrEmpty(value: unknown): string {
  return value == null ? "" : String(value);
}

function optionalText(value: unknown, max: number): string | null {
  const text = String(value ?? "").trim().slice(0, max);
  return text || null;
}

function requiredText(value: unknown, max: number): string {
  return String(value ?? "").trim().slice(0, max);
}

function promotionFromRow(row: Record<string, unknown>): MarketingPromotion {
  const checklist: MarketingPromotionChecklist = {
    email: flag(row.checklist_email),
    sms: flag(row.checklist_sms),
    social: flag(row.checklist_social),
    onsite: flag(row.checklist_onsite),
    shopifyOfferLive: flag(row.checklist_shopify_live),
    toastOfferLive: flag(row.checklist_toast_live),
  };
  return {
    id: Number(row.id),
    year: Number(row.year) || MARKETING_GOAL_YEAR,
    name: String(row.name || ""),
    startDate: isoDate(row.start_date) || "",
    endDate: isoDate(row.end_date) || "",
    offer: String(row.offer || ""),
    salesChannel: isPromotionChannel(row.sales_channel) ? row.sales_channel : "both",
    audience: String(row.audience || ""),
    offerType: isOfferType(row.offer_type) ? row.offer_type : "bundle",
    status: isPromotionStatus(row.status) ? row.status : "planned",
    earlyAccessStart: isoDate(row.early_access_start),
    earlyAccessEnd: isoDate(row.early_access_end),
    shippingCutoff: isoDate(row.shipping_cutoff),
    prepNotes: textOrEmpty(row.prep_notes),
    setupNotes: textOrEmpty(row.setup_notes),
    promoCode: row.promo_code ? String(row.promo_code) : null,
    checklist,
    resultNotes: textOrEmpty(row.result_notes),
    createdAt: row.created_at ? String(row.created_at) : null,
    updatedAt: row.updated_at ? String(row.updated_at) : null,
  };
}

function parseYear(value: unknown, fallback: number): number {
  const year = Number(value);
  return Number.isInteger(year) && year >= 2020 && year <= 2100 ? year : fallback;
}

function parseId(value: unknown): number | null {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function parseChecklist(body: Record<string, unknown> | undefined, current: MarketingPromotionChecklist): MarketingPromotionChecklist {
  const nested = body?.checklist && typeof body.checklist === "object" ? body.checklist as Record<string, unknown> : null;
  const read = (nestedKey: string, flatKey: string, fallback: boolean) => {
    if (nested && nestedKey in nested) return flag(nested[nestedKey]);
    if (body && flatKey in body) return flag(body[flatKey]);
    return fallback;
  };
  return {
    email: read("email", "checklistEmail", current.email),
    sms: read("sms", "checklistSms", current.sms),
    social: read("social", "checklistSocial", current.social),
    onsite: read("onsite", "checklistOnsite", current.onsite),
    shopifyOfferLive: read("shopifyOfferLive", "checklistShopifyLive", current.shopifyOfferLive),
    toastOfferLive: read("toastOfferLive", "checklistToastLive", current.toastOfferLive),
  };
}

function parseOptionalDate(value: unknown, fallback: string | null): string | null | undefined {
  if (value === undefined) return fallback;
  if (value === null || value === "") return null;
  const parsed = isoDate(value);
  return parsed ?? undefined;
}

type PromotionInput = {
  year: number;
  name: string;
  startDate: string;
  endDate: string;
  offer: string;
  salesChannel: MarketingPromotion["salesChannel"];
  audience: string;
  offerType: MarketingPromotion["offerType"];
  status: MarketingPromotion["status"];
  earlyAccessStart: string | null;
  earlyAccessEnd: string | null;
  shippingCutoff: string | null;
  prepNotes: string;
  setupNotes: string;
  promoCode: string | null;
  checklist: MarketingPromotionChecklist;
  resultNotes: string;
};

function readPromotionInput(body: Record<string, unknown> | undefined, current?: MarketingPromotion): { value?: PromotionInput; error?: string } {
  const startDate = body?.startDate !== undefined ? isoDate(body.startDate) : current?.startDate || null;
  const endDate = body?.endDate !== undefined ? isoDate(body.endDate) : current?.endDate || null;
  const name = body?.name !== undefined ? requiredText(body.name, 255) : current?.name || "";
  const offer = body?.offer !== undefined ? requiredText(body.offer, 2000) : current?.offer || "";
  const audience = body?.audience !== undefined ? requiredText(body.audience, 500) : current?.audience || "";
  const salesChannel = body?.salesChannel !== undefined ? body.salesChannel : current?.salesChannel;
  const offerType = body?.offerType !== undefined ? body.offerType : current?.offerType;
  const status = body?.status !== undefined ? body.status : current?.status || "planned";
  const year = body?.year !== undefined ? parseYear(body.year, 0) : current?.year || (startDate ? Number(startDate.slice(0, 4)) : MARKETING_GOAL_YEAR);
  const earlyAccessStart = parseOptionalDate(body?.earlyAccessStart, current?.earlyAccessStart ?? null);
  const earlyAccessEnd = parseOptionalDate(body?.earlyAccessEnd, current?.earlyAccessEnd ?? null);
  const shippingCutoff = parseOptionalDate(body?.shippingCutoff, current?.shippingCutoff ?? null);

  if (!name) return { error: "Name the campaign." };
  if (!offer) return { error: "Describe the offer." };
  if (!startDate || !endDate) return { error: "Use start and end dates as YYYY-MM-DD." };
  if (endDate < startDate) return { error: "The end date cannot be before the start date." };
  if (!isPromotionChannel(salesChannel)) return { error: "Sales channel must be online, in_store, or both." };
  if (!isOfferType(offerType)) return { error: "Offer type must be bundle, percent, shipping, gift, access, or visit." };
  if (!isPromotionStatus(status)) return { error: "Status must be planned, ready, live, done, or cancelled." };
  if (!year) return { error: "Year must be a four-digit year." };
  if (earlyAccessStart === undefined || earlyAccessEnd === undefined || shippingCutoff === undefined) {
    return { error: "Use early-access and shipping dates as YYYY-MM-DD." };
  }
  if (earlyAccessStart && earlyAccessEnd && earlyAccessEnd < earlyAccessStart) {
    return { error: "Early access cannot end before it starts." };
  }

  return {
    value: {
      year,
      name,
      startDate,
      endDate,
      offer,
      salesChannel,
      audience: audience || "Guests",
      offerType,
      status,
      earlyAccessStart,
      earlyAccessEnd,
      shippingCutoff,
      prepNotes: body?.prepNotes !== undefined ? requiredText(body.prepNotes, 2000) : current?.prepNotes || "",
      setupNotes: body?.setupNotes !== undefined ? requiredText(body.setupNotes, 2000) : current?.setupNotes || "",
      promoCode: body?.promoCode !== undefined ? optionalText(body.promoCode, 100) : current?.promoCode ?? null,
      checklist: parseChecklist(body, current?.checklist || emptyPromotionChecklist()),
      resultNotes: body?.resultNotes !== undefined ? requiredText(body.resultNotes, 2000) : current?.resultNotes || "",
    },
  };
}

async function seedPromotionsIfEmpty() {
  await ensurePromotionsTable();
  const countResult = await db.execute(sql`SELECT COUNT(*)::int AS count FROM marketing_promotions`);
  if (money(rowsOf(countResult)[0]?.count) > 0) return;
  for (const campaign of SEED_2027_PROMOTIONS) {
    const checklist = { ...emptyPromotionChecklist(), ...campaign.checklist };
    await db.execute(sql`
      INSERT INTO marketing_promotions (
        year, name, start_date, end_date, offer, sales_channel, audience, offer_type, status,
        early_access_start, early_access_end, shipping_cutoff, prep_notes, setup_notes, promo_code,
        checklist_email, checklist_sms, checklist_social, checklist_onsite, checklist_shopify_live, checklist_toast_live,
        result_notes, created_at, updated_at
      ) VALUES (
        ${campaign.year},
        ${campaign.name},
        ${campaign.startDate},
        ${campaign.endDate},
        ${campaign.offer},
        ${campaign.salesChannel},
        ${campaign.audience},
        ${campaign.offerType},
        ${campaign.status},
        ${campaign.earlyAccessStart},
        ${campaign.earlyAccessEnd},
        ${campaign.shippingCutoff},
        ${campaign.prepNotes},
        ${campaign.setupNotes},
        ${campaign.promoCode},
        ${checklist.email},
        ${checklist.sms},
        ${checklist.social},
        ${checklist.onsite},
        ${checklist.shopifyOfferLive},
        ${checklist.toastOfferLive},
        ${campaign.resultNotes},
        now(),
        now()
      )
      ON CONFLICT (year, name) DO NOTHING
    `);
  }
}

async function loadPromotions(year: number): Promise<MarketingPromotion[]> {
  await seedPromotionsIfEmpty();
  const result = await db.execute(sql`
    SELECT * FROM marketing_promotions
    WHERE year = ${year}
    ORDER BY start_date, id
  `);
  return rowsOf(result).map(promotionFromRow);
}

async function loadPromotion(id: number): Promise<MarketingPromotion | null> {
  await seedPromotionsIfEmpty();
  const result = await db.execute(sql`SELECT * FROM marketing_promotions WHERE id = ${id} LIMIT 1`);
  const row = rowsOf(result)[0];
  return row ? promotionFromRow(row) : null;
}

async function revenueForWindow(startDate: string, endDate: string): Promise<MarketingPromotionRevenue> {
  const result = await db.execute(sql`
    SELECT
      COALESCE(SUM(toast_revenue), 0) AS toast,
      COALESCE(SUM(shopify_revenue), 0) AS shopify,
      COALESCE(SUM(wholesale_revenue), 0) AS wholesale,
      COALESCE(SUM(other_revenue), 0) AS other,
      COUNT(*)::int AS days_recorded
    FROM rcc_daily_revenue
    WHERE date >= ${startDate} AND date <= ${endDate}
  `);
  const row = rowsOf(result)[0] || {};
  const toast = money(row.toast);
  const shopify = money(row.shopify);
  const wholesale = money(row.wholesale);
  const other = money(row.other);
  return {
    startDate,
    endDate,
    toast,
    shopify,
    wholesale,
    other,
    total: toast + shopify + wholesale + other,
    daysRecorded: money(row.days_recorded),
  };
}

router.get("/api/marketing/promotions", requireAdmin, async (req, res) => {
  try {
    const year = parseYear(req.query?.year, MARKETING_GOAL_YEAR);
    const promotions = await loadPromotions(year);
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const { live, next } = pickLiveAndNext(promotions, today);
    res.json({ year, promotions, live, next });
  } catch (error) {
    console.error("[Marketing] Promotions lookup failed:", error);
    res.status(500).json({ message: "Promotions could not be opened." });
  }
});

router.post("/api/marketing/promotions", requireAdmin, async (req, res) => {
  try {
    await seedPromotionsIfEmpty();
    const parsed = readPromotionInput(req.body || {});
    if (!parsed.value) return res.status(400).json({ message: parsed.error });
    const next = parsed.value;
    const inserted = await db.execute(sql`
      INSERT INTO marketing_promotions (
        year, name, start_date, end_date, offer, sales_channel, audience, offer_type, status,
        early_access_start, early_access_end, shipping_cutoff, prep_notes, setup_notes, promo_code,
        checklist_email, checklist_sms, checklist_social, checklist_onsite, checklist_shopify_live, checklist_toast_live,
        result_notes, created_at, updated_at
      ) VALUES (
        ${next.year},
        ${next.name},
        ${next.startDate},
        ${next.endDate},
        ${next.offer},
        ${next.salesChannel},
        ${next.audience},
        ${next.offerType},
        ${next.status},
        ${next.earlyAccessStart},
        ${next.earlyAccessEnd},
        ${next.shippingCutoff},
        ${next.prepNotes},
        ${next.setupNotes},
        ${next.promoCode},
        ${next.checklist.email},
        ${next.checklist.sms},
        ${next.checklist.social},
        ${next.checklist.onsite},
        ${next.checklist.shopifyOfferLive},
        ${next.checklist.toastOfferLive},
        ${next.resultNotes},
        now(),
        now()
      )
      RETURNING *
    `);
    const row = rowsOf(inserted)[0];
    if (!row) return res.status(500).json({ message: "The campaign could not be saved." });
    res.status(201).json(promotionFromRow(row));
  } catch (error: any) {
    if (String(error?.message || error).includes("marketing_promotions_year_name") || String(error?.code) === "23505") {
      return res.status(409).json({ message: "A campaign with that name already exists for this year." });
    }
    console.error("[Marketing] Promotion create failed:", error);
    res.status(500).json({ message: "The campaign could not be saved." });
  }
});

router.patch("/api/marketing/promotions/:id", requireAdmin, async (req, res) => {
  try {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ message: "Choose a campaign to edit." });
    const current = await loadPromotion(id);
    if (!current) return res.status(404).json({ message: "That campaign could not be found." });
    const parsed = readPromotionInput(req.body || {}, current);
    if (!parsed.value) return res.status(400).json({ message: parsed.error });
    const next = parsed.value;
    const updated = await db.execute(sql`
      UPDATE marketing_promotions SET
        year = ${next.year},
        name = ${next.name},
        start_date = ${next.startDate},
        end_date = ${next.endDate},
        offer = ${next.offer},
        sales_channel = ${next.salesChannel},
        audience = ${next.audience},
        offer_type = ${next.offerType},
        status = ${next.status},
        early_access_start = ${next.earlyAccessStart},
        early_access_end = ${next.earlyAccessEnd},
        shipping_cutoff = ${next.shippingCutoff},
        prep_notes = ${next.prepNotes},
        setup_notes = ${next.setupNotes},
        promo_code = ${next.promoCode},
        checklist_email = ${next.checklist.email},
        checklist_sms = ${next.checklist.sms},
        checklist_social = ${next.checklist.social},
        checklist_onsite = ${next.checklist.onsite},
        checklist_shopify_live = ${next.checklist.shopifyOfferLive},
        checklist_toast_live = ${next.checklist.toastOfferLive},
        result_notes = ${next.resultNotes},
        updated_at = now()
      WHERE id = ${id}
      RETURNING *
    `);
    const row = rowsOf(updated)[0];
    if (!row) return res.status(404).json({ message: "That campaign could not be found." });
    res.json(promotionFromRow(row));
  } catch (error: any) {
    if (String(error?.message || error).includes("marketing_promotions_year_name") || String(error?.code) === "23505") {
      return res.status(409).json({ message: "A campaign with that name already exists for this year." });
    }
    console.error("[Marketing] Promotion update failed:", error);
    res.status(500).json({ message: "The campaign could not be saved." });
  }
});

router.get("/api/marketing/promotions/:id/results", requireAdmin, async (req, res) => {
  try {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ message: "Choose a campaign to score." });
    const promotion = await loadPromotion(id);
    if (!promotion) return res.status(404).json({ message: "That campaign could not be found." });
    const prior = priorYearWindow(promotion.startDate, promotion.endDate);
    const [current, previous] = await Promise.all([
      revenueForWindow(promotion.startDate, promotion.endDate),
      revenueForWindow(prior.startDate, prior.endDate),
    ]);
    res.json({
      promotion,
      current,
      priorYear: previous,
      change: {
        toast: current.toast - previous.toast,
        shopify: current.shopify - previous.shopify,
        wholesale: current.wholesale - previous.wholesale,
        other: current.other - previous.other,
        total: current.total - previous.total,
      },
    });
  } catch (error) {
    console.error("[Marketing] Promotion results failed:", error);
    res.status(500).json({ message: "Campaign results could not be opened." });
  }
});

export default router;
