import { randomUUID } from "crypto";
import { Router } from "express";
import sgMail from "@sendgrid/mail";
import { sql } from "drizzle-orm";
import { db } from "./db";
import { requirePlatformRole } from "./platformAuth";
import { departmentReport, dinnerReport } from "./labor-reports";

export const FLAG_TYPES = [
  "scheduled_no_punch",
  "left_early",
  "unscheduled_work",
  "lead_double",
  "slow_season",
  "overtime",
  "dinner_staffing",
] as const;

export const FLAG_LABELS: Record<(typeof FLAG_TYPES)[number], string> = {
  scheduled_no_punch: "Scheduled, no punch",
  left_early: "Left early",
  unscheduled_work: "Unscheduled work",
  lead_double: "Lead/manager double",
  slow_season: "Slow-season minimum",
  overtime: "Overtime",
  dinner_staffing: "J's dinner staffing",
};

const FLAG_AREAS = [
  "Front of House",
  "Kitchen",
  "Retail & Knoll Operations",
  "Events & Functions",
  "Production",
  "Orchard",
  "Admin/Other",
] as const;

const TEST_RECIPIENT = "email@nashobawinery.com";
const LABOR_LINK = "https://nashobawinery.org/accounting?section=labor";

type FlagType = (typeof FLAG_TYPES)[number];
type Thresholds = {
  leftEarlyMinutes: number;
  leadPunches: number;
  leadHours: number;
  slowLookbackDays: number;
  slowMinimumShifts: number;
  slowStartMonth: number;
  slowEndMonth: number;
};

type Draft = {
  weekStart: string;
  flagDate: string;
  area: string;
  employeeGuid: string | null;
  employeeName: string;
  flagType: FlagType;
  details: string;
  sourceKey: string;
};

const DEFAULT_THRESHOLDS: Thresholds = {
  leftEarlyMinutes: 60,
  leadPunches: 2,
  leadHours: 10,
  slowLookbackDays: 60,
  slowMinimumShifts: 4,
  slowStartMonth: 11,
  slowEndMonth: 4,
};

let ready: Promise<void> | null = null;

function messageOf(error: unknown): string {
  const message = error instanceof Error ? error.message : "Labor flags failed";
  return message.replace(/\s+/g, " ").slice(0, 500);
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

function mondayOf(iso: string): string {
  const [year, month, day] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  const weekday = date.getUTCDay();
  const back = weekday === 0 ? 6 : weekday - 1;
  date.setUTCDate(date.getUTCDate() - back);
  return date.toISOString().slice(0, 10);
}

function weekdayOf(iso: string): number {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

function monthOf(iso: string): number {
  return Number(iso.slice(5, 7));
}

function dayText(value: unknown): string {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(value);
  }
  return String(value || "").slice(0, 10);
}

function instant(value: unknown): Date | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value;
  if (!value) return null;
  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date;
}

function clock(value: Date): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" }).format(value);
}

function hoursText(value: number): string {
  return value.toLocaleString("en-US", { maximumFractionDigits: 1 });
}

function moneyText(value: number | null, estimated: boolean): string {
  if (value == null) return "—";
  const text = value.toLocaleString("en-US", { style: "currency", currency: "USD" });
  return estimated ? `${text} estimated` : text;
}

function percentText(value: number | null): string {
  if (value == null) return "—";
  return `${(value * 100).toLocaleString("en-US", { maximumFractionDigits: 1 })}%`;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[char] || char));
}

function defaultEnabled(area: string, type: FlagType): boolean {
  if (area === "Front of House" || area === "Kitchen") return true;
  if (area === "Retail & Knoll Operations" || area === "Events & Functions") return type !== "lead_double";
  if (area === "Orchard") return type === "overtime" || type === "slow_season";
  return type === "overtime";
}

function slowMonth(month: number, start: number, end: number): boolean {
  if (start <= end) return month >= start && month <= end;
  return month >= start || month <= end;
}

function weekOverlapsSlow(weekStart: string, thresholds: Thresholds): boolean {
  for (let index = 0; index < 7; index += 1) {
    if (slowMonth(monthOf(addDays(weekStart, index)), thresholds.slowStartMonth, thresholds.slowEndMonth)) return true;
  }
  return false;
}

function lastDayOfMonth(year: number, month: number): string {
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
}

function seasonToDate(weekEnd: string, thresholds: Thresholds): { start: string; end: string } {
  const year = Number(weekEnd.slice(0, 4));
  const seasons: { start: string; end: string }[] = [];
  for (let startYear = year - 1; startYear <= year + 1; startYear += 1) {
    const start = `${startYear}-${String(thresholds.slowStartMonth).padStart(2, "0")}-01`;
    const endYear = thresholds.slowStartMonth <= thresholds.slowEndMonth ? startYear : startYear + 1;
    seasons.push({ start, end: lastDayOfMonth(endYear, thresholds.slowEndMonth) });
  }
  const containing = seasons.find((season) => weekEnd >= season.start && weekEnd <= season.end);
  if (containing) return { start: containing.start, end: weekEnd };
  const prior = seasons.filter((season) => season.end < weekEnd).sort((a, b) => b.end.localeCompare(a.end))[0];
  return prior || seasons[0];
}

function lastFullWeek(today = easternToday()): { start: string; end: string } {
  const weekday = weekdayOf(today);
  const back = weekday === 0 ? 7 : weekday;
  const end = addDays(today, -back);
  return { start: addDays(end, -6), end };
}

function ensureFlagTables(): Promise<void> {
  if (!ready) {
    ready = createFlagTables().catch((error) => {
      ready = null;
      throw error;
    });
  }
  return ready;
}

async function createFlagTables(): Promise<void> {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS labor_flags (
      id varchar(64) PRIMARY KEY,
      week_start date NOT NULL,
      flag_date date,
      area varchar(40) NOT NULL,
      employee_guid varchar(64),
      employee_name text NOT NULL DEFAULT '',
      flag_type varchar(40) NOT NULL,
      details text NOT NULL DEFAULT '',
      status varchar(20) NOT NULL DEFAULT 'Open',
      reviewer_note text NOT NULL DEFAULT '',
      source_key varchar(200) NOT NULL,
      created_at timestamp NOT NULL DEFAULT now(),
      updated_at timestamp NOT NULL DEFAULT now(),
      UNIQUE (flag_type, source_key)
    )
  `);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_labor_flags_week ON labor_flags (week_start, area, flag_type, status)`);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS labor_flag_settings (
      area varchar(40) NOT NULL,
      flag_type varchar(40) NOT NULL,
      enabled boolean NOT NULL DEFAULT false,
      PRIMARY KEY (area, flag_type)
    )
  `);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS labor_flag_thresholds (
      id varchar(20) PRIMARY KEY,
      left_early_minutes integer NOT NULL,
      lead_punches integer NOT NULL,
      lead_hours numeric(8, 2) NOT NULL,
      slow_lookback_days integer NOT NULL,
      slow_minimum_shifts integer NOT NULL,
      slow_start_month integer NOT NULL,
      slow_end_month integer NOT NULL
    )
  `);
  await db.execute(sql`
    ALTER TABLE labor_flag_thresholds
    ADD COLUMN IF NOT EXISTS slow_minimum_shifts integer NOT NULL DEFAULT 4
  `);
  await db.execute(sql`
    INSERT INTO labor_flag_thresholds (
      id, left_early_minutes, lead_punches, lead_hours, slow_lookback_days, slow_minimum_shifts, slow_start_month, slow_end_month
    ) VALUES ('default', 60, 2, 10, 60, 4, 11, 4)
    ON CONFLICT (id) DO NOTHING
  `);
  for (const area of FLAG_AREAS) {
    for (const type of FLAG_TYPES) {
      await db.execute(sql`
        INSERT INTO labor_flag_settings (area, flag_type, enabled)
        VALUES (${area}, ${type}, ${defaultEnabled(area, type)})
        ON CONFLICT (area, flag_type) DO NOTHING
      `);
    }
  }
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS labor_weekly_recipients (
      id varchar(20) PRIMARY KEY,
      emails text NOT NULL DEFAULT ''
    )
  `);
  await db.execute(sql`
    INSERT INTO labor_weekly_recipients (id, emails)
    VALUES ('default', ${TEST_RECIPIENT})
    ON CONFLICT (id) DO NOTHING
  `);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS accounting_attention_notices (
      notice_key varchar PRIMARY KEY,
      subject text NOT NULL,
      created_at timestamp NOT NULL DEFAULT now()
    )
  `);
}

async function readThresholds(): Promise<Thresholds> {
  await ensureFlagTables();
  const result = await db.execute(sql`
    SELECT left_early_minutes, lead_punches, lead_hours, slow_lookback_days, slow_minimum_shifts, slow_start_month, slow_end_month
    FROM labor_flag_thresholds WHERE id = 'default'
  `);
  const row = result.rows[0] as Record<string, unknown> | undefined;
  if (!row) return DEFAULT_THRESHOLDS;
  const minimum = Number(row.slow_minimum_shifts);
  return {
    leftEarlyMinutes: Number(row.left_early_minutes),
    leadPunches: Number(row.lead_punches),
    leadHours: Number(row.lead_hours),
    slowLookbackDays: Number(row.slow_lookback_days),
    slowMinimumShifts: Number.isInteger(minimum) && minimum >= 1 ? minimum : DEFAULT_THRESHOLDS.slowMinimumShifts,
    slowStartMonth: Number(row.slow_start_month),
    slowEndMonth: Number(row.slow_end_month),
  };
}

async function readEnabled(): Promise<Map<string, boolean>> {
  await ensureFlagTables();
  const result = await db.execute(sql`SELECT area, flag_type, enabled FROM labor_flag_settings`);
  const enabled = new Map<string, boolean>();
  for (const row of result.rows as { area?: string; flag_type?: string; enabled?: boolean }[]) {
    enabled.set(`${row.area}|${row.flag_type}`, row.enabled === true || String(row.enabled) === "t");
  }
  return enabled;
}

function on(enabled: Map<string, boolean>, area: string, type: FlagType): boolean {
  return enabled.get(`${area}|${type}`) === true;
}

function parseEmails(raw: string): string[] {
  const emails: string[] = [];
  const seen = new Set<string>();
  for (const part of raw.split(/[,;\n]/)) {
    const email = part.trim().toLowerCase();
    if (!email) continue;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error(`${part.trim()} is not an email address.`);
    if (seen.has(email)) continue;
    seen.add(email);
    emails.push(email);
  }
  return emails;
}

async function insertFlags(rows: Draft[]): Promise<number> {
  let inserted = 0;
  const size = 80;
  for (let index = 0; index < rows.length; index += size) {
    const chunk = rows.slice(index, index + size);
    const values = sql.join(chunk.map((row) => sql`(
      ${randomUUID()}, ${row.weekStart}::date, ${row.flagDate}::date, ${row.area},
      ${row.employeeGuid}, ${row.employeeName}, ${row.flagType}, ${row.details}, ${row.sourceKey}
    )`), sql`, `);
    const result = await db.execute(sql`
      INSERT INTO labor_flags (
        id, week_start, flag_date, area, employee_guid, employee_name, flag_type, details, source_key
      ) VALUES ${values}
      ON CONFLICT (flag_type, source_key) DO UPDATE
      SET details = EXCLUDED.details,
          employee_name = EXCLUDED.employee_name,
          updated_at = now()
      WHERE labor_flags.status = 'Open'
        AND labor_flags.flag_type = 'slow_season'
      RETURNING (xmax = 0) AS inserted
    `);
    for (const row of result.rows as { inserted?: boolean }[]) {
      if (row.inserted === true || String(row.inserted) === "t") inserted += 1;
    }
  }
  return inserted;
}

async function replaceOpenSlowFlags(weeks: string[], keepKeys: string[]): Promise<void> {
  if (weeks.length === 0) return;
  const weekList = sql.join(weeks.map((week) => sql`${week}::date`), sql`, `);
  if (keepKeys.length === 0) {
    await db.execute(sql`
      DELETE FROM labor_flags
      WHERE flag_type = 'slow_season' AND status = 'Open' AND week_start IN (${weekList})
    `);
    return;
  }
  const keyList = sql.join(keepKeys.map((key) => sql`${key}`), sql`, `);
  await db.execute(sql`
    DELETE FROM labor_flags
    WHERE flag_type = 'slow_season'
      AND status = 'Open'
      AND week_start IN (${weekList})
      AND source_key NOT IN (${keyList})
  `);
}

export async function generateLaborFlags(start: string, end: string): Promise<{ inserted: number }> {
  await ensureFlagTables();
  const thresholds = await readThresholds();
  const enabled = await readEnabled();
  const historyStart = addDays(start, -Math.max(thresholds.slowLookbackDays, 1));
  const punches = await db.execute(sql`
    SELECT
      t.guid,
      t.employee_guid,
      COALESCE(e.name, 'Unnamed employee') AS employee_name,
      COALESCE(NULLIF(j.area, ''), 'Admin/Other') AS area,
      COALESCE(j.role, '') AS role,
      COALESCE(j.title, '') AS title,
      t.business_date::text AS business_date,
      t.in_at,
      t.out_at,
      COALESCE(t.regular_hours, 0) AS regular_hours,
      COALESCE(t.overtime_hours, 0) AS overtime_hours,
      t.matched_shift_guid
    FROM labor_time_entries t
    LEFT JOIN labor_jobs j ON j.guid = t.job_guid
    LEFT JOIN labor_employees e ON e.guid = t.employee_guid
    WHERE t.deleted = false
      AND COALESCE(j.area, '') <> 'Exclude'
      AND COALESCE(e.excluded, false) = false
      AND t.business_date >= ${historyStart}::date
      AND t.business_date <= ${end}::date
  `);
  const shifts = await db.execute(sql`
    SELECT
      s.guid,
      s.employee_guid,
      COALESCE(e.name, 'Unnamed employee') AS employee_name,
      COALESCE(NULLIF(j.area, ''), 'Admin/Other') AS area,
      COALESCE(j.role, '') AS role,
      COALESCE(j.title, '') AS title,
      s.local_date::text AS local_date,
      s.starts_at,
      s.ends_at
    FROM labor_scheduled_shifts s
    LEFT JOIN labor_jobs j ON j.guid = s.job_guid
    LEFT JOIN labor_employees e ON e.guid = s.employee_guid
    WHERE s.deleted = false
      AND COALESCE(j.area, '') <> 'Exclude'
      AND COALESCE(e.excluded, false) = false
      AND s.local_date >= ${historyStart}::date
      AND s.local_date <= ${end}::date
      AND s.starts_at IS NOT NULL
      AND s.ends_at IS NOT NULL
  `);
  const now = Date.now();
  const matched = new Set<string>();
  type Punch = {
    guid: string;
    employeeGuid: string;
    employeeName: string;
    area: string;
    role: string;
    title: string;
    businessDate: string;
    inAt: Date | null;
    outAt: Date | null;
    hours: number;
    overtime: number;
    matchedShift: string;
  };
  const punchRows: Punch[] = [];
  for (const row of punches.rows as Record<string, unknown>[]) {
    const matchedShift = String(row.matched_shift_guid || "");
    if (matchedShift) matched.add(matchedShift);
    punchRows.push({
      guid: String(row.guid),
      employeeGuid: String(row.employee_guid || ""),
      employeeName: String(row.employee_name || "Unnamed employee"),
      area: String(row.area || "Admin/Other"),
      role: String(row.role || ""),
      title: String(row.title || ""),
      businessDate: dayText(row.business_date),
      inAt: instant(row.in_at),
      outAt: instant(row.out_at),
      hours: Number(row.regular_hours) + Number(row.overtime_hours),
      overtime: Number(row.overtime_hours) || 0,
      matchedShift,
    });
  }
  const shiftByGuid = new Map<string, { endsAt: Date; startsAt: Date }>();
  const drafts: Draft[] = [];
  const inWindow = (date: string) => date >= start && date <= end;
  for (const row of shifts.rows as Record<string, unknown>[]) {
    const startsAt = instant(row.starts_at);
    const endsAt = instant(row.ends_at);
    const guid = String(row.guid);
    if (!startsAt || !endsAt) continue;
    shiftByGuid.set(guid, { startsAt, endsAt });
    const date = dayText(row.local_date);
    const area = String(row.area || "Admin/Other");
    if (!inWindow(date) || endsAt.getTime() > now || matched.has(guid)) continue;
    if (!on(enabled, area, "scheduled_no_punch")) continue;
    drafts.push({
      weekStart: mondayOf(date),
      flagDate: date,
      area,
      employeeGuid: String(row.employee_guid || "") || null,
      employeeName: String(row.employee_name || "Unnamed employee"),
      flagType: "scheduled_no_punch",
      details: `Possible cut or call-off. ${String(row.title || "Shift")} ${clock(startsAt)}–${clock(endsAt)}.`,
      sourceKey: guid,
    });
  }
  for (const punch of punchRows) {
    if (!inWindow(punch.businessDate)) continue;
    if (!punch.matchedShift && on(enabled, punch.area, "unscheduled_work")) {
      const startText = punch.inAt ? clock(punch.inAt) : "an unknown time";
      const endText = punch.outAt ? clock(punch.outAt) : "an open punch";
      drafts.push({
        weekStart: mondayOf(punch.businessDate),
        flagDate: punch.businessDate,
        area: punch.area,
        employeeGuid: punch.employeeGuid || null,
        employeeName: punch.employeeName,
        flagType: "unscheduled_work",
        details: `${punch.title || "Punch"} ${startText}–${endText}.`,
        sourceKey: punch.guid,
      });
    }
    const shift = punch.matchedShift ? shiftByGuid.get(punch.matchedShift) : undefined;
    if (shift && punch.outAt && on(enabled, punch.area, "left_early")) {
      const earlyMinutes = (shift.endsAt.getTime() - punch.outAt.getTime()) / 60000;
      if (earlyMinutes >= thresholds.leftEarlyMinutes) {
        drafts.push({
          weekStart: mondayOf(punch.businessDate),
          flagDate: punch.businessDate,
          area: punch.area,
          employeeGuid: punch.employeeGuid || null,
          employeeName: punch.employeeName,
          flagType: "left_early",
          details: `Clocked out at ${clock(punch.outAt)}. The shift was scheduled until ${clock(shift.endsAt)}.`,
          sourceKey: punch.guid,
        });
      }
    }
    if (punch.overtime > 0 && on(enabled, punch.area, "overtime")) {
      drafts.push({
        weekStart: mondayOf(punch.businessDate),
        flagDate: punch.businessDate,
        area: punch.area,
        employeeGuid: punch.employeeGuid || null,
        employeeName: punch.employeeName,
        flagType: "overtime",
        details: `${hoursText(punch.overtime)} overtime hours.`,
        sourceKey: punch.guid,
      });
    }
  }
  const trouble = new Map<string, Set<string>>();
  const remember = (week: string, area: string, employee: string) => {
    const key = `${week}|${area}`;
    const people = trouble.get(key) || new Set<string>();
    if (employee) people.add(employee);
    trouble.set(key, people);
  };
  for (const draft of drafts) {
    if (draft.flagType === "scheduled_no_punch" || draft.flagType === "left_early") {
      remember(draft.weekStart, draft.area, draft.employeeGuid || "");
    }
  }
  const storedTrouble = await db.execute(sql`
    SELECT week_start::text AS week_start, area, employee_guid
    FROM labor_flags
    WHERE flag_type IN ('scheduled_no_punch', 'left_early')
      AND week_start >= ${mondayOf(start)}::date
      AND week_start <= ${mondayOf(end)}::date
  `);
  for (const row of storedTrouble.rows as { week_start?: string; area?: string; employee_guid?: string }[]) {
    remember(dayText(row.week_start), String(row.area || ""), String(row.employee_guid || ""));
  }
  const byDay = new Map<string, Punch[]>();
  for (const punch of punchRows) {
    if (!inWindow(punch.businessDate) || !punch.employeeGuid) continue;
    if (punch.role !== "Manager" && punch.role !== "Lead/Supervisor") continue;
    const key = `${punch.employeeGuid}|${punch.businessDate}|${punch.area}`;
    const list = byDay.get(key) || [];
    list.push(punch);
    byDay.set(key, list);
  }
  for (const list of byDay.values()) {
    const sample = list[0];
    if (!on(enabled, sample.area, "lead_double")) continue;
    const hours = list.reduce((sum, punch) => sum + punch.hours, 0);
    if (list.length < thresholds.leadPunches && hours < thresholds.leadHours) continue;
    const others = trouble.get(`${mondayOf(sample.businessDate)}|${sample.area}`);
    if (!others || [...others].every((guid) => guid === sample.employeeGuid)) continue;
    drafts.push({
      weekStart: mondayOf(sample.businessDate),
      flagDate: sample.businessDate,
      area: sample.area,
      employeeGuid: sample.employeeGuid,
      employeeName: sample.employeeName,
      flagType: "lead_double",
      details: `Worked ${list.length} punches and ${hoursText(hours)} hours, in a week when someone else in ${sample.area} had a possible cut or call-off, or left early.`,
      sourceKey: `${sample.employeeGuid}|${sample.businessDate}|${sample.area}`,
    });
  }
  const today = easternToday();
  const seenWeeks = new Set<string>();
  for (let cursor = mondayOf(start); cursor <= end; cursor = addDays(cursor, 7)) {
    const weekEnd = addDays(cursor, 6);
    if (weekEnd >= today || !weekOverlapsSlow(cursor, thresholds)) continue;
    seenWeeks.add(cursor);
  }
  const activeEmployees = await db.execute(sql`
    SELECT guid, name
    FROM labor_employees
    WHERE active = true AND deleted = false AND COALESCE(excluded, false) = false
  `);
  const activeNames = new Map<string, string>();
  for (const row of activeEmployees.rows as { guid?: string; name?: string }[]) {
    if (row.guid) activeNames.set(String(row.guid), String(row.name || "Unnamed employee"));
  }
  for (const weekStart of seenWeeks) {
    const weekEnd = addDays(weekStart, 6);
    const lookbackStart = addDays(weekStart, -thresholds.slowLookbackDays);
    const recentCount = new Map<string, number>();
    const worked = new Set<string>();
    for (const punch of punchRows) {
      if (!punch.employeeGuid || !activeNames.has(punch.employeeGuid)) continue;
      const key = `${punch.employeeGuid}|${punch.area}`;
      if (punch.businessDate >= lookbackStart && punch.businessDate < weekStart) {
        recentCount.set(key, (recentCount.get(key) || 0) + 1);
      }
      if (punch.businessDate >= weekStart && punch.businessDate <= weekEnd) worked.add(key);
    }
    for (const [key, count] of recentCount) {
      if (count < thresholds.slowMinimumShifts || worked.has(key)) continue;
      const split = key.lastIndexOf("|");
      const employeeGuid = key.slice(0, split);
      const area = key.slice(split + 1);
      if (!on(enabled, area, "slow_season")) continue;
      drafts.push({
        weekStart,
        flagDate: weekStart,
        area,
        employeeGuid,
        employeeName: activeNames.get(employeeGuid) || "Unnamed employee",
        flagType: "slow_season",
        details: `No punches in ${area} this week. This person is active in Toast and worked ${count} times in ${area} during the prior ${thresholds.slowLookbackDays} days.`,
        sourceKey: `${employeeGuid}|${weekStart}|${area}`,
      });
    }
  }
  if (on(enabled, "Front of House", "dinner_staffing")) {
    const dinner = await dinnerReport(start, end);
    for (const night of dinner.rows) {
      if (!night.highlight) continue;
      const reasons: string[] = [];
      if (night.coversPerServer != null && night.coversPerServer > 16) reasons.push(`${hoursText(night.coversPerServer)} covers per server`);
      if (night.serverDiff < 0) reasons.push(`${Math.abs(night.serverDiff)} server${night.serverDiff === -1 ? "" : "s"} under the recommendation`);
      if (night.backServerDiff < 0) reasons.push(`${Math.abs(night.backServerDiff)} back server${night.backServerDiff === -1 ? "" : "s"} under the recommendation`);
      if (night.hostDiff < 0) reasons.push(`${Math.abs(night.hostDiff)} host${night.hostDiff === -1 ? "" : "s"} under the recommendation`);
      drafts.push({
        weekStart: mondayOf(night.date),
        flagDate: night.date,
        area: "Front of House",
        employeeGuid: null,
        employeeName: "J's dinner",
        flagType: "dinner_staffing",
        details: `${night.covers} covers. ${reasons.join("; ") || "Staffing was below the recommendation."}`,
        sourceKey: night.date,
      });
    }
  }
  const slowKeys = drafts.filter((draft) => draft.flagType === "slow_season").map((draft) => draft.sourceKey);
  await replaceOpenSlowFlags([...seenWeeks], slowKeys);
  const inserted = await insertFlags(drafts);
  console.log(`[Labor] flags ${start} through ${end}: ${inserted} new, ${drafts.length} considered`);
  return { inserted };
}

type SummaryFlag = {
  area: string;
  flagDate: string;
  employeeGuid: string;
  employeeName: string;
  flagType: string;
  details: string;
};

type CutRow = {
  employeeGuid: string;
  employeeName: string;
  weekCount: number;
  seasonCount: number;
};

async function leftEarlyCuts(weekStart: string): Promise<{ seasonStart: string; seasonEnd: string; rows: CutRow[] }> {
  const weekEnd = addDays(weekStart, 6);
  const season = seasonToDate(weekEnd, await readThresholds());
  const result = await db.execute(sql`
    SELECT employee_guid, employee_name, flag_date::text AS flag_date
    FROM labor_flags
    WHERE flag_type = 'left_early'
      AND flag_date >= ${season.start}::date
      AND flag_date <= ${season.end}::date
  `);
  const people = new Map<string, { guid: string; name: string; latest: string; weekCount: number; seasonCount: number }>();
  for (const row of result.rows as { employee_guid?: string; employee_name?: string; flag_date?: string }[]) {
    const guid = String(row.employee_guid || row.employee_name || "");
    const date = dayText(row.flag_date);
    const current = people.get(guid) || { guid, name: String(row.employee_name || "Unnamed employee"), latest: "", weekCount: 0, seasonCount: 0 };
    if (date >= current.latest) {
      current.latest = date;
      current.name = String(row.employee_name || current.name);
    }
    current.seasonCount += 1;
    if (date >= weekStart && date <= weekEnd) current.weekCount += 1;
    people.set(guid, current);
  }
  const rows = [...people.values()]
    .filter((person) => person.weekCount > 0)
    .map((person) => ({ employeeGuid: person.guid, employeeName: person.name, weekCount: person.weekCount, seasonCount: person.seasonCount }))
    .sort((a, b) => b.weekCount - a.weekCount || a.employeeName.localeCompare(b.employeeName));
  return { seasonStart: season.start, seasonEnd: season.end, rows };
}

async function weekSummary(weekStart: string) {
  const weekEnd = addDays(weekStart, 6);
  const departments = await departmentReport(weekStart, weekEnd, "range");
  const dinner = await dinnerReport(weekStart, weekEnd);
  const flags = await db.execute(sql`
    SELECT area, flag_date::text AS flag_date, employee_guid, employee_name, flag_type, details
    FROM labor_flags
    WHERE week_start = ${weekStart}::date
    ORDER BY area, flag_date, employee_name, flag_type
  `);
  const cuts = await leftEarlyCuts(weekStart);
  return {
    weekStart,
    weekEnd,
    departments: departments.rows,
    dinner,
    flags: (flags.rows as Record<string, unknown>[]).map((row) => ({
      area: String(row.area || ""),
      flagDate: dayText(row.flag_date),
      employeeGuid: String(row.employee_guid || ""),
      employeeName: String(row.employee_name || ""),
      flagType: String(row.flag_type || ""),
      details: String(row.details || ""),
    })),
    cuts,
  };
}

function summaryText(summary: Awaited<ReturnType<typeof weekSummary>>): { text: string; html: string } {
  const lines: string[] = [`Labor summary for ${summary.weekStart} through ${summary.weekEnd}.`];
  lines.push("", "Departments");
  for (const row of summary.departments) {
    lines.push(`${row.area}: scheduled ${hoursText(row.scheduledHours)} h, actual ${hoursText(row.actualHours)} h, labor ${moneyText(row.laborDollars, row.laborEstimated)}, labor ${percentText(row.laborPercent)}, overtime ${hoursText(row.overtimeHours)} h.`);
  }
  lines.push("", "J's dinner");
  if (!summary.dinner.mapped) {
    lines.push("J's dinner is waiting for a revenue center mapped to Front of House.");
  } else if (summary.dinner.rows.length === 0) {
    lines.push("No open dinner nights this week.");
  } else {
    for (const night of summary.dinner.rows) {
      if (!night.highlight) {
        lines.push(`${night.date}: ${night.covers} covers.`);
        continue;
      }
      const reasons: string[] = [];
      if (night.coversPerServer != null && night.coversPerServer > 16) reasons.push(`${hoursText(night.coversPerServer)} covers per server`);
      if (night.serverDiff < 0) reasons.push("servers below the recommendation");
      if (night.backServerDiff < 0) reasons.push("back servers below the recommendation");
      if (night.hostDiff < 0) reasons.push("hosts below the recommendation");
      lines.push(`${night.date}: ${night.covers} covers. Highlighted because ${reasons.join("; ")}.`);
    }
  }
  const counts = new Map<string, number>();
  for (const flag of summary.flags) {
    const key = `${flag.area}|${flag.flagType}`;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  lines.push("", "Flags");
  if (counts.size === 0) lines.push("No flags this week.");
  for (const [key, count] of [...counts.entries()].sort()) {
    const [area, type] = key.split("|");
    lines.push(`${area}, ${FLAG_LABELS[type as FlagType] || type}: ${count}`);
  }
  const listed = summary.flags.filter((flag) => flag.flagType !== "left_early");
  lines.push("", "Individual flags");
  if (listed.length === 0) lines.push("None.");
  for (const flag of listed) {
    lines.push(`${flag.flagDate}: ${flag.employeeName}, ${FLAG_LABELS[flag.flagType as FlagType] || flag.flagType}, ${flag.area}.`);
  }
  lines.push("", "Left early");
  if (summary.cuts.rows.length === 0) lines.push("None.");
  for (const row of summary.cuts.rows) {
    lines.push(`${row.employeeName}: ${row.weekCount} this week, ${row.seasonCount} since ${summary.cuts.seasonStart}.`);
  }
  const slow = summary.flags.filter((flag) => flag.flagType === "slow_season");
  lines.push("", "Below the slow-season minimum");
  if (slow.length === 0) lines.push("None.");
  for (const flag of slow) lines.push(`${flag.employeeName}, ${flag.area}.`);
  lines.push("", `Labor page: ${LABOR_LINK}`);
  const text = lines.join("\n");
  const html = `<div style="font-family:sans-serif;color:#111;max-width:720px;">${lines.map((line) => `<p>${escapeHtml(line) || "&nbsp;"}</p>`).join("")}</div>`;
  return { text, html };
}

async function sendMessage(to: string[], subject: string, summary: Awaited<ReturnType<typeof weekSummary>>) {
  const apiKey = process.env.SENDGRID_API_KEY;
  if (!apiKey) throw new Error("Email is not configured.");
  const body = summaryText(summary);
  sgMail.setApiKey(apiKey);
  await sgMail.send({
    to,
    from: { email: process.env.SENDGRID_FROM_EMAIL || TEST_RECIPIENT, name: "Nashoba Experience" },
    subject,
    text: body.text,
    html: body.html,
  });
}

export async function sendWeeklyLaborEmail(options?: { test?: boolean }): Promise<{ sent: boolean; reason: string }> {
  await ensureFlagTables();
  const week = lastFullWeek();
  const subject = `${options?.test ? "Test: " : ""}Labor week of ${week.start}`;
  if (options?.test) {
    await sendMessage([TEST_RECIPIENT], subject, await weekSummary(week.start));
    console.log(`[Labor] Test weekly email sent to ${TEST_RECIPIENT} for ${week.start}`);
    return { sent: true, reason: "Test email sent." };
  }
  const saved = await db.execute(sql`SELECT emails FROM labor_weekly_recipients WHERE id = 'default'`);
  const recipients = parseEmails(String((saved.rows[0] as { emails?: string } | undefined)?.emails || ""));
  if (recipients.length === 0) return { sent: false, reason: "No recipients are saved." };
  const key = `labor-weekly-${week.start}`;
  const inserted = await db.execute(sql`
    INSERT INTO accounting_attention_notices (notice_key, subject)
    VALUES (${key}, ${subject})
    ON CONFLICT (notice_key) DO NOTHING
    RETURNING notice_key
  `);
  if (!inserted.rows[0]) return { sent: false, reason: "This week was already sent." };
  try {
    await sendMessage(recipients, subject, await weekSummary(week.start));
    console.log(`[Labor] Weekly email sent for ${week.start} to ${recipients.length} recipient(s).`);
    return { sent: true, reason: "Weekly email sent." };
  } catch (error) {
    await db.execute(sql`DELETE FROM accounting_attention_notices WHERE notice_key = ${key}`);
    console.error("[Labor] Weekly email was not sent:", messageOf(error));
    throw error;
  }
}

function nextMondaySevenEastern(): number {
  const today = easternToday();
  const weekday = weekdayOf(today);
  let daysUntil = (1 - weekday + 7) % 7;
  const now = new Date();
  const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23" }).format(now));
  const minute = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", minute: "numeric" }).format(now));
  if (daysUntil === 0 && hour * 60 + minute >= 7 * 60) daysUntil = 7;
  const targetDate = addDays(today, daysUntil);
  const guess = new Date(`${targetDate}T12:00:00Z`);
  const guessHour = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23" }).format(guess));
  const guessMinute = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", minute: "numeric" }).format(guess));
  return guess.getTime() + ((7 * 60) - (guessHour * 60 + guessMinute)) * 60000;
}

export function scheduleLaborWeeklyEmail() {
  const scheduleNext = () => {
    const when = nextMondaySevenEastern();
    const waitMs = Math.max(1000, when - Date.now());
    console.log(`[Labor] Next weekly email at ${new Date(when).toLocaleString("en-US", { timeZone: "America/New_York" })} Eastern`);
    setTimeout(() => {
      sendWeeklyLaborEmail()
        .catch((error) => console.error("[Labor] weekly email failed:", messageOf(error)))
        .finally(scheduleNext);
    }, waitMs);
  };
  scheduleNext();
}

export function registerLaborFlagRoutes(router: Router) {
  const isAdmin = requirePlatformRole(["super_admin"]);

  router.get("/labor/flags", isAdmin, async (req, res) => {
    try {
      await ensureFlagTables();
      const week = String(req.query.week || "");
      const area = String(req.query.area || "");
      const type = String(req.query.type || "");
      const status = String(req.query.status || "");
      const result = await db.execute(sql`
        SELECT id, week_start::text AS week_start, flag_date::text AS flag_date, area, employee_name,
               flag_type, details, status, reviewer_note
        FROM labor_flags
        WHERE (${week} = '' OR week_start = NULLIF(${week}, '')::date)
          AND (${area} = '' OR area = ${area})
          AND (${type} = '' OR flag_type = ${type})
          AND (${status} = '' OR status = ${status})
        ORDER BY flag_date DESC, area, employee_name
        LIMIT 1000
      `);
      const weeks = await db.execute(sql`
        SELECT DISTINCT week_start::text AS week_start FROM labor_flags ORDER BY week_start DESC LIMIT 60
      `);
      res.json({
        flags: result.rows,
        weeks: (weeks.rows as { week_start?: string }[]).map((row) => dayText(row.week_start)),
        areas: FLAG_AREAS,
        types: FLAG_TYPES.map((id) => ({ id, label: FLAG_LABELS[id] })),
      });
    } catch (error) {
      console.error("[Labor] flags:", messageOf(error));
      res.status(500).json({ message: "Flags could not be read." });
    }
  });

  router.put("/labor/flags/:id", isAdmin, async (req, res) => {
    try {
      await ensureFlagTables();
      const id = String(req.params.id || "");
      const status = String(req.body?.status || "");
      const note = String(req.body?.note || "").slice(0, 500);
      if (!/^[0-9a-f-]{36}$/i.test(id) || (status !== "Open" && status !== "Reviewed")) {
        res.status(400).json({ message: "Choose Open or Reviewed." });
        return;
      }
      const updated = await db.execute(sql`
        UPDATE labor_flags
        SET status = ${status}, reviewer_note = ${note}, updated_at = now()
        WHERE id = ${id}
        RETURNING id, week_start::text AS week_start, flag_date::text AS flag_date, area, employee_name,
                  flag_type, details, status, reviewer_note
      `);
      if (!updated.rows[0]) {
        res.status(404).json({ message: "That flag was not found." });
        return;
      }
      res.json(updated.rows[0]);
    } catch (error) {
      console.error("[Labor] save flag:", messageOf(error));
      res.status(500).json({ message: "The flag was not saved." });
    }
  });

  router.get("/labor/flag-settings", isAdmin, async (_req, res) => {
    try {
      const thresholds = await readThresholds();
      const enabled = await readEnabled();
      res.json({
        areas: FLAG_AREAS,
        types: FLAG_TYPES.map((id) => ({ id, label: FLAG_LABELS[id] })),
        enabled: FLAG_AREAS.flatMap((area) => FLAG_TYPES.map((type) => ({
          area,
          flagType: type,
          enabled: enabled.get(`${area}|${type}`) === true,
        }))),
        thresholds,
      });
    } catch (error) {
      console.error("[Labor] flag settings:", messageOf(error));
      res.status(500).json({ message: "Flag settings could not be read." });
    }
  });

  router.put("/labor/flag-settings", isAdmin, async (req, res) => {
    try {
      await ensureFlagTables();
      const enabled = Array.isArray(req.body?.enabled) ? req.body.enabled : null;
      const thresholds = req.body?.thresholds || {};
      const minutes = Number(thresholds.leftEarlyMinutes);
      const punches = Number(thresholds.leadPunches);
      const leadHours = Number(thresholds.leadHours);
      const lookback = Number(thresholds.slowLookbackDays);
      const minimumShifts = Number(thresholds.slowMinimumShifts);
      const startMonth = Number(thresholds.slowStartMonth);
      const endMonth = Number(thresholds.slowEndMonth);
      if (!enabled || !Number.isInteger(minutes) || minutes < 0 || !Number.isInteger(punches) || punches < 1
        || !Number.isFinite(leadHours) || leadHours < 0 || !Number.isInteger(lookback) || lookback < 1
        || !Number.isInteger(minimumShifts) || minimumShifts < 1
        || !Number.isInteger(startMonth) || startMonth < 1 || startMonth > 12
        || !Number.isInteger(endMonth) || endMonth < 1 || endMonth > 12) {
        res.status(400).json({ message: "Check the thresholds and try again." });
        return;
      }
      for (const item of enabled) {
        const area = String(item?.area || "");
        const type = String(item?.flagType || "");
        if (!FLAG_AREAS.includes(area as (typeof FLAG_AREAS)[number]) || !FLAG_TYPES.includes(type as FlagType)) continue;
        await db.execute(sql`
          INSERT INTO labor_flag_settings (area, flag_type, enabled)
          VALUES (${area}, ${type}, ${item.enabled === true})
          ON CONFLICT (area, flag_type) DO UPDATE SET enabled = ${item.enabled === true}
        `);
      }
      await db.execute(sql`
        UPDATE labor_flag_thresholds
        SET left_early_minutes = ${minutes},
            lead_punches = ${punches},
            lead_hours = ${leadHours},
            slow_lookback_days = ${lookback},
            slow_minimum_shifts = ${minimumShifts},
            slow_start_month = ${startMonth},
            slow_end_month = ${endMonth}
        WHERE id = 'default'
      `);
      res.json({ saved: true });
    } catch (error) {
      console.error("[Labor] save flag settings:", messageOf(error));
      res.status(500).json({ message: "Flag settings were not saved." });
    }
  });

  router.get("/labor/flag-cuts", isAdmin, async (req, res) => {
    try {
      await ensureFlagTables();
      const week = String(req.query.week || "") || lastFullWeek().start;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(week)) {
        res.status(400).json({ message: "Choose a week." });
        return;
      }
      const cuts = await leftEarlyCuts(mondayOf(week));
      res.json({ weekStart: mondayOf(week), weekEnd: addDays(mondayOf(week), 6), ...cuts });
    } catch (error) {
      console.error("[Labor] flag cuts:", messageOf(error));
      res.status(500).json({ message: "Cuts by employee could not be read." });
    }
  });

  router.get("/labor/weekly-notice", isAdmin, async (_req, res) => {
    try {
      await ensureFlagTables();
      const result = await db.execute(sql`SELECT emails FROM labor_weekly_recipients WHERE id = 'default'`);
      res.json({ emails: String((result.rows[0] as { emails?: string } | undefined)?.emails || "") });
    } catch (error) {
      console.error("[Labor] weekly notice:", messageOf(error));
      res.status(500).json({ message: "The recipient list could not be read." });
    }
  });

  router.put("/labor/weekly-notice", isAdmin, async (req, res) => {
    try {
      await ensureFlagTables();
      const emails = parseEmails(String(req.body?.emails || "")).join(", ");
      await db.execute(sql`
        INSERT INTO labor_weekly_recipients (id, emails)
        VALUES ('default', ${emails})
        ON CONFLICT (id) DO UPDATE SET emails = ${emails}
      `);
      res.json({ emails });
    } catch (error) {
      const message = messageOf(error);
      console.error("[Labor] save weekly notice:", message);
      res.status(400).json({ message: message.includes("email") ? message : "The recipient list was not saved." });
    }
  });

  router.post("/labor/weekly-notice/test", isAdmin, async (_req, res) => {
    try {
      const result = await sendWeeklyLaborEmail({ test: true });
      res.json(result);
    } catch (error) {
      console.error("[Labor] test email:", messageOf(error));
      res.status(500).json({ message: "The test email was not sent." });
    }
  });
}
