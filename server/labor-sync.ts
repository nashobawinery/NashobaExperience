import { randomUUID } from "crypto";
import { Router } from "express";
import { sql } from "drizzle-orm";
import { db } from "./db";
import { requirePlatformRole } from "./platformAuth";
import { getOrdersByBusinessDate, getRestaurants, toastApiRequest } from "./reactivation/toast-api";

export const LABOR_AREAS = [
  "Front of House",
  "Kitchen",
  "Retail & Knoll Operations",
  "Events & Functions",
  "Production",
  "Orchard",
  "Admin/Other",
  "Exclude",
] as const;

const MANUAL_AREAS: { area: Area; titles: string[] }[] = [
  { area: "Exclude", titles: ["Fake Employee J's Evening Function", "Fake Employee J's Function Lunch", "Fake Employee Retail", "Tip Allocater - Do Not Use for Time"] },
  { area: "Front of House", titles: ["Server Lead", "Training - New Hire J's"] },
  { area: "Orchard", titles: ["PYO Shack"] },
  { area: "Retail & Knoll Operations", titles: ["Check In Lead", "Winery Info", "Terrace Bar", "Terrace Bar Lead"] },
  { area: "Events & Functions", titles: ["Events", "Bev Expo Lead", "WInery - VN Food Service SS", "Winery - VN Kitchen Lead", "Winery VN Server", "Winery VNBev Expeditor"] },
  { area: "Admin/Other", titles: ["Administrator"] },
];
export const LABOR_ROLES = [
  "Server",
  "Back Server",
  "Host",
  "Manager",
  "Lead/Supervisor",
  "Chef/Cook",
  "Prep/Dish",
  "Tasting/Retail Associate",
  "Production Staff",
  "Orchard Crew",
  "Other",
] as const;

const RETIRED_AREAS = ["J's FOH", "J's BOH", "Tasting", "Other"];
const RETIRED_ROLES = ["Chef"];

type Area = (typeof LABOR_AREAS)[number];
type Role = (typeof LABOR_ROLES)[number];
type RunKind = "nightly" | "backfill" | "covers";

type Restaurant = { guid: string; location: string };
type Counts = Record<string, number>;

const DAY_PAUSE_MS = 1000;
const WEEK_PAUSE_MS = 1000;

let ready: Promise<void> | null = null;
let current: RunKind | null = null;

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function easternToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
}

function addDays(iso: string, days: number): string {
  const [year, month, day] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function addMonths(iso: string, months: number): string {
  const [year, month, day] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1 + months, day));
  return date.toISOString().slice(0, 10);
}

function offsetFor(iso: string): string {
  const probe = new Date(`${iso}T16:00:00.000Z`);
  const formatted = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    hour: "2-digit",
    hourCycle: "h23",
    timeZoneName: "shortOffset",
  }).format(probe);
  const match = formatted.match(/GMT([+-])(\d{1,2})(?::(\d{2}))?/);
  if (!match) return "-0500";
  return `${match[1]}${match[2].padStart(2, "0")}${(match[3] || "00").padStart(2, "0")}`;
}

function toastStamp(iso: string): string {
  return `${iso}T00:00:00.000${offsetFor(iso)}`;
}

function eachDay(start: string, end: string): string[] {
  const days: string[] = [];
  let cursor = start;
  while (cursor <= end && days.length < 400) {
    days.push(cursor);
    cursor = addDays(cursor, 1);
  }
  return days;
}

function eachWeek(start: string, end: string): { start: string; end: string }[] {
  const weeks: { start: string; end: string }[] = [];
  let cursor = start;
  while (cursor <= end && weeks.length < 60) {
    const last = addDays(cursor, 6);
    weeks.push({ start: cursor, end: last < end ? last : end });
    cursor = addDays(last, 1);
  }
  return weeks;
}

function asList(value: unknown): any[] {
  if (Array.isArray(value)) return value;
  throw new Error("Toast returned an unexpected list.");
}

function money(value: unknown): number | null {
  if (value == null || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function parseToastTime(value: unknown): string | null {
  if (!value) return null;
  const text = String(value).trim().replace(/([+-]\d{2})(\d{2})$/, "$1:$2");
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

function easternDate(value: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(date);
}

function businessIso(entry: { businessDate?: unknown; inDate?: unknown }): string | null {
  const raw = String(entry.businessDate || "");
  if (/^\d{8}$/.test(raw)) return `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`;
  return easternDate(parseToastTime(entry.inDate));
}

function cleanTitle(value: unknown): string {
  return String(value || "").trim().replace(/\s+/g, " ");
}

function personName(employee: { chosenName?: unknown; firstName?: unknown; lastName?: unknown }): string {
  const first = String(employee.chosenName || employee.firstName || "").trim();
  const last = String(employee.lastName || "").trim();
  return [first, last].filter(Boolean).join(" ") || "Unnamed employee";
}

function payrollNumber(employee: { externalEmployeeId?: unknown; externalId?: unknown }): string {
  for (const value of [employee.externalEmployeeId, employee.externalId]) {
    const text = String(value ?? "").trim();
    if (/^\d+$/.test(text)) return text;
  }
  return "";
}

export function inferArea(title: string, location = ""): Area {
  const text = title.toLowerCase();
  const place = `${location} ${title}`.toLowerCase();
  if (/knoll/.test(place)) return "Retail & Knoll Operations";
  if (/j['’]?s/.test(text) && /server|host|busser|back\s*server|\bbus\b|\bbuss/.test(text)) return "Front of House";
  if (/j['’]?s/.test(text) && /chef|cook|prep|dish|kitchen/.test(text)) return "Kitchen";
  if (/tasting|\bpav\b|retail|\bshop\b/.test(text)) return "Retail & Knoll Operations";
  if (/production|cellar|distill|brew/.test(text)) return "Production";
  if (/orchard/.test(text)) return "Orchard";
  return "Admin/Other";
}

export function inferRole(title: string): Role {
  const text = title.toLowerCase();
  if (/back\s*server|busser|\bbuss/.test(text)) return "Back Server";
  if (/\bhost/.test(text)) return "Host";
  if (/lead|supervisor/.test(text)) return "Lead/Supervisor";
  if (/\bmanager\b|\bmod\b|\bagm\b|\bgm\b/.test(text)) return "Manager";
  if (/prep|dish/.test(text)) return "Prep/Dish";
  if (/chef|\bcook\b/.test(text)) return "Chef/Cook";
  if (/tasting|\bpav\b|retail|\bshop\b/.test(text)) return "Tasting/Retail Associate";
  if (/production|cellar|distill|brew/.test(text)) return "Production Staff";
  if (/orchard/.test(text)) return "Orchard Crew";
  if (/\bserver\b|bartender/.test(text)) return "Server";
  return "Other";
}

function isArea(value: unknown): value is Area {
  return LABOR_AREAS.includes(value as Area);
}

function isRole(value: unknown): value is Role {
  return LABOR_ROLES.includes(value as Role);
}

function messageOf(error: unknown): string {
  const message = error instanceof Error ? error.message : "Labor sync failed";
  return message.replace(/\s+/g, " ").slice(0, 500);
}

async function applyManualAreas() {
  for (const group of MANUAL_AREAS) {
    const titles = sql.join(group.titles.map((title) => sql`${title}`), sql`, `);
    await db.execute(sql`
      UPDATE labor_jobs
      SET area = ${group.area}, area_locked = true, updated_at = now()
      WHERE deleted = false
        AND area_locked = false
        AND title IN (${titles})
    `);
  }
}

const MATCH_WINDOW_MS = 2 * 60 * 60 * 1000;

function instant(value: unknown): number | null {
  if (value instanceof Date) return value.getTime();
  if (!value) return null;
  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date.getTime();
}

function dayText(value: unknown): string {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0, 10);
  return String(value || "").slice(0, 10);
}

export async function matchLaborShifts(options?: { start?: string; end?: string; clearTime?: boolean }): Promise<{ cleared: number; toast: number; time: number }> {
  await ensureLaborTables();
  const windowed = Boolean(options?.start && options?.end);
  let cleared = 0;
  let clearedIds: string[] = [];
  if (options?.clearTime && windowed) {
    const clearedRows = await db.execute(sql`
      UPDATE labor_time_entries AS t
      SET matched_shift_guid = NULL, match_method = NULL, updated_at = now()
      WHERE t.match_method = 'time'
        AND (
          (t.business_date >= ${options.start}::date AND t.business_date <= ${options.end}::date)
          OR EXISTS (
            SELECT 1 FROM labor_scheduled_shifts s
            WHERE s.guid = t.matched_shift_guid
              AND s.local_date >= ${options.start}::date
              AND s.local_date <= ${options.end}::date
          )
        )
      RETURNING t.guid
    `);
    cleared = clearedRows.rows.length;
    clearedIds = (clearedRows.rows as { guid?: string }[]).map((row) => String(row.guid || "")).filter(Boolean);
  }
  const punches = windowed
    ? await db.execute(clearedIds.length === 0
      ? sql`
        SELECT guid, employee_guid, job_guid, business_date::text AS business_date, in_at, shift_reference
        FROM labor_time_entries
        WHERE deleted = false
          AND employee_guid IS NOT NULL
          AND match_method IS NULL
          AND business_date >= ${options!.start}::date
          AND business_date <= ${options!.end}::date
      `
      : sql`
        SELECT guid, employee_guid, job_guid, business_date::text AS business_date, in_at, shift_reference
        FROM labor_time_entries
        WHERE deleted = false
          AND employee_guid IS NOT NULL
          AND match_method IS NULL
          AND (
            (business_date >= ${options!.start}::date AND business_date <= ${options!.end}::date)
            OR guid IN (${sql.join(clearedIds.map((guid) => sql`${guid}`), sql`, `)})
          )
      `)
    : await db.execute(sql`
        SELECT guid, employee_guid, job_guid, business_date::text AS business_date, in_at, shift_reference
        FROM labor_time_entries
        WHERE deleted = false
          AND employee_guid IS NOT NULL
          AND match_method IS NULL
      `);
  const shiftRows = await db.execute(sql`
    SELECT guid, employee_guid, job_guid, local_date::text AS local_date, starts_at
    FROM labor_scheduled_shifts
    WHERE deleted = false
      AND employee_guid IS NOT NULL
      AND starts_at IS NOT NULL
  `);
  const held = await db.execute(sql`
    SELECT matched_shift_guid
    FROM labor_time_entries
    WHERE deleted = false
      AND match_method IS NOT NULL
      AND matched_shift_guid IS NOT NULL
  `);
  type ShiftRow = { guid: string; employee: string; job: string; localDate: string; startsAt: number };
  const shiftByGuid = new Map<string, ShiftRow>();
  const byEmployeeDate = new Map<string, ShiftRow[]>();
  for (const row of shiftRows.rows as Record<string, unknown>[]) {
    const startsAt = instant(row.starts_at);
    const employee = String(row.employee_guid || "");
    const localDate = dayText(row.local_date);
    if (!employee || !startsAt || !localDate) continue;
    const shift = { guid: String(row.guid), employee, job: String(row.job_guid || ""), localDate, startsAt };
    shiftByGuid.set(shift.guid, shift);
    const key = `${employee}|${localDate}`;
    const list = byEmployeeDate.get(key) || [];
    list.push(shift);
    byEmployeeDate.set(key, list);
  }
  const takenShifts = new Set<string>();
  for (const row of held.rows as { matched_shift_guid?: string }[]) {
    if (row.matched_shift_guid) takenShifts.add(String(row.matched_shift_guid));
  }
  const takenPunches = new Set<string>();
  const updates: { guid: string; matched: string; method: "toast" | "time" }[] = [];
  type PunchRow = { guid: string; employee: string; job: string; inAt: number | null; shiftReference: string };
  const open: PunchRow[] = [];
  for (const row of punches.rows as Record<string, unknown>[]) {
    const punch = {
      guid: String(row.guid),
      employee: String(row.employee_guid || ""),
      job: String(row.job_guid || ""),
      inAt: instant(row.in_at),
      shiftReference: String(row.shift_reference || ""),
    };
    const shift = punch.shiftReference ? shiftByGuid.get(punch.shiftReference) : undefined;
    if (shift && shift.employee === punch.employee && !takenShifts.has(shift.guid)) {
      takenShifts.add(shift.guid);
      takenPunches.add(punch.guid);
      updates.push({ guid: punch.guid, matched: shift.guid, method: "toast" });
      continue;
    }
    open.push(punch);
  }
  const pairs: { punch: string; shift: string; sameJob: boolean; gap: number }[] = [];
  for (const punch of open) {
    if (!punch.inAt) continue;
    const eastern = easternDate(new Date(punch.inAt).toISOString());
    if (!eastern) continue;
    for (const shift of byEmployeeDate.get(`${punch.employee}|${eastern}`) || []) {
      if (takenShifts.has(shift.guid)) continue;
      const gap = Math.abs(punch.inAt - shift.startsAt);
      if (gap > MATCH_WINDOW_MS) continue;
      pairs.push({
        punch: punch.guid,
        shift: shift.guid,
        sameJob: Boolean(punch.job && shift.job && punch.job === shift.job),
        gap,
      });
    }
  }
  pairs.sort((a, b) => Number(b.sameJob) - Number(a.sameJob) || a.gap - b.gap || a.shift.localeCompare(b.shift));
  for (const pair of pairs) {
    if (takenPunches.has(pair.punch) || takenShifts.has(pair.shift)) continue;
    takenPunches.add(pair.punch);
    takenShifts.add(pair.shift);
    updates.push({ guid: pair.punch, matched: pair.shift, method: "time" });
  }
  const size = 200;
  for (let index = 0; index < updates.length; index += size) {
    const chunk = updates.slice(index, index + size);
    const values = sql.join(chunk.map((row) => sql`(${row.guid}, ${row.matched}, ${row.method})`), sql`, `);
    await db.execute(sql`
      UPDATE labor_time_entries AS t
      SET matched_shift_guid = v.matched, match_method = v.method, updated_at = now()
      FROM (VALUES ${values}) AS v(guid, matched, method)
      WHERE t.guid = v.guid
    `);
  }
  return {
    cleared,
    toast: updates.filter((row) => row.method === "toast").length,
    time: updates.filter((row) => row.method === "time").length,
  };
}

export function ensureLaborTables(): Promise<void> {
  if (!ready) {
    ready = createLaborTables().catch((error) => {
      ready = null;
      throw error;
    });
  }
  return ready;
}

async function createLaborTables(): Promise<void> {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS labor_jobs (
      guid varchar(64) PRIMARY KEY,
      restaurant_guid varchar(64) NOT NULL,
      location text NOT NULL,
      title text NOT NULL,
      default_wage numeric(12, 4),
      wage_frequency varchar(40),
      tipped boolean NOT NULL DEFAULT false,
      area varchar(40),
      role varchar(40),
      deleted boolean NOT NULL DEFAULT false,
      created_at timestamp NOT NULL DEFAULT now(),
      updated_at timestamp NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS labor_employees (
      guid varchar(64) PRIMARY KEY,
      restaurant_guid varchar(64) NOT NULL,
      location text NOT NULL,
      name text NOT NULL,
      payroll_number varchar(40) NOT NULL DEFAULT '',
      active boolean NOT NULL DEFAULT true,
      deleted boolean NOT NULL DEFAULT false,
      created_at timestamp NOT NULL DEFAULT now(),
      updated_at timestamp NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS labor_wage_overrides (
      employee_guid varchar(64) NOT NULL,
      job_guid varchar(64) NOT NULL,
      wage numeric(12, 4),
      deleted boolean NOT NULL DEFAULT false,
      created_at timestamp NOT NULL DEFAULT now(),
      updated_at timestamp NOT NULL DEFAULT now(),
      PRIMARY KEY (employee_guid, job_guid)
    )
  `);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS labor_scheduled_shifts (
      guid varchar(64) PRIMARY KEY,
      restaurant_guid varchar(64) NOT NULL,
      location text NOT NULL,
      employee_guid varchar(64),
      job_guid varchar(64),
      starts_at timestamptz,
      ends_at timestamptz,
      local_date date,
      deleted boolean NOT NULL DEFAULT false,
      created_at timestamp NOT NULL DEFAULT now(),
      updated_at timestamp NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS idx_labor_shifts_window
      ON labor_scheduled_shifts (restaurant_guid, local_date)
  `);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS labor_time_entries (
      guid varchar(64) PRIMARY KEY,
      restaurant_guid varchar(64) NOT NULL,
      location text NOT NULL,
      employee_guid varchar(64),
      job_guid varchar(64),
      shift_reference varchar(64),
      business_date date,
      in_at timestamptz,
      out_at timestamptz,
      regular_hours numeric(12, 4),
      overtime_hours numeric(12, 4),
      hourly_wage numeric(12, 4),
      effective_wage numeric(12, 4),
      declared_cash_tips numeric(12, 2),
      non_cash_tips numeric(12, 2),
      tips_withheld numeric(12, 2),
      cash_gratuity numeric(12, 2),
      non_cash_gratuity numeric(12, 2),
      non_cash_tips_rounding_loss numeric(12, 4),
      auto_clocked_out boolean NOT NULL DEFAULT false,
      deleted boolean NOT NULL DEFAULT false,
      created_at timestamp NOT NULL DEFAULT now(),
      updated_at timestamp NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`ALTER TABLE labor_jobs ADD COLUMN IF NOT EXISTS area_locked boolean NOT NULL DEFAULT false`);
  await db.execute(sql`ALTER TABLE labor_employees ADD COLUMN IF NOT EXISTS excluded boolean NOT NULL DEFAULT false`);
  await db.execute(sql`ALTER TABLE labor_employees ADD COLUMN IF NOT EXISTS excluded_locked boolean NOT NULL DEFAULT false`);
  await db.execute(sql`ALTER TABLE labor_time_entries ADD COLUMN IF NOT EXISTS matched_shift_guid varchar(64)`);
  await db.execute(sql`ALTER TABLE labor_time_entries ADD COLUMN IF NOT EXISTS match_method varchar(10)`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_labor_time_matched ON labor_time_entries (matched_shift_guid)`);
  await applyManualAreas();
  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS idx_labor_time_window
      ON labor_time_entries (restaurant_guid, business_date)
  `);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS daily_covers (
      business_date date NOT NULL,
      restaurant_guid varchar(64) NOT NULL,
      location text NOT NULL,
      revenue_center_guid varchar(64) NOT NULL DEFAULT '',
      revenue_center_name text NOT NULL,
      guest_count integer NOT NULL DEFAULT 0,
      check_count integer NOT NULL DEFAULT 0,
      deleted boolean NOT NULL DEFAULT false,
      created_at timestamp NOT NULL DEFAULT now(),
      updated_at timestamp NOT NULL DEFAULT now(),
      PRIMARY KEY (business_date, restaurant_guid, revenue_center_guid)
    )
  `);
  await db.execute(sql`ALTER TABLE daily_covers ADD COLUMN IF NOT EXISTS daypart varchar(10) NOT NULL DEFAULT ''`);
  await db.execute(sql`ALTER TABLE daily_covers ADD COLUMN IF NOT EXISTS checks_with_guests integer NOT NULL DEFAULT 0`);
  await db.execute(sql`ALTER TABLE daily_covers ADD COLUMN IF NOT EXISTS net_sales numeric(14, 2) NOT NULL DEFAULT 0`);
  const primaryKey = await db.execute(sql`
    SELECT pg_get_constraintdef(oid) AS definition
    FROM pg_constraint
    WHERE conrelid = 'daily_covers'::regclass AND contype = 'p'
  `);
  const definition = String((primaryKey.rows[0] as { definition?: string } | undefined)?.definition || "");
  if (!definition.includes("daypart")) {
    await db.execute(sql`ALTER TABLE daily_covers DROP CONSTRAINT IF EXISTS daily_covers_pkey`);
    await db.execute(sql`
      ALTER TABLE daily_covers
      ADD PRIMARY KEY (business_date, restaurant_guid, revenue_center_guid, daypart)
    `);
  }
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS labor_sync_runs (
      id varchar(64) PRIMARY KEY,
      kind varchar(20) NOT NULL,
      status varchar(20) NOT NULL,
      started_at timestamp NOT NULL DEFAULT now(),
      finished_at timestamp,
      progress text,
      counts jsonb,
      error text
    )
  `);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS labor_area_revenue_centers (
      revenue_center_guid varchar(64) NOT NULL,
      area varchar(40) NOT NULL,
      restaurant_guid varchar(64) NOT NULL DEFAULT '',
      revenue_center_name text NOT NULL DEFAULT '',
      location text NOT NULL DEFAULT '',
      created_at timestamp NOT NULL DEFAULT now(),
      updated_at timestamp NOT NULL DEFAULT now(),
      PRIMARY KEY (revenue_center_guid, area)
    )
  `);
}

async function restaurants(): Promise<Restaurant[]> {
  const listed = asList(await getRestaurants());
  return listed
    .map((restaurant) => ({
      guid: String(restaurant.restaurantGuid || ""),
      location: String(restaurant.restaurantName || restaurant.locationName || "Toast location"),
    }))
    .filter((restaurant) => restaurant.guid);
}

async function revenueCenterNames(): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  try {
    const result = await db.execute(sql`SELECT guid, name FROM rcc_revenue_centers`);
    for (const row of result.rows as { guid?: string; name?: string }[]) {
      if (row.guid && row.name) names.set(String(row.guid), String(row.name));
    }
  } catch {
    // The revenue-center names are optional. The cover row still keeps the Toast guid.
  }
  return names;
}

async function flagMissingShifts(restaurantGuid: string, start: string, end: string, seen: string[]) {
  const updated = seen.length === 0
    ? await db.execute(sql`
        UPDATE labor_scheduled_shifts
        SET deleted = true, updated_at = now()
        WHERE restaurant_guid = ${restaurantGuid}
          AND local_date >= ${start}::date
          AND local_date <= ${end}::date
          AND deleted = false
        RETURNING guid
      `)
    : await db.execute(sql`
        UPDATE labor_scheduled_shifts
        SET deleted = true, updated_at = now()
        WHERE restaurant_guid = ${restaurantGuid}
          AND local_date >= ${start}::date
          AND local_date <= ${end}::date
          AND deleted = false
          AND guid NOT IN (${sql.join(seen.map((guid) => sql`${guid}`), sql`, `)})
        RETURNING guid
      `);
  return updated.rows.length;
}

async function flagMissingTimeEntries(restaurantGuid: string, start: string, end: string, seen: string[]) {
  const updated = seen.length === 0
    ? await db.execute(sql`
        UPDATE labor_time_entries
        SET deleted = true, updated_at = now()
        WHERE restaurant_guid = ${restaurantGuid}
          AND business_date >= ${start}::date
          AND business_date <= ${end}::date
          AND deleted = false
        RETURNING guid
      `)
    : await db.execute(sql`
        UPDATE labor_time_entries
        SET deleted = true, updated_at = now()
        WHERE restaurant_guid = ${restaurantGuid}
          AND business_date >= ${start}::date
          AND business_date <= ${end}::date
          AND deleted = false
          AND guid NOT IN (${sql.join(seen.map((guid) => sql`${guid}`), sql`, `)})
        RETURNING guid
      `);
  return updated.rows.length;
}

type WageBook = {
  jobWage: Map<string, number | null>;
  override: Map<string, number | null>;
};

async function refreshRetiredLabels() {
  const areas = sql.join(RETIRED_AREAS.map((area) => sql`${area}`), sql`, `);
  const roles = sql.join(RETIRED_ROLES.map((role) => sql`${role}`), sql`, `);
  const stale = await db.execute(sql`
    SELECT 1 FROM labor_jobs
    WHERE area IN (${areas}) OR role IN (${roles})
    LIMIT 1
  `);
  if (stale.rows.length === 0) return;
  await db.execute(sql`
    UPDATE labor_jobs
    SET area = NULL, role = NULL, updated_at = now()
    WHERE area_locked = false
      AND (area IN (${areas}) OR role IN (${roles}))
  `);
}

async function syncJobs(restaurant: Restaurant, counts: Counts): Promise<Map<string, number | null>> {
  const jobs = asList(await toastApiRequest("/labor/v1/jobs", restaurant.guid));
  const wages = new Map<string, number | null>();
  for (const job of jobs) {
    const guid = String(job?.guid || "");
    const title = cleanTitle(job?.title);
    if (!guid || !title) continue;
    const wage = money(job?.defaultWage);
    wages.set(guid, wage);
    const area = inferArea(title, restaurant.location);
    const role = inferRole(title);
    await db.execute(sql`
      INSERT INTO labor_jobs (
        guid, restaurant_guid, location, title, default_wage, wage_frequency, tipped, area, role, deleted, updated_at
      ) VALUES (
        ${guid}, ${restaurant.guid}, ${restaurant.location}, ${title}, ${wage},
        ${job?.wageFrequency ? String(job.wageFrequency) : null}, ${Boolean(job?.tipped)},
        ${area}, ${role}, ${Boolean(job?.deleted)}, now()
      )
      ON CONFLICT (guid) DO UPDATE SET
        restaurant_guid = EXCLUDED.restaurant_guid,
        location = EXCLUDED.location,
        title = EXCLUDED.title,
        default_wage = EXCLUDED.default_wage,
        wage_frequency = EXCLUDED.wage_frequency,
        tipped = EXCLUDED.tipped,
        deleted = EXCLUDED.deleted,
        area = CASE WHEN labor_jobs.area_locked THEN labor_jobs.area ELSE COALESCE(labor_jobs.area, EXCLUDED.area) END,
        role = COALESCE(labor_jobs.role, EXCLUDED.role),
        updated_at = now()
    `);
    counts.jobs += 1;
  }
  return wages;
}

async function syncEmployees(restaurant: Restaurant, counts: Counts): Promise<Map<string, number | null>> {
  const employees = asList(await toastApiRequest("/labor/v1/employees", restaurant.guid));
  const overrides = new Map<string, number | null>();
  for (const employee of employees) {
    const guid = String(employee?.guid || "");
    if (!guid) continue;
    const deleted = Boolean(employee?.deleted);
    await db.execute(sql`
      INSERT INTO labor_employees (
        guid, restaurant_guid, location, name, payroll_number, active, deleted, updated_at
      ) VALUES (
        ${guid}, ${restaurant.guid}, ${restaurant.location}, ${personName(employee)},
        ${payrollNumber(employee)}, ${!deleted}, ${deleted}, now()
      )
      ON CONFLICT (guid) DO UPDATE SET
        restaurant_guid = EXCLUDED.restaurant_guid,
        location = EXCLUDED.location,
        name = EXCLUDED.name,
        payroll_number = EXCLUDED.payroll_number,
        active = EXCLUDED.active,
        deleted = EXCLUDED.deleted,
        updated_at = now()
    `);
    counts.employees += 1;
    const currentJobs = new Set<string>();
    const listedOverrides = Array.isArray(employee?.wageOverrides) ? employee.wageOverrides : null;
    if (!listedOverrides) continue;
    for (const override of listedOverrides) {
      const jobGuid = String(override?.jobReference?.guid || "");
      const wage = money(override?.wage);
      if (!jobGuid || wage == null) continue;
      currentJobs.add(jobGuid);
      overrides.set(`${guid}|${jobGuid}`, wage);
      await db.execute(sql`
        INSERT INTO labor_wage_overrides (employee_guid, job_guid, wage, deleted, updated_at)
        VALUES (${guid}, ${jobGuid}, ${wage}, false, now())
        ON CONFLICT (employee_guid, job_guid) DO UPDATE SET
          wage = EXCLUDED.wage,
          deleted = false,
          updated_at = now()
      `);
      counts.wageOverrides += 1;
    }
    if (currentJobs.size === 0) {
      await db.execute(sql`
        UPDATE labor_wage_overrides
        SET deleted = true, updated_at = now()
        WHERE employee_guid = ${guid} AND deleted = false
      `);
    } else {
      const list = sql.join([...currentJobs].map((jobGuid) => sql`${jobGuid}`), sql`, `);
      await db.execute(sql`
        UPDATE labor_wage_overrides
        SET deleted = true, updated_at = now()
        WHERE employee_guid = ${guid}
          AND deleted = false
          AND job_guid NOT IN (${list})
      `);
    }
  }
  return overrides;
}

function effectiveWage(hourly: number | null, employeeGuid: string, jobGuid: string, wages: WageBook): number | null {
  if (hourly != null) return hourly;
  const override = wages.override.get(`${employeeGuid}|${jobGuid}`);
  if (override != null) return override;
  const jobWage = wages.jobWage.get(jobGuid);
  return jobWage ?? null;
}

async function syncShifts(restaurant: Restaurant, start: string, end: string, counts: Counts) {
  const path = `/labor/v1/shifts?startDate=${encodeURIComponent(toastStamp(start))}&endDate=${encodeURIComponent(toastStamp(addDays(end, 1)))}`;
  const shifts = asList(await toastApiRequest(path, restaurant.guid));
  const seen: string[] = [];
  for (const shift of shifts) {
    const guid = String(shift?.guid || "");
    if (!guid) continue;
    seen.push(guid);
    const startsAt = parseToastTime(shift?.inDate);
    const endsAt = parseToastTime(shift?.outDate);
    const localDate = easternDate(startsAt) || easternDate(endsAt);
    await db.execute(sql`
      INSERT INTO labor_scheduled_shifts (
        guid, restaurant_guid, location, employee_guid, job_guid, starts_at, ends_at, local_date, deleted, updated_at
      ) VALUES (
        ${guid}, ${restaurant.guid}, ${restaurant.location},
        ${shift?.employeeReference?.guid ? String(shift.employeeReference.guid) : null},
        ${shift?.jobReference?.guid ? String(shift.jobReference.guid) : null},
        ${startsAt}::timestamptz, ${endsAt}::timestamptz, ${localDate}::date,
        ${Boolean(shift?.deleted)}, now()
      )
      ON CONFLICT (guid) DO UPDATE SET
        restaurant_guid = EXCLUDED.restaurant_guid,
        location = EXCLUDED.location,
        employee_guid = EXCLUDED.employee_guid,
        job_guid = EXCLUDED.job_guid,
        starts_at = EXCLUDED.starts_at,
        ends_at = EXCLUDED.ends_at,
        local_date = EXCLUDED.local_date,
        deleted = EXCLUDED.deleted,
        updated_at = now()
    `);
    counts.shifts += 1;
  }
    counts.shiftsFlagged += await flagMissingShifts(restaurant.guid, start, end, seen);
}

async function syncTimeEntries(restaurant: Restaurant, start: string, end: string, wages: WageBook, counts: Counts) {
  const path = `/labor/v1/timeEntries?startDate=${encodeURIComponent(toastStamp(start))}&endDate=${encodeURIComponent(toastStamp(addDays(end, 1)))}`;
  const entries = asList(await toastApiRequest(path, restaurant.guid));
  const seen: string[] = [];
  for (const entry of entries) {
    const guid = String(entry?.guid || "");
    if (!guid) continue;
    seen.push(guid);
    const employeeGuid = entry?.employeeReference?.guid ? String(entry.employeeReference.guid) : "";
    const jobGuid = entry?.jobReference?.guid ? String(entry.jobReference.guid) : "";
    const hourly = money(entry?.hourlyWage);
    const businessDate = businessIso(entry);
    await db.execute(sql`
      INSERT INTO labor_time_entries (
        guid, restaurant_guid, location, employee_guid, job_guid, shift_reference, business_date,
        in_at, out_at, regular_hours, overtime_hours, hourly_wage, effective_wage,
        declared_cash_tips, non_cash_tips, tips_withheld, cash_gratuity, non_cash_gratuity,
        non_cash_tips_rounding_loss, auto_clocked_out, deleted, updated_at
      ) VALUES (
        ${guid}, ${restaurant.guid}, ${restaurant.location},
        ${employeeGuid || null}, ${jobGuid || null},
        ${entry?.shiftReference?.guid ? String(entry.shiftReference.guid) : null},
        ${businessDate}::date,
        ${parseToastTime(entry?.inDate)}::timestamptz,
        ${parseToastTime(entry?.outDate)}::timestamptz,
        ${money(entry?.regularHours)}, ${money(entry?.overtimeHours)}, ${hourly},
        ${effectiveWage(hourly, employeeGuid, jobGuid, wages)},
        ${money(entry?.declaredCashTips)}, ${money(entry?.nonCashTips)}, ${money(entry?.tipsWithheld)},
        ${money(entry?.cashGratuityServiceCharges)}, ${money(entry?.nonCashGratuityServiceCharges)},
        ${money(entry?.nonCashTipsRoundingLoss)}, ${Boolean(entry?.autoClockedOut)}, ${Boolean(entry?.deleted)}, now()
      )
      ON CONFLICT (guid) DO UPDATE SET
        restaurant_guid = EXCLUDED.restaurant_guid,
        location = EXCLUDED.location,
        employee_guid = EXCLUDED.employee_guid,
        job_guid = EXCLUDED.job_guid,
        shift_reference = EXCLUDED.shift_reference,
        business_date = EXCLUDED.business_date,
        in_at = EXCLUDED.in_at,
        out_at = EXCLUDED.out_at,
        regular_hours = EXCLUDED.regular_hours,
        overtime_hours = EXCLUDED.overtime_hours,
        hourly_wage = EXCLUDED.hourly_wage,
        effective_wage = EXCLUDED.effective_wage,
        declared_cash_tips = EXCLUDED.declared_cash_tips,
        non_cash_tips = EXCLUDED.non_cash_tips,
        tips_withheld = EXCLUDED.tips_withheld,
        cash_gratuity = EXCLUDED.cash_gratuity,
        non_cash_gratuity = EXCLUDED.non_cash_gratuity,
        non_cash_tips_rounding_loss = EXCLUDED.non_cash_tips_rounding_loss,
        auto_clocked_out = EXCLUDED.auto_clocked_out,
        deleted = EXCLUDED.deleted,
        updated_at = now()
    `);
    counts.timeEntries += 1;
  }
    counts.timeEntriesFlagged += await flagMissingTimeEntries(restaurant.guid, start, end, seen);
}

function daypartOf(check: { openedDate?: unknown; createdDate?: unknown }, order: { openedDate?: unknown; createdDate?: unknown }): "Lunch" | "Dinner" {
  const opened = parseToastTime(check?.openedDate || order?.openedDate || check?.createdDate || order?.createdDate);
  if (!opened) return "Dinner";
  const hour = Number(new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    hour: "numeric",
    hourCycle: "h23",
  }).format(new Date(opened)));
  return Number.isFinite(hour) && hour < 15 ? "Lunch" : "Dinner";
}

function checkNetSales(check: any): number {
  let gross = 0;
  let itemDiscounts = 0;
  for (const selection of check?.selections || []) {
    if (selection?.voided) continue;
    const itemName = String(selection?.displayName || "").toLowerCase();
    if (itemName === "gift card" || itemName.includes("deposit")) continue;
    const qty = Number(selection?.quantity) || 1;
    const preDiscount = selection?.preDiscountPrice != null && selection.preDiscountPrice !== ""
      ? Number(selection.preDiscountPrice)
      : (Number(selection?.price) || 0) * qty;
    if (Number.isFinite(preDiscount)) gross += preDiscount;
    for (const discount of selection?.appliedDiscounts || []) {
      if (discount?.processingState === "VOID" || discount?.processingState === "PENDING_VOID") continue;
      itemDiscounts += Number(discount?.nonTaxableDiscountAmount || discount?.discountAmount) || 0;
    }
  }
  let checkDiscount = 0;
  for (const discount of check?.appliedDiscounts || []) {
    if (discount?.processingState === "VOID" || discount?.processingState === "PENDING_VOID") continue;
    checkDiscount += Number(discount?.nonTaxableDiscountAmount || discount?.discountAmount) || 0;
  }
  let service = 0;
  for (const charge of check?.appliedServiceCharges || []) {
    if (charge?.voided || charge?.gratuity) continue;
    service += Number(charge?.chargeAmount) || 0;
  }
  return Math.round((gross - itemDiscounts - checkDiscount + service) * 100) / 100;
}

// Guest counts and daypart sales stay on the revenue center. An area can share a center, so neither is summed by area.
async function syncCovers(restaurant: Restaurant, businessDate: string, names: Map<string, string>, counts: Counts) {
  const tally = new Map<string, { guid: string; daypart: string; name: string; guests: number; checks: number; checksWithGuests: number; netSales: number }>();
  let page = 1;
  for (; page <= 50; page += 1) {
    const batch = await getOrdersByBusinessDate(restaurant.guid, businessDate, page, 100);
    if (!Array.isArray(batch) || batch.length === 0) break;
    for (const order of batch) {
      if (order?.voided || order?.deleted) continue;
      for (const check of order.checks || []) {
        if (check?.voided || check?.deleted) continue;
        const center = check.revenueCenter || order.revenueCenter || {};
        const guid = String(center.guid || "");
        const daypart = daypartOf(check, order);
        const key = `${guid}|${daypart}`;
        const name = String(center.name || names.get(guid) || (guid ? "Revenue center" : "Unassigned"));
        const current = tally.get(key) || { guid, daypart, name, guests: 0, checks: 0, checksWithGuests: 0, netSales: 0 };
        const guests = Math.round(Number(check.numberOfGuests) || 0);
        current.guests += guests;
        current.checks += 1;
        if (guests > 0) current.checksWithGuests += 1;
        current.netSales = Math.round((current.netSales + checkNetSales(check)) * 100) / 100;
        if (name && current.name === "Revenue center") current.name = name;
        tally.set(key, current);
      }
    }
    if (batch.length < 100) break;
  }
  for (const row of tally.values()) {
    await db.execute(sql`
      INSERT INTO daily_covers (
        business_date, restaurant_guid, location, revenue_center_guid, revenue_center_name, daypart,
        guest_count, check_count, checks_with_guests, net_sales, deleted, updated_at
      ) VALUES (
        ${businessDate}::date, ${restaurant.guid}, ${restaurant.location}, ${row.guid}, ${row.name}, ${row.daypart},
        ${row.guests}, ${row.checks}, ${row.checksWithGuests}, ${row.netSales}, false, now()
      )
      ON CONFLICT (business_date, restaurant_guid, revenue_center_guid, daypart) DO UPDATE SET
        location = EXCLUDED.location,
        revenue_center_name = EXCLUDED.revenue_center_name,
        guest_count = EXCLUDED.guest_count,
        check_count = EXCLUDED.check_count,
        checks_with_guests = EXCLUDED.checks_with_guests,
        net_sales = EXCLUDED.net_sales,
        deleted = false,
        updated_at = now()
    `);
    counts.coverRows += 1;
  }
  if (tally.size === 0) {
    await db.execute(sql`
      UPDATE daily_covers
      SET deleted = true, updated_at = now()
      WHERE business_date = ${businessDate}::date
        AND restaurant_guid = ${restaurant.guid}
        AND deleted = false
    `);
  } else {
    const pairs = sql.join(
      [...tally.values()].map((row) => sql`(${row.guid}, ${row.daypart})`),
      sql`, `,
    );
    await db.execute(sql`
      UPDATE daily_covers
      SET deleted = true, updated_at = now()
      WHERE business_date = ${businessDate}::date
        AND restaurant_guid = ${restaurant.guid}
        AND deleted = false
        AND (revenue_center_guid, daypart) NOT IN (${pairs})
    `);
  }
  counts.coverDays += 1;
}

function emptyCounts(): Counts {
  return {
    jobs: 0,
    employees: 0,
    wageOverrides: 0,
    shifts: 0,
    shiftsFlagged: 0,
    timeEntries: 0,
    timeEntriesFlagged: 0,
    coverDays: 0,
    coverRows: 0,
  };
}

async function assertIdle() {
  await db.execute(sql`
    UPDATE labor_sync_runs
    SET status = 'failed', finished_at = now(), error = 'The sync stopped before it finished.'
    WHERE status = 'running' AND started_at <= now() - interval '6 hours'
  `);
  const open = await db.execute(sql`
    SELECT id FROM labor_sync_runs
    WHERE status = 'running' AND started_at > now() - interval '6 hours'
    LIMIT 1
  `);
  if (open.rows.length > 0) throw new Error("A labor sync is already running.");
}

async function beginRun(kind: RunKind): Promise<string> {
  const id = randomUUID();
  await db.execute(sql`
    INSERT INTO labor_sync_runs (id, kind, status, progress, counts)
    VALUES (${id}, ${kind}, 'running', 'Starting', ${JSON.stringify(emptyCounts())}::jsonb)
  `);
  return id;
}

async function note(id: string, progress: string, counts: Counts) {
  await db.execute(sql`
    UPDATE labor_sync_runs
    SET progress = ${progress}, counts = ${JSON.stringify(counts)}::jsonb
    WHERE id = ${id}
  `);
}

async function finishRun(id: string, status: "completed" | "failed", counts: Counts, error: string | null) {
  await db.execute(sql`
    UPDATE labor_sync_runs
    SET status = ${status},
        finished_at = now(),
        progress = ${status === "completed" ? "Finished" : "Stopped"},
        counts = ${JSON.stringify(counts)}::jsonb,
        error = ${error}
    WHERE id = ${id}
  `);
}

async function syncDirectory(locations: Restaurant[], counts: Counts): Promise<WageBook> {
  await refreshRetiredLabels();
  const book: WageBook = { jobWage: new Map(), override: new Map() };
  for (const restaurant of locations) {
    const jobWage = await syncJobs(restaurant, counts);
    const override = await syncEmployees(restaurant, counts);
    jobWage.forEach((wage, guid) => book.jobWage.set(guid, wage));
    override.forEach((wage, key) => book.override.set(key, wage));
  }
  return book;
}

export async function runLaborNightly(): Promise<Counts> {
  if (current) throw new Error("A labor sync is already running.");
  current = "nightly";
  const started = Date.now();
  let id = "";
  const counts = emptyCounts();
  const errors: string[] = [];
  try {
    await ensureLaborTables();
    await assertIdle();
    id = await beginRun("nightly");
    const today = easternToday();
    const timeStart = addDays(today, -6);
    const shiftStart = addDays(today, -7);
    const shiftEnd = addDays(today, 21);
    const locations = await restaurants();
    const names = await revenueCenterNames();
    const wages = await syncDirectory(locations, counts);
    for (const restaurant of locations) {
      try {
        await syncShifts(restaurant, shiftStart, shiftEnd, counts);
      } catch (error) {
        errors.push(`${restaurant.location} shifts: ${messageOf(error)}`);
      }
      try {
        await syncTimeEntries(restaurant, timeStart, today, wages, counts);
      } catch (error) {
        errors.push(`${restaurant.location} time entries: ${messageOf(error)}`);
      }
    }
    try {
      const matched = await matchLaborShifts({ start: shiftStart, end: shiftEnd, clearTime: true });
      counts.matchesCleared = matched.cleared;
      counts.toastMatches = matched.toast;
      counts.timeMatches = matched.time;
    } catch (error) {
      errors.push(`shift matching: ${messageOf(error)}`);
    }
    for (const day of eachDay(timeStart, today)) {
      for (const restaurant of locations) {
        try {
          await syncCovers(restaurant, day, names, counts);
        } catch (error) {
          errors.push(`${restaurant.location} covers ${day}: ${messageOf(error)}`);
        }
      }
      await note(id, `Covers ${day}`, counts);
      await wait(DAY_PAUSE_MS);
    }
    try {
      const { generateLaborFlags } = await import("./labor-flags");
      const flags = await generateLaborFlags(shiftStart, today);
      counts.flags = flags.inserted;
    } catch (error) {
      errors.push(`flags: ${messageOf(error)}`);
    }
    const error = errors.length ? errors.slice(0, 20).join("\n") : null;
    await finishRun(id, "completed", counts, error);
    console.log(`[Labor] nightly finished in ${Math.round((Date.now() - started) / 1000)}s ${JSON.stringify(counts)}${error ? ` errors=${errors.length}` : ""}`);
    return counts;
  } catch (error) {
    if (id) await finishRun(id, "failed", counts, messageOf(error));
    console.error("[Labor] nightly failed:", messageOf(error));
    throw error;
  } finally {
    current = null;
  }
}

export async function runLaborBackfill(): Promise<Counts> {
  if (current) throw new Error("A labor sync is already running.");
  current = "backfill";
  const started = Date.now();
  let id = "";
  const counts = emptyCounts();
  const errors: string[] = [];
  try {
    await ensureLaborTables();
    await assertIdle();
    id = await beginRun("backfill");
    const today = easternToday();
    const start = addMonths(today, -12);
    const shiftEnd = addDays(today, 21);
    const locations = await restaurants();
    const names = await revenueCenterNames();
    await note(id, "Reading jobs and employees", counts);
    const wages = await syncDirectory(locations, counts);
    const weeks = eachWeek(start, shiftEnd);
    for (let index = 0; index < weeks.length; index += 1) {
      const week = weeks[index];
      const timeEnd = week.end < today ? week.end : today;
      for (const restaurant of locations) {
        try {
          await syncShifts(restaurant, week.start, week.end, counts);
        } catch (error) {
          errors.push(`${restaurant.location} shifts ${week.start}: ${messageOf(error)}`);
        }
        if (week.start <= today) {
          try {
            await syncTimeEntries(restaurant, week.start, timeEnd, wages, counts);
          } catch (error) {
            errors.push(`${restaurant.location} time entries ${week.start}: ${messageOf(error)}`);
          }
        }
      }
      await note(id, `Labor week ${week.start} (${index + 1} of ${weeks.length})`, counts);
      console.log(`[Labor] week ${week.start} ${index + 1}/${weeks.length}`);
      await wait(WEEK_PAUSE_MS);
    }
    try {
      const matched = await matchLaborShifts({ start, end: shiftEnd, clearTime: true });
      counts.matchesCleared = matched.cleared;
      counts.toastMatches = matched.toast;
      counts.timeMatches = matched.time;
    } catch (error) {
      errors.push(`shift matching: ${messageOf(error)}`);
    }
    const days = eachDay(start, today);
    for (let index = 0; index < days.length; index += 1) {
      const day = days[index];
      for (const restaurant of locations) {
        try {
          await syncCovers(restaurant, day, names, counts);
        } catch (error) {
          errors.push(`${restaurant.location} covers ${day}: ${messageOf(error)}`);
        }
      }
      if (index % 7 === 0 || index === days.length - 1) {
        await note(id, `Covers ${day} (${index + 1} of ${days.length})`, counts);
        console.log(`[Labor] covers ${day} ${index + 1}/${days.length}`);
      }
      await wait(DAY_PAUSE_MS);
    }
    const error = errors.length ? errors.slice(0, 20).join("\n") : null;
    await finishRun(id, "completed", counts, error);
    const seconds = Math.round((Date.now() - started) / 1000);
    console.log(`[Labor] backfill finished in ${seconds}s ${JSON.stringify(counts)}${error ? ` errors=${errors.length}` : ""}`);
    return counts;
  } catch (error) {
    if (id) await finishRun(id, "failed", counts, messageOf(error));
    console.error("[Labor] backfill failed:", messageOf(error));
    throw error;
  } finally {
    current = null;
  }
}

export async function runLaborCoversBackfill(range?: { start: string; end: string }): Promise<Counts> {
  if (current) throw new Error("A labor sync is already running.");
  current = "covers";
  const started = Date.now();
  let id = "";
  const counts = emptyCounts();
  const errors: string[] = [];
  try {
    await ensureLaborTables();
    await assertIdle();
    id = await beginRun("covers");
    const today = easternToday();
    const start = range?.start || addMonths(today, -12);
    const end = range?.end || today;
    const locations = await restaurants();
    const names = await revenueCenterNames();
    const days = eachDay(start, end);
    for (let index = 0; index < days.length; index += 1) {
      const day = days[index];
      for (const restaurant of locations) {
        try {
          await syncCovers(restaurant, day, names, counts);
        } catch (error) {
          errors.push(`${restaurant.location} covers ${day}: ${messageOf(error)}`);
        }
      }
      if (index % 7 === 0 || index === days.length - 1) {
        await note(id, `Covers ${day} (${index + 1} of ${days.length})`, counts);
        console.log(`[Labor] covers ${day} ${index + 1}/${days.length}`);
      }
      await wait(DAY_PAUSE_MS);
    }
    const error = errors.length ? errors.slice(0, 20).join("\n") : null;
    await finishRun(id, "completed", counts, error);
    const seconds = Math.round((Date.now() - started) / 1000);
    console.log(`[Labor] covers finished in ${seconds}s ${JSON.stringify(counts)}${error ? ` errors=${errors.length}` : ""}`);
    return counts;
  } catch (error) {
    if (id) await finishRun(id, "failed", counts, messageOf(error));
    console.error("[Labor] covers failed:", messageOf(error));
    throw error;
  } finally {
    current = null;
  }
}

export function scheduleLaborSync() {
  ensureLaborTables().catch((error) => console.error("[Labor] tables:", messageOf(error)));
  const scheduleNext = () => {
    const now = new Date();
    const target = new Date();
    target.setUTCHours(7, 30, 0, 0);
    if (now >= target) target.setUTCDate(target.getUTCDate() + 1);
    const waitMs = target.getTime() - now.getTime();
    console.log(`[Labor] Next sync at ${target.toLocaleString("en-US", { timeZone: "America/New_York" })} Eastern`);
    setTimeout(() => {
      runLaborNightly()
        .catch((error) => console.error("[Labor] nightly failed:", messageOf(error)))
        .finally(scheduleNext);
    }, waitMs);
  };
  scheduleNext();
  import("./labor-flags")
    .then((mod) => mod.scheduleLaborWeeklyEmail())
    .catch((error) => console.error("[Labor] weekly email schedule:", messageOf(error)));
}

async function totals() {
  const result = await db.execute(sql`
    SELECT
      (SELECT count(*)::int FROM labor_jobs WHERE deleted = false) AS jobs,
      (SELECT count(*)::int FROM labor_employees WHERE deleted = false) AS employees,
      (SELECT count(*)::int FROM labor_wage_overrides WHERE deleted = false) AS wage_overrides,
      (SELECT count(*)::int FROM labor_scheduled_shifts WHERE deleted = false) AS shifts,
      (SELECT count(*)::int FROM labor_time_entries WHERE deleted = false) AS time_entries,
      (SELECT count(*)::int FROM daily_covers WHERE deleted = false) AS covers
  `);
  const row = result.rows[0] as Record<string, number>;
  return {
    jobs: Number(row?.jobs || 0),
    employees: Number(row?.employees || 0),
    wageOverrides: Number(row?.wage_overrides || 0),
    shifts: Number(row?.shifts || 0),
    timeEntries: Number(row?.time_entries || 0),
    covers: Number(row?.covers || 0),
  };
}

export function registerLaborRoutes(router: Router) {
  const isAdmin = requirePlatformRole(["super_admin"]);

  router.get("/labor/status", isAdmin, async (_req, res) => {
    try {
      await ensureLaborTables();
      const latest = await db.execute(sql`
        SELECT id, kind, status, started_at, finished_at, progress, counts, error
        FROM labor_sync_runs
        ORDER BY started_at DESC
        LIMIT 1
      `);
      const row = latest.rows[0] as Record<string, unknown> | undefined;
      res.json({
        running: current != null || row?.status === "running",
        lastRun: row ? {
          kind: row.kind,
          status: row.status,
          startedAt: row.started_at,
          finishedAt: row.finished_at,
          progress: row.progress,
          counts: row.counts,
          error: row.error,
        } : null,
        totals: await totals(),
      });
    } catch (error) {
      console.error("[Labor] status:", messageOf(error));
      res.status(500).json({ message: "Labor status could not be read." });
    }
  });

  router.get("/labor/jobs", isAdmin, async (_req, res) => {
    try {
      await ensureLaborTables();
      const result = await db.execute(sql`
        SELECT guid, location, title, tipped, deleted, area, role
        FROM labor_jobs
        ORDER BY deleted, location, title
      `);
      res.json({ areas: LABOR_AREAS, roles: LABOR_ROLES, jobs: result.rows });
    } catch (error) {
      console.error("[Labor] jobs:", messageOf(error));
      res.status(500).json({ message: "Labor jobs could not be read." });
    }
  });

  router.put("/labor/jobs/:guid", isAdmin, async (req, res) => {
    try {
      await ensureLaborTables();
      const guid = String(req.params.guid || "");
      if (!/^[0-9a-f-]{36}$/i.test(guid)) {
        res.status(400).json({ message: "That job was not found." });
        return;
      }
      if (!isArea(req.body?.area) || !isRole(req.body?.role)) {
        res.status(400).json({ message: "Choose an area and a role." });
        return;
      }
      const updated = await db.execute(sql`
        UPDATE labor_jobs
        SET area = ${req.body.area}, role = ${req.body.role}, area_locked = true, updated_at = now()
        WHERE guid = ${guid}
        RETURNING guid, location, title, tipped, deleted, area, role
      `);
      if (!updated.rows[0]) {
        res.status(404).json({ message: "That job was not found." });
        return;
      }
      res.json(updated.rows[0]);
    } catch (error) {
      console.error("[Labor] save job:", messageOf(error));
      res.status(500).json({ message: "The job mapping was not saved." });
    }
  });

  router.get("/labor/employees", isAdmin, async (_req, res) => {
    try {
      await ensureLaborTables();
      const today = easternToday();
      const start = addMonths(today, -12);
      const listed = await db.execute(sql`
        SELECT guid, name, location, active, excluded
        FROM labor_employees
        WHERE deleted = false
        ORDER BY location, name
      `);
      const worked = await db.execute(sql`
        WITH punches AS (
          SELECT
            t.employee_guid,
            t.job_guid,
            t.business_date,
            CASE
              WHEN upper(COALESCE(j.wage_frequency, '')) = 'SALARY'
                THEN COALESCE(o.wage, j.default_wage, t.effective_wage) IS NULL
              ELSE t.effective_wage IS NULL
            END AS no_wage
          FROM labor_time_entries t
          LEFT JOIN labor_jobs j ON j.guid = t.job_guid
          LEFT JOIN labor_wage_overrides o
            ON o.employee_guid = t.employee_guid
           AND o.job_guid = t.job_guid
           AND o.deleted = false
          WHERE t.deleted = false
            AND t.employee_guid IS NOT NULL
            AND t.business_date >= ${start}::date
            AND t.business_date <= ${today}::date
        ),
        people AS (
          SELECT employee_guid
          FROM punches
          GROUP BY employee_guid
          HAVING bool_and(no_wage)
        )
        SELECT p.employee_guid, COALESCE(j.title, 'Unknown job') AS job,
               count(*)::int AS punches, max(p.business_date)::text AS last_punch
        FROM punches p
        JOIN people x ON x.employee_guid = p.employee_guid
        LEFT JOIN labor_jobs j ON j.guid = p.job_guid
        GROUP BY p.employee_guid, j.title
        ORDER BY j.title
      `);
      const jobsByEmployee = new Map<string, { job: string; punches: number; lastPunch: string }[]>();
      for (const row of worked.rows as Record<string, unknown>[]) {
        const guid = String(row.employee_guid || "");
        const list = jobsByEmployee.get(guid) || [];
        list.push({
          job: String(row.job || "Unknown job"),
          punches: Number(row.punches) || 0,
          lastPunch: String(row.last_punch || "").slice(0, 10),
        });
        jobsByEmployee.set(guid, list);
      }
      const employees = (listed.rows as Record<string, unknown>[]).map((row) => ({
        guid: String(row.guid),
        name: String(row.name || "Unnamed employee"),
        location: String(row.location || ""),
        active: row.active === true || String(row.active) === "t",
        excluded: row.excluded === true || String(row.excluded) === "t",
      }));
      const byGuid = new Map(employees.map((employee) => [employee.guid, employee]));
      const candidates = [...jobsByEmployee.entries()].map(([guid, jobs]) => ({
        guid,
        name: byGuid.get(guid)?.name || "Unnamed employee",
        location: byGuid.get(guid)?.location || "",
        jobs,
      })).sort((a, b) => a.location.localeCompare(b.location) || a.name.localeCompare(b.name));
      res.json({ candidates, employees });
    } catch (error) {
      console.error("[Labor] employees:", messageOf(error));
      res.status(500).json({ message: "Employees could not be read." });
    }
  });

  router.put("/labor/employees/:guid", isAdmin, async (req, res) => {
    try {
      await ensureLaborTables();
      const guid = String(req.params.guid || "");
      if (!/^[0-9a-f-]{36}$/i.test(guid) || typeof req.body?.excluded !== "boolean") {
        res.status(400).json({ message: "Choose an employee." });
        return;
      }
      const updated = await db.execute(sql`
        UPDATE labor_employees
        SET excluded = ${req.body.excluded}, excluded_locked = true, updated_at = now()
        WHERE guid = ${guid}
        RETURNING guid, name, location, active, excluded
      `);
      const row = updated.rows[0] as Record<string, unknown> | undefined;
      if (!row) {
        res.status(404).json({ message: "That employee was not found." });
        return;
      }
      res.json({
        guid: String(row.guid),
        name: String(row.name || "Unnamed employee"),
        location: String(row.location || ""),
        active: row.active === true || String(row.active) === "t",
        excluded: row.excluded === true || String(row.excluded) === "t",
      });
    } catch (error) {
      console.error("[Labor] save employee:", messageOf(error));
      res.status(500).json({ message: "The employee was not saved." });
    }
  });

  router.get("/labor/revenue-centers", isAdmin, async (_req, res) => {
    try {
      await ensureLaborTables();
      let centers: { guid: string; name: string; restaurant_guid: string; location: string }[] = [];
      try {
        const listed = await db.execute(sql`
          SELECT c.guid, c.name, c.restaurant_guid,
            COALESCE((
              SELECT j.location FROM labor_jobs j
              WHERE j.restaurant_guid = c.restaurant_guid
              LIMIT 1
            ), '') AS location
          FROM rcc_revenue_centers c
          ORDER BY location, c.name
        `);
        centers = listed.rows as typeof centers;
      } catch (error) {
        console.error("[Labor] revenue center names:", messageOf(error));
      }
      const mapped = await db.execute(sql`
        SELECT revenue_center_guid, area
        FROM labor_area_revenue_centers
        ORDER BY area
      `);
      const areasByCenter = new Map<string, string[]>();
      for (const row of mapped.rows as { revenue_center_guid?: string; area?: string }[]) {
        const guid = String(row.revenue_center_guid || "");
        const area = String(row.area || "");
        if (!guid || !isArea(area)) continue;
        const list = areasByCenter.get(guid) || [];
        list.push(area);
        areasByCenter.set(guid, list);
      }
      res.json({
        areas: LABOR_AREAS,
        centers: centers.map((center) => ({
          guid: center.guid,
          name: center.name,
          restaurantGuid: center.restaurant_guid,
          location: center.location,
          areas: areasByCenter.get(String(center.guid)) || [],
        })),
      });
    } catch (error) {
      console.error("[Labor] revenue centers:", messageOf(error));
      res.status(500).json({ message: "Revenue centers could not be read." });
    }
  });

  router.put("/labor/revenue-centers/:guid", isAdmin, async (req, res) => {
    try {
      await ensureLaborTables();
      const guid = String(req.params.guid || "");
      if (!/^[0-9a-f-]{36}$/i.test(guid)) {
        res.status(400).json({ message: "That revenue center was not found." });
        return;
      }
      const requested = Array.isArray(req.body?.areas) ? req.body.areas : null;
      if (!requested || requested.some((area: unknown) => !isArea(area))) {
        res.status(400).json({ message: "Choose areas from the list." });
        return;
      }
      const areas = [...new Set(requested as Area[])];
      let center: { guid: string; name: string; restaurant_guid: string; location: string } | undefined;
      try {
        const found = await db.execute(sql`
          SELECT c.guid, c.name, c.restaurant_guid,
            COALESCE((
              SELECT j.location FROM labor_jobs j
              WHERE j.restaurant_guid = c.restaurant_guid
              LIMIT 1
            ), '') AS location
          FROM rcc_revenue_centers c
          WHERE c.guid = ${guid}
          LIMIT 1
        `);
        center = found.rows[0] as typeof center;
      } catch (error) {
        console.error("[Labor] revenue center lookup:", messageOf(error));
      }
      if (!center) {
        res.status(404).json({ message: "That revenue center was not found." });
        return;
      }
      const chosen = center;
      await db.transaction(async (tx) => {
        await tx.execute(sql`DELETE FROM labor_area_revenue_centers WHERE revenue_center_guid = ${guid}`);
        for (const area of areas) {
          await tx.execute(sql`
            INSERT INTO labor_area_revenue_centers (
              revenue_center_guid, area, restaurant_guid, revenue_center_name, location, updated_at
            ) VALUES (
              ${guid}, ${area}, ${chosen.restaurant_guid}, ${chosen.name}, ${chosen.location}, now()
            )
          `);
        }
      });
      res.json({
        guid: center.guid,
        name: center.name,
        restaurantGuid: center.restaurant_guid,
        location: center.location,
        areas,
      });
    } catch (error) {
      console.error("[Labor] save revenue center:", messageOf(error));
      res.status(500).json({ message: "The revenue center mapping was not saved." });
    }
  });

  router.post("/labor/backfill", isAdmin, async (_req, res) => {
    try {
      await ensureLaborTables();
      if (current) {
        res.status(409).json({ message: "A labor sync is already running." });
        return;
      }
      await assertIdle();
      void runLaborBackfill().catch((error) => console.error("[Labor] backfill failed:", messageOf(error)));
      res.json({ started: true });
    } catch (error) {
      const message = messageOf(error);
      console.error("[Labor] backfill:", message);
      if (message.includes("already running")) {
        res.status(409).json({ message: "A labor sync is already running." });
        return;
      }
      res.status(500).json({ message: "The backfill did not start." });
    }
  });
}
