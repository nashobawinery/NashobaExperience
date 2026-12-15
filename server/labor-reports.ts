import { Router } from "express";
import { sql } from "drizzle-orm";
import { db } from "./db";
import { requirePlatformRole } from "./platformAuth";
import { LABOR_AREAS } from "./labor-sync";

export const ANNUAL_HOURS = 2080;
export const ANNUAL_WAGE_FLOOR = 1000;

type Group = "range" | "day" | "week";

type Rules = {
  serverCoverCutoff: number;
  serverCoversEach: number;
  serverMinimum: number;
  backServerThreshold: number;
  backServerLow: number;
  backServerHigh: number;
  hostCount: number;
};

const DEFAULT_RULES: Rules = {
  serverCoverCutoff: 12,
  serverCoversEach: 16,
  serverMinimum: 2,
  backServerThreshold: 4,
  backServerLow: 1,
  backServerHigh: 2,
  hostCount: 1,
};

let rulesReady: Promise<void> | null = null;

function messageOf(error: unknown): string {
  const message = error instanceof Error ? error.message : "Labor report failed";
  return message.replace(/\s+/g, " ").slice(0, 500);
}

function round(value: number, places = 2): number {
  const scale = 10 ** places;
  return Math.round(value * scale) / scale;
}

function asNumber(value: unknown): number | null {
  if (value == null || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function textList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((item) => String(item)).filter(Boolean);
  if (typeof value !== "string" || value === "{}") return [];
  return value.replace(/^\{|\}$/g, "").split(",").map((item) => item.trim()).filter(Boolean);
}

function isoDate(value: unknown): string {
  return String(value || "").slice(0, 10);
}

function isIsoDate(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function mondayOf(iso: string): string {
  const [year, month, day] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  const weekday = date.getUTCDay();
  const back = weekday === 0 ? 6 : weekday - 1;
  date.setUTCDate(date.getUTCDate() - back);
  return date.toISOString().slice(0, 10);
}

function periodOf(date: string, group: Group, rangeStart: string): string {
  if (group === "range") return rangeStart;
  if (group === "week") return mondayOf(date);
  return date;
}

export function hourlyRate(salaried: boolean, amount: number | null): { rate: number | null; estimated: boolean } {
  if (amount == null) return { rate: null, estimated: false };
  if (!salaried) return { rate: amount, estimated: false };
  if (amount >= ANNUAL_WAGE_FLOOR) return { rate: amount / ANNUAL_HOURS, estimated: true };
  return { rate: amount, estimated: true };
}

export function laborCost(regular: number, overtime: number, rate: number): number {
  return regular * rate + overtime * rate * 1.5;
}

export function recommendStaff(covers: number, rules: Rules) {
  const servers = covers <= rules.serverCoverCutoff
    ? 1
    : Math.max(rules.serverMinimum, Math.ceil(covers / rules.serverCoversEach));
  const backServers = servers >= rules.backServerThreshold ? rules.backServerHigh : rules.backServerLow;
  return { servers, backServers, hosts: rules.hostCount };
}

function ensureRules(): Promise<void> {
  if (!rulesReady) {
    rulesReady = createRules().catch((error) => {
      rulesReady = null;
      throw error;
    });
  }
  return rulesReady;
}

async function createRules(): Promise<void> {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS labor_staffing_rules (
      id varchar(20) PRIMARY KEY,
      server_cover_cutoff integer NOT NULL,
      server_covers_each integer NOT NULL,
      server_minimum integer NOT NULL,
      back_server_threshold integer NOT NULL,
      back_server_low integer NOT NULL,
      back_server_high integer NOT NULL,
      host_count integer NOT NULL,
      updated_at timestamp NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`
    INSERT INTO labor_staffing_rules (
      id, server_cover_cutoff, server_covers_each, server_minimum,
      back_server_threshold, back_server_low, back_server_high, host_count
    ) VALUES (
      'default', ${DEFAULT_RULES.serverCoverCutoff}, ${DEFAULT_RULES.serverCoversEach}, ${DEFAULT_RULES.serverMinimum},
      ${DEFAULT_RULES.backServerThreshold}, ${DEFAULT_RULES.backServerLow}, ${DEFAULT_RULES.backServerHigh}, ${DEFAULT_RULES.hostCount}
    )
    ON CONFLICT (id) DO NOTHING
  `);
}

async function readRules(): Promise<Rules> {
  await ensureRules();
  const result = await db.execute(sql`
    SELECT server_cover_cutoff, server_covers_each, server_minimum,
           back_server_threshold, back_server_low, back_server_high, host_count
    FROM labor_staffing_rules
    WHERE id = 'default'
  `);
  const row = result.rows[0] as Record<string, unknown> | undefined;
  if (!row) return DEFAULT_RULES;
  return {
    serverCoverCutoff: Number(row.server_cover_cutoff),
    serverCoversEach: Number(row.server_covers_each),
    serverMinimum: Number(row.server_minimum),
    backServerThreshold: Number(row.back_server_threshold),
    backServerLow: Number(row.back_server_low),
    backServerHigh: Number(row.back_server_high),
    hostCount: Number(row.host_count),
  };
}

function readRange(query: Record<string, unknown>): { start: string; end: string } | null {
  const start = query.start;
  const end = query.end;
  if (!isIsoDate(start) || !isIsoDate(end) || start > end) return null;
  return { start, end };
}

function percent(part: number, whole: number): number | null {
  if (whole <= 0) return null;
  return round(part / whole, 4);
}

export async function dataCheck(start: string, end: string) {
  const punches = await db.execute(sql`
    SELECT
      COALESCE(NULLIF(j.area, ''), 'Admin/Other') AS area,
      count(*)::int AS punches,
      count(*) FILTER (
        WHERE EXISTS (
          SELECT 1 FROM labor_scheduled_shifts s
          WHERE s.guid = t.matched_shift_guid AND s.deleted = false
        )
      )::int AS linked,
      count(*) FILTER (
        WHERE t.match_method = 'time'
          AND EXISTS (
            SELECT 1 FROM labor_scheduled_shifts s
            WHERE s.guid = t.matched_shift_guid AND s.deleted = false
          )
      )::int AS matched_by_time,
      count(*) FILTER (
        WHERE CASE
          WHEN upper(COALESCE(j.wage_frequency, '')) = 'SALARY'
            THEN COALESCE(o.wage, j.default_wage, t.effective_wage) IS NULL
          ELSE t.effective_wage IS NULL
        END
      )::int AS missing_wage
    FROM labor_time_entries t
    LEFT JOIN labor_jobs j ON j.guid = t.job_guid
    LEFT JOIN labor_wage_overrides o
      ON o.employee_guid = t.employee_guid
     AND o.job_guid = t.job_guid
     AND o.deleted = false
    WHERE t.deleted = false
      AND COALESCE(j.area, '') <> 'Exclude'
      AND NOT EXISTS (
        SELECT 1 FROM labor_employees ex
        WHERE ex.guid = t.employee_guid AND ex.excluded = true
      )
      AND t.business_date >= ${start}::date
      AND t.business_date <= ${end}::date
    GROUP BY 1
  `);
  const unmatchedShifts = await db.execute(sql`
    SELECT COALESCE(NULLIF(j.area, ''), 'Admin/Other') AS area, count(*)::int AS shifts
    FROM labor_scheduled_shifts s
    LEFT JOIN labor_jobs j ON j.guid = s.job_guid
    WHERE s.deleted = false
      AND COALESCE(j.area, '') <> 'Exclude'
      AND NOT EXISTS (
        SELECT 1 FROM labor_employees ex
        WHERE ex.guid = s.employee_guid AND ex.excluded = true
      )
      AND s.local_date >= ${start}::date
      AND s.local_date <= ${end}::date
      AND NOT EXISTS (
        SELECT 1 FROM labor_time_entries t
        WHERE t.deleted = false AND t.matched_shift_guid = s.guid
      )
    GROUP BY 1
  `);
  const byArea = new Map<string, { punches: number; linked: number; matchedByTime: number; missingWage: number; shiftsWithoutPunch: number }>();
  for (const area of LABOR_AREAS) {
    if (area === "Exclude") continue;
    byArea.set(area, { punches: 0, linked: 0, matchedByTime: 0, missingWage: 0, shiftsWithoutPunch: 0 });
  }
  for (const row of punches.rows as Record<string, unknown>[]) {
    const area = String(row.area || "Admin/Other");
    if (area === "Exclude") continue;
    const current = byArea.get(area) || { punches: 0, linked: 0, matchedByTime: 0, missingWage: 0, shiftsWithoutPunch: 0 };
    current.punches = Number(row.punches) || 0;
    current.linked = Number(row.linked) || 0;
    current.matchedByTime = Number(row.matched_by_time) || 0;
    current.missingWage = Number(row.missing_wage) || 0;
    byArea.set(area, current);
  }
  for (const row of unmatchedShifts.rows as Record<string, unknown>[]) {
    const area = String(row.area || "Admin/Other");
    if (area === "Exclude") continue;
    const current = byArea.get(area) || { punches: 0, linked: 0, matchedByTime: 0, missingWage: 0, shiftsWithoutPunch: 0 };
    current.shiftsWithoutPunch = Number(row.shifts) || 0;
    byArea.set(area, current);
  }
  const departments = [...byArea.entries()].map(([area, row]) => ({
    area,
    ...row,
    linkedPercent: percent(row.linked, row.punches),
  }));
  const total = departments.reduce(
    (sum, row) => ({
      punches: sum.punches + row.punches,
      linked: sum.linked + row.linked,
      matchedByTime: sum.matchedByTime + row.matchedByTime,
      missingWage: sum.missingWage + row.missingWage,
      shiftsWithoutPunch: sum.shiftsWithoutPunch + row.shiftsWithoutPunch,
    }),
    { punches: 0, linked: 0, matchedByTime: 0, missingWage: 0, shiftsWithoutPunch: 0 },
  );
  const mapped = await db.execute(sql`
    SELECT revenue_center_guid
    FROM labor_area_revenue_centers
    WHERE area = 'Front of House'
  `);
  const centerIds = (mapped.rows as { revenue_center_guid?: string }[])
    .map((row) => String(row.revenue_center_guid || ""))
    .filter(Boolean);
  let jsChecks: { mapped: boolean; checks: number; checksWithGuests: number; percent: number | null } = {
    mapped: false,
    checks: 0,
    checksWithGuests: 0,
    percent: null,
  };
  if (centerIds.length > 0) {
    const list = sql.join(centerIds.map((guid) => sql`${guid}`), sql`, `);
    const guests = await db.execute(sql`
      SELECT
        COALESCE(sum(check_count), 0)::int AS checks,
        COALESCE(sum(checks_with_guests), 0)::int AS checks_with_guests
      FROM daily_covers
      WHERE deleted = false
        AND business_date >= ${start}::date
        AND business_date <= ${end}::date
        AND revenue_center_guid IN (${list})
    `);
    const row = guests.rows[0] as { checks?: number; checks_with_guests?: number };
    const checks = Number(row?.checks) || 0;
    const checksWithGuests = Number(row?.checks_with_guests) || 0;
    jsChecks = { mapped: true, checks, checksWithGuests, percent: percent(checksWithGuests, checks) };
  }
  const salaried = await db.execute(sql`
    SELECT title, location
    FROM labor_jobs
    WHERE deleted = false AND upper(COALESCE(wage_frequency, '')) = 'SALARY'
    ORDER BY location, title
  `);
  const overrideCount = await db.execute(sql`
    SELECT count(*)::int AS n
    FROM labor_wage_overrides o
    JOIN labor_jobs j ON j.guid = o.job_guid
    WHERE o.deleted = false
      AND j.deleted = false
      AND upper(COALESCE(j.wage_frequency, '')) = 'SALARY'
  `);
  const admin = await db.execute(sql`
    SELECT title, location
    FROM labor_jobs
    WHERE deleted = false AND area = 'Admin/Other'
    ORDER BY location, title
  `);
  return {
    start,
    end,
    departments,
    total: { ...total, linkedPercent: percent(total.linked, total.punches) },
    jsChecks,
    salariedJobs: salaried.rows,
    salariedJobCount: salaried.rows.length,
    salariedOverrideCount: Number((overrideCount.rows[0] as { n?: number })?.n) || 0,
    adminJobs: admin.rows,
  };
}

type WorkRow = {
  area: string;
  business_date: string;
  regular_hours: unknown;
  overtime_hours: unknown;
  wage_amount: unknown;
  salaried: unknown;
};

type ShiftRow = {
  area: string;
  local_date: string;
  scheduled_hours: unknown;
};

type SaleRow = {
  date: string;
  revenue_center_guid: string;
  net_sales: unknown;
};

type Bucket = {
  scheduled: number;
  actual: number;
  overtime: number;
  labor: number;
  rated: number;
  punches: number;
  estimated: boolean;
  sales: number | null;
};

function blankBucket(): Bucket {
  return { scheduled: 0, actual: 0, overtime: 0, labor: 0, rated: 0, punches: 0, estimated: false, sales: null };
}

export async function departmentReport(start: string, end: string, group: Group) {
  const worked = await db.execute(sql`
    SELECT
      COALESCE(NULLIF(j.area, ''), 'Admin/Other') AS area,
      t.business_date::text AS business_date,
      COALESCE(t.regular_hours, 0) AS regular_hours,
      COALESCE(t.overtime_hours, 0) AS overtime_hours,
      CASE
        WHEN upper(COALESCE(j.wage_frequency, '')) = 'SALARY'
          THEN COALESCE(o.wage, j.default_wage, t.effective_wage)
        ELSE t.effective_wage
      END AS wage_amount,
      upper(COALESCE(j.wage_frequency, '')) = 'SALARY' AS salaried
    FROM labor_time_entries t
    LEFT JOIN labor_jobs j ON j.guid = t.job_guid
    LEFT JOIN labor_wage_overrides o
      ON o.employee_guid = t.employee_guid
     AND o.job_guid = t.job_guid
     AND o.deleted = false
    WHERE t.deleted = false
      AND COALESCE(j.area, '') <> 'Exclude'
      AND NOT EXISTS (
        SELECT 1 FROM labor_employees ex
        WHERE ex.guid = t.employee_guid AND ex.excluded = true
      )
      AND t.business_date >= ${start}::date
      AND t.business_date <= ${end}::date
  `);
  const shifts = await db.execute(sql`
    SELECT
      COALESCE(NULLIF(j.area, ''), 'Admin/Other') AS area,
      s.local_date::text AS local_date,
      EXTRACT(EPOCH FROM (s.ends_at - s.starts_at)) / 3600.0 AS scheduled_hours
    FROM labor_scheduled_shifts s
    LEFT JOIN labor_jobs j ON j.guid = s.job_guid
    WHERE s.deleted = false
      AND COALESCE(j.area, '') <> 'Exclude'
      AND NOT EXISTS (
        SELECT 1 FROM labor_employees ex
        WHERE ex.guid = s.employee_guid AND ex.excluded = true
      )
      AND s.local_date >= ${start}::date
      AND s.local_date <= ${end}::date
      AND s.starts_at IS NOT NULL
      AND s.ends_at IS NOT NULL
      AND s.ends_at >= s.starts_at
  `);
  const sales = await db.execute(sql`
    SELECT date::text AS date, revenue_center_guid, net_sales
    FROM rcc_daily_revenue_by_center
    WHERE source = 'toast'
      AND date >= ${start}::date
      AND date <= ${end}::date
  `);
  const mappings = await db.execute(sql`
    SELECT area, revenue_center_guid FROM labor_area_revenue_centers
  `);
  const areasForCenter = new Map<string, string[]>();
  const mappedCenters = new Set<string>();
  for (const row of mappings.rows as { area?: string; revenue_center_guid?: string }[]) {
    const guid = String(row.revenue_center_guid || "");
    const area = String(row.area || "");
    if (!guid || !area || area === "Exclude") continue;
    mappedCenters.add(guid);
    const list = areasForCenter.get(guid) || [];
    list.push(area);
    areasForCenter.set(guid, list);
  }
  const buckets = new Map<string, Map<string, Bucket>>();
  const take = (period: string, area: string) => {
    let periodBuckets = buckets.get(period);
    if (!periodBuckets) {
      periodBuckets = new Map();
      buckets.set(period, periodBuckets);
    }
    let bucket = periodBuckets.get(area);
    if (!bucket) {
      bucket = blankBucket();
      periodBuckets.set(area, bucket);
    }
    return bucket;
  };
  for (const row of worked.rows as WorkRow[]) {
    const period = periodOf(isoDate(row.business_date), group, start);
    const regular = asNumber(row.regular_hours) || 0;
    const overtime = asNumber(row.overtime_hours) || 0;
    const amount = asNumber(row.wage_amount);
    const salaried = row.salaried === true || String(row.salaried) === "true" || String(row.salaried) === "t";
    const { rate, estimated } = hourlyRate(salaried, amount);
    for (const area of [String(row.area || "Admin/Other"), "Company"]) {
      const bucket = take(period, area);
      bucket.punches += 1;
      bucket.actual += regular + overtime;
      bucket.overtime += overtime;
      if (rate != null) {
        bucket.labor += laborCost(regular, overtime, rate);
        bucket.rated += 1;
        if (estimated) bucket.estimated = true;
      }
    }
  }
  for (const row of shifts.rows as ShiftRow[]) {
    const hours = asNumber(row.scheduled_hours) || 0;
    const period = periodOf(isoDate(row.local_date), group, start);
    for (const area of [String(row.area || "Admin/Other"), "Company"]) {
      take(period, area).scheduled += hours;
    }
  }
  for (const row of sales.rows as SaleRow[]) {
    const guid = String(row.revenue_center_guid || "");
    if (!mappedCenters.has(guid)) continue;
    const amount = asNumber(row.net_sales) || 0;
    const period = periodOf(isoDate(row.date), group, start);
    const company = take(period, "Company");
    company.sales = (company.sales || 0) + amount;
    for (const area of areasForCenter.get(guid) || []) {
      const bucket = take(period, area);
      bucket.sales = (bucket.sales || 0) + amount;
    }
  }
  if (group === "range" && buckets.size === 0) buckets.set(start, new Map());
  const knownAreas = new Set<string>(LABOR_AREAS);
  for (const periodBuckets of buckets.values()) {
    for (const area of periodBuckets.keys()) {
      if (area !== "Company") knownAreas.add(area);
    }
  }
  const areaOrder = [...LABOR_AREAS, ...[...knownAreas].filter((area) => !LABOR_AREAS.includes(area as (typeof LABOR_AREAS)[number]))].filter((area) => area !== "Exclude");
  const periods = [...buckets.keys()].sort();
  const rows = [];
  for (const period of periods) {
    const periodBuckets = buckets.get(period) || new Map<string, Bucket>();
    for (const area of [...areaOrder, "Company"]) {
      const bucket = periodBuckets.get(area) || blankBucket();
      const labor = bucket.punches === 0 ? 0 : bucket.rated === 0 ? null : round(bucket.labor);
      const salesAmount = bucket.sales == null ? null : round(bucket.sales);
      const actual = round(bucket.actual);
      rows.push({
        period: group === "range" ? null : period,
        area,
        scheduledHours: round(bucket.scheduled),
        actualHours: actual,
        differenceHours: round(actual - bucket.scheduled),
        overtimeHours: round(bucket.overtime),
        laborDollars: labor,
        laborEstimated: bucket.estimated,
        sales: salesAmount,
        laborPercent: labor != null && salesAmount != null && salesAmount > 0 ? round(labor / salesAmount, 4) : null,
        salesPerLaborHour: salesAmount != null && actual > 0 ? round(salesAmount / actual) : null,
      });
    }
  }
  return { start, end, group, rows };
}

export async function employeeReport(start: string, end: string) {
  const punches = await db.execute(sql`
    SELECT
      t.employee_guid,
      date_trunc('week', t.business_date)::date::text AS week_start,
      COALESCE(sum(COALESCE(t.regular_hours, 0) + COALESCE(t.overtime_hours, 0)), 0) AS worked_hours,
      COALESCE(sum(COALESCE(t.overtime_hours, 0)), 0) AS overtime_hours,
      array_remove(array_agg(DISTINCT COALESCE(NULLIF(j.area, ''), 'Admin/Other')), NULL) AS areas
    FROM labor_time_entries t
    LEFT JOIN labor_jobs j ON j.guid = t.job_guid
    WHERE t.deleted = false
      AND COALESCE(j.area, '') <> 'Exclude'
      AND NOT EXISTS (
        SELECT 1 FROM labor_employees ex
        WHERE ex.guid = t.employee_guid AND ex.excluded = true
      )
      AND t.employee_guid IS NOT NULL
      AND t.business_date >= ${start}::date
      AND t.business_date <= ${end}::date
    GROUP BY t.employee_guid, date_trunc('week', t.business_date)
  `);
  const shifts = await db.execute(sql`
    SELECT
      s.employee_guid,
      date_trunc('week', s.local_date)::date::text AS week_start,
      COALESCE(sum(EXTRACT(EPOCH FROM (s.ends_at - s.starts_at)) / 3600.0) FILTER (
        WHERE s.starts_at IS NOT NULL AND s.ends_at IS NOT NULL AND s.ends_at >= s.starts_at
      ), 0) AS scheduled_hours,
      count(*)::int AS shifts,
      array_remove(array_agg(DISTINCT COALESCE(NULLIF(j.area, ''), 'Admin/Other')), NULL) AS areas
    FROM labor_scheduled_shifts s
    LEFT JOIN labor_jobs j ON j.guid = s.job_guid
    WHERE s.deleted = false
      AND COALESCE(j.area, '') <> 'Exclude'
      AND NOT EXISTS (
        SELECT 1 FROM labor_employees ex
        WHERE ex.guid = s.employee_guid AND ex.excluded = true
      )
      AND s.employee_guid IS NOT NULL
      AND s.local_date >= ${start}::date
      AND s.local_date <= ${end}::date
    GROUP BY s.employee_guid, date_trunc('week', s.local_date)
  `);
  const people = await db.execute(sql`
    SELECT guid, name, location FROM labor_employees
  `);
  const names = new Map<string, { name: string; location: string }>();
  for (const row of people.rows as { guid?: string; name?: string; location?: string }[]) {
    if (row.guid) names.set(String(row.guid), { name: String(row.name || "Unnamed employee"), location: String(row.location || "") });
  }
  const rows = new Map<string, {
    employeeGuid: string;
    name: string;
    location: string;
    weekStart: string;
    scheduledHours: number;
    workedHours: number;
    overtimeHours: number;
    shifts: number;
    departments: Set<string>;
  }>();
  const keyOf = (guid: string, week: string) => `${guid}|${week}`;
  const take = (guid: string, week: string) => {
    const key = keyOf(guid, week);
    let row = rows.get(key);
    if (!row) {
      const person = names.get(guid);
      row = {
        employeeGuid: guid,
        name: person?.name || "Unnamed employee",
        location: person?.location || "",
        weekStart: isoDate(week),
        scheduledHours: 0,
        workedHours: 0,
        overtimeHours: 0,
        shifts: 0,
        departments: new Set<string>(),
      };
      rows.set(key, row);
    }
    return row;
  };
  for (const row of punches.rows as Record<string, unknown>[]) {
    const item = take(String(row.employee_guid), String(row.week_start));
    item.workedHours = asNumber(row.worked_hours) || 0;
    item.overtimeHours = asNumber(row.overtime_hours) || 0;
    for (const area of textList(row.areas)) item.departments.add(area);
  }
  for (const row of shifts.rows as Record<string, unknown>[]) {
    const item = take(String(row.employee_guid), String(row.week_start));
    item.scheduledHours = asNumber(row.scheduled_hours) || 0;
    item.shifts = Number(row.shifts) || 0;
    for (const area of textList(row.areas)) item.departments.add(area);
  }
  return {
    start,
    end,
    rows: [...rows.values()]
      .map((row) => ({
        employeeGuid: row.employeeGuid,
        name: row.name,
        location: row.location,
        weekStart: row.weekStart,
        scheduledHours: round(row.scheduledHours),
        workedHours: round(row.workedHours),
        overtimeHours: round(row.overtimeHours),
        shifts: row.shifts,
        departments: [...row.departments].sort().join(", "),
      }))
      .sort((a, b) => a.name.localeCompare(b.name) || a.weekStart.localeCompare(b.weekStart)),
  };
}

export async function dinnerReport(start: string, end: string) {
  const rules = await readRules();
  const mapped = await db.execute(sql`
    SELECT DISTINCT revenue_center_guid
    FROM labor_area_revenue_centers
    WHERE area = 'Front of House'
  `);
  const centerIds = (mapped.rows as { revenue_center_guid?: string }[])
    .map((row) => String(row.revenue_center_guid || ""))
    .filter(Boolean);
  if (centerIds.length === 0) {
    return {
      start,
      end,
      mapped: false,
      message: "Map a revenue center to Front of House. J's Dinner uses that center's dinner covers and dinner sales.",
      rows: [],
    };
  }
  const list = sql.join(centerIds.map((guid) => sql`${guid}`), sql`, `);
  const covers = await db.execute(sql`
    SELECT business_date::text AS business_date,
           COALESCE(sum(guest_count), 0)::int AS guests,
           COALESCE(sum(net_sales), 0) AS sales
    FROM daily_covers
    WHERE deleted = false
      AND daypart = 'Dinner'
      AND business_date >= ${start}::date
      AND business_date <= ${end}::date
      AND revenue_center_guid IN (${list})
    GROUP BY business_date
  `);
  const punches = await db.execute(sql`
    SELECT
      t.business_date::text AS business_date,
      t.employee_guid,
      COALESCE(e.name, 'Unnamed employee') AS name,
      COALESCE(NULLIF(j.role, ''), 'Other') AS role,
      COALESCE(t.regular_hours, 0) AS regular_hours,
      COALESCE(t.overtime_hours, 0) AS overtime_hours,
      CASE
        WHEN upper(COALESCE(j.wage_frequency, '')) = 'SALARY'
          THEN COALESCE(o.wage, j.default_wage, t.effective_wage)
        ELSE t.effective_wage
      END AS wage_amount,
      upper(COALESCE(j.wage_frequency, '')) = 'SALARY' AS salaried
    FROM labor_time_entries t
    JOIN labor_jobs j ON j.guid = t.job_guid
    LEFT JOIN labor_employees e ON e.guid = t.employee_guid
    LEFT JOIN labor_wage_overrides o
      ON o.employee_guid = t.employee_guid
     AND o.job_guid = t.job_guid
     AND o.deleted = false
    WHERE t.deleted = false
      AND j.area = 'Front of House'
      AND COALESCE(e.excluded, false) = false
      AND t.in_at IS NOT NULL
      AND EXTRACT(HOUR FROM (t.in_at AT TIME ZONE 'America/New_York')) >= 15
      AND t.business_date >= ${start}::date
      AND t.business_date <= ${end}::date
  `);
  const nights = new Map<string, {
    guests: number;
    sales: number;
    punches: Record<string, unknown>[];
  }>();
  for (const row of covers.rows as Record<string, unknown>[]) {
    const date = isoDate(row.business_date);
    nights.set(date, { guests: Number(row.guests) || 0, sales: asNumber(row.sales) || 0, punches: [] });
  }
  for (const row of punches.rows as Record<string, unknown>[]) {
    const date = isoDate(row.business_date);
    const night = nights.get(date) || { guests: 0, sales: 0, punches: [] };
    night.punches.push(row);
    nights.set(date, night);
  }
  const rows = [];
  for (const [date, night] of [...nights.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    if (night.guests === 0 && night.punches.length === 0) continue;
    const names: Record<string, Map<string, string>> = {
      Server: new Map(),
      "Back Server": new Map(),
      Host: new Map(),
    };
    let labor = 0;
    let rated = 0;
    let estimated = false;
    for (const punch of night.punches) {
      const role = String(punch.role || "Other");
      const guid = String(punch.employee_guid || "");
      if (names[role] && guid) names[role].set(guid, String(punch.name || "Unnamed employee"));
      const salaried = punch.salaried === true || String(punch.salaried) === "true" || String(punch.salaried) === "t";
      const { rate, estimated: punchEstimated } = hourlyRate(salaried, asNumber(punch.wage_amount));
      if (rate == null) continue;
      labor += laborCost(asNumber(punch.regular_hours) || 0, asNumber(punch.overtime_hours) || 0, rate);
      rated += 1;
      if (punchEstimated) estimated = true;
    }
    const servers = [...names.Server.values()].sort();
    const backServers = [...names["Back Server"].values()].sort();
    const hosts = [...names.Host.values()].sort();
    const recommended = recommendStaff(night.guests, rules);
    const coversPerServer = servers.length > 0 ? round(night.guests / servers.length, 2) : null;
    const laborDollars = night.punches.length === 0 ? 0 : rated === 0 ? null : round(labor);
    const sales = round(night.sales);
    const highlight = (coversPerServer != null && coversPerServer > 16)
      || servers.length < recommended.servers
      || backServers.length < recommended.backServers
      || hosts.length < recommended.hosts;
    rows.push({
      date,
      covers: night.guests,
      servers,
      backServers,
      hosts,
      coversPerServer,
      laborDollars,
      laborEstimated: estimated,
      sales,
      laborPercent: laborDollars != null && sales > 0 ? round(laborDollars / sales, 4) : null,
      recommendedServers: recommended.servers,
      recommendedBackServers: recommended.backServers,
      recommendedHosts: recommended.hosts,
      serverDiff: servers.length - recommended.servers,
      backServerDiff: backServers.length - recommended.backServers,
      hostDiff: hosts.length - recommended.hosts,
      highlight,
    });
  }
  return { start, end, mapped: true, message: null, rows };
}

function isRules(body: Record<string, unknown>): body is Rules {
  const keys: (keyof Rules)[] = [
    "serverCoverCutoff",
    "serverCoversEach",
    "serverMinimum",
    "backServerThreshold",
    "backServerLow",
    "backServerHigh",
    "hostCount",
  ];
  return keys.every((key) => Number.isInteger(body[key]) && Number(body[key]) >= 0)
    && Number(body.serverCoversEach) >= 1
    && Number(body.serverMinimum) >= 1;
}

export function registerLaborReportRoutes(router: Router) {
  const isAdmin = requirePlatformRole(["super_admin"]);

  router.get("/labor/reports/data-check", isAdmin, async (req, res) => {
    try {
      const range = readRange(req.query as Record<string, unknown>);
      if (!range) {
        res.status(400).json({ message: "Choose a start and end date." });
        return;
      }
      res.json(await dataCheck(range.start, range.end));
    } catch (error) {
      console.error("[Labor] data check:", messageOf(error));
      res.status(500).json({ message: "The data check could not be read." });
    }
  });

  router.get("/labor/reports/departments", isAdmin, async (req, res) => {
    try {
      const range = readRange(req.query as Record<string, unknown>);
      const group = req.query.group;
      if (!range || (group !== "range" && group !== "day" && group !== "week")) {
        res.status(400).json({ message: "Choose a date range and a view." });
        return;
      }
      res.json(await departmentReport(range.start, range.end, group));
    } catch (error) {
      console.error("[Labor] departments:", messageOf(error));
      res.status(500).json({ message: "The department report could not be read." });
    }
  });

  router.get("/labor/reports/employees", isAdmin, async (req, res) => {
    try {
      const range = readRange(req.query as Record<string, unknown>);
      if (!range) {
        res.status(400).json({ message: "Choose a start and end date." });
        return;
      }
      res.json(await employeeReport(range.start, range.end));
    } catch (error) {
      console.error("[Labor] employees:", messageOf(error));
      res.status(500).json({ message: "The employee report could not be read." });
    }
  });

  router.get("/labor/reports/dinner", isAdmin, async (req, res) => {
    try {
      const range = readRange(req.query as Record<string, unknown>);
      if (!range) {
        res.status(400).json({ message: "Choose a start and end date." });
        return;
      }
      res.json(await dinnerReport(range.start, range.end));
    } catch (error) {
      console.error("[Labor] dinner:", messageOf(error));
      res.status(500).json({ message: "The dinner report could not be read." });
    }
  });

  router.get("/labor/staffing-rules", isAdmin, async (_req, res) => {
    try {
      res.json(await readRules());
    } catch (error) {
      console.error("[Labor] staffing rules:", messageOf(error));
      res.status(500).json({ message: "The staffing rules could not be read." });
    }
  });

  router.put("/labor/staffing-rules", isAdmin, async (req, res) => {
    try {
      const body = req.body || {};
      if (!isRules(body)) {
        res.status(400).json({ message: "Enter whole numbers. Servers above the cutoff use a divisor of at least 1." });
        return;
      }
      await ensureRules();
      await db.execute(sql`
        UPDATE labor_staffing_rules
        SET server_cover_cutoff = ${body.serverCoverCutoff},
            server_covers_each = ${body.serverCoversEach},
            server_minimum = ${body.serverMinimum},
            back_server_threshold = ${body.backServerThreshold},
            back_server_low = ${body.backServerLow},
            back_server_high = ${body.backServerHigh},
            host_count = ${body.hostCount},
            updated_at = now()
        WHERE id = 'default'
      `);
      res.json(await readRules());
    } catch (error) {
      console.error("[Labor] save staffing rules:", messageOf(error));
      res.status(500).json({ message: "The staffing rules were not saved." });
    }
  });
}
