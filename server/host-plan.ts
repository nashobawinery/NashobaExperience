import { and, eq, gte, lte } from "drizzle-orm";
import { Router, type Request, type Response } from "express";
import { mediaHostPlanDates, mediaHostPlanHours, mediaSpecialEvents } from "@shared/schema";
import { db } from "./db";

export type HostProgram = "food-truck" | "music";

type HourSlot = { weekday: number; startTime: string; endTime: string };

const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function defaultHours(program: HostProgram): HourSlot[] {
  const blank = () => WEEKDAY_NAMES.map((_, weekday) => ({ weekday, startTime: "", endTime: "" }));
  const hours = blank();
  if (program === "food-truck") {
    hours[0] = { weekday: 0, startTime: "11:00", endTime: "17:30" };
    hours[5] = { weekday: 5, startTime: "16:00", endTime: "19:00" };
    hours[6] = { weekday: 6, startTime: "11:00", endTime: "18:30" };
  } else {
    hours[0] = { weekday: 0, startTime: "13:00", endTime: "16:00" };
    hours[6] = { weekday: 6, startTime: "13:00", endTime: "16:00" };
  }
  return hours;
}

function parseHours(raw: string | null | undefined, program: HostProgram): HourSlot[] {
  const fallback = defaultHours(program);
  try {
    const parsed = JSON.parse(raw || "[]");
    if (!Array.isArray(parsed)) return fallback;
    return fallback.map((slot) => {
      const found = parsed.find((item) => item && Number(item.weekday) === slot.weekday);
      const startTime = typeof found?.startTime === "string" ? found.startTime : slot.startTime;
      const endTime = typeof found?.endTime === "string" ? found.endTime : slot.endTime;
      return { weekday: slot.weekday, startTime, endTime };
    });
  } catch {
    return fallback;
  }
}

function isProgram(value: string): value is HostProgram {
  return value === "food-truck" || value === "music";
}

function weekdayOf(ymd: string): number {
  const [year, month, day] = ymd.split("-").map(Number);
  return new Date(year, month - 1, day).getDay();
}

export async function blockedHostDates(program: HostProgram): Promise<Map<string, string>> {
  const rows = await db.select({
    eventDate: mediaSpecialEvents.eventDate,
    title: mediaSpecialEvents.title,
    blockFoodTrucks: mediaSpecialEvents.blockFoodTrucks,
    blockMusic: mediaSpecialEvents.blockMusic,
  }).from(mediaSpecialEvents).where(eq(mediaSpecialEvents.isActive, true));
  const blocked = new Map<string, string>();
  for (const row of rows) {
    const blocks = program === "food-truck" ? row.blockFoodTrucks : row.blockMusic;
    if (blocks && !blocked.has(row.eventDate)) blocked.set(row.eventDate, row.title);
  }
  return blocked;
}

export async function datesInRange(program: HostProgram, startDate: string, endDate: string) {
  return db.select().from(mediaHostPlanDates).where(and(
    eq(mediaHostPlanDates.program, program),
    gte(mediaHostPlanDates.planDate, startDate),
    lte(mediaHostPlanDates.planDate, endDate),
  ));
}

export async function planHoursForDate(program: HostProgram, date: string): Promise<{ startTime: string; endTime: string } | null> {
  const [row] = await db.select().from(mediaHostPlanDates).where(and(
    eq(mediaHostPlanDates.program, program),
    eq(mediaHostPlanDates.planDate, date),
  ));
  if (!row) return null;
  return { startTime: row.startTime, endTime: row.endTime };
}

async function loadHours(program: HostProgram): Promise<HourSlot[]> {
  const [row] = await db.select().from(mediaHostPlanHours).where(eq(mediaHostPlanHours.program, program));
  if (!row) {
    const hours = defaultHours(program);
    await db.insert(mediaHostPlanHours).values({ program, hours: JSON.stringify(hours) });
    return hours;
  }
  return parseHours(row.hours, program);
}

const router = Router();

function requireAuth(req: Request, res: Response, next: Function) {
  const sess = req.session as any;
  if (!sess.platformAuth?.platformUserId) return res.status(401).json({ error: "Not authenticated" });
  next();
}

router.get("/api/media/host-plan/:program", requireAuth, async (req, res) => {
  try {
    if (!isProgram(req.params.program)) return res.status(400).json({ error: "Unknown plan" });
    const program = req.params.program;
    const [hours, dates, blocked] = await Promise.all([
      loadHours(program),
      db.select().from(mediaHostPlanDates).where(eq(mediaHostPlanDates.program, program)),
      blockedHostDates(program),
    ]);
    res.json({
      hours,
      dates: dates.map((row) => ({ date: row.planDate, startTime: row.startTime, endTime: row.endTime })).sort((a, b) => a.date.localeCompare(b.date)),
      blocked: Array.from(blocked.entries()).map(([date, title]) => ({ date, title })),
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.put("/api/media/host-plan/:program/hours", requireAuth, async (req, res) => {
  try {
    if (!isProgram(req.params.program)) return res.status(400).json({ error: "Unknown plan" });
    const program = req.params.program;
    const hours = parseHours(JSON.stringify(req.body?.hours || []), program);
    await db.insert(mediaHostPlanHours).values({ program, hours: JSON.stringify(hours) }).onConflictDoUpdate({
      target: mediaHostPlanHours.program,
      set: { hours: JSON.stringify(hours) },
    });
    const existing = await db.select().from(mediaHostPlanDates).where(eq(mediaHostPlanDates.program, program));
    for (const row of existing) {
      const slot = hours[weekdayOf(row.planDate)];
      if (!slot?.startTime || !slot.endTime) continue;
      if (row.startTime === slot.startTime && row.endTime === slot.endTime) continue;
      await db.update(mediaHostPlanDates).set({ startTime: slot.startTime, endTime: slot.endTime }).where(eq(mediaHostPlanDates.id, row.id));
    }
    res.json({ hours });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.post("/api/media/host-plan/:program/dates", requireAuth, async (req, res) => {
  try {
    if (!isProgram(req.params.program)) return res.status(400).json({ error: "Unknown plan" });
    const program = req.params.program;
    const date = String(req.body?.date || "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(400).json({ error: "Choose a date" });
    const [existing] = await db.select().from(mediaHostPlanDates).where(and(
      eq(mediaHostPlanDates.program, program),
      eq(mediaHostPlanDates.planDate, date),
    ));
    if (existing) {
      await db.delete(mediaHostPlanDates).where(eq(mediaHostPlanDates.id, existing.id));
      return res.json({ selected: false });
    }
    const blocked = await blockedHostDates(program);
    if (blocked.has(date)) return res.status(409).json({ error: `${blocked.get(date)} blocks this day` });
    const hours = await loadHours(program);
    const slot = hours[weekdayOf(date)];
    if (!slot?.startTime || !slot.endTime) {
      return res.status(400).json({ error: `Set the hours for ${WEEKDAY_NAMES[weekdayOf(date)]} first` });
    }
    await db.insert(mediaHostPlanDates).values({
      program,
      planDate: date,
      startTime: slot.startTime,
      endTime: slot.endTime,
    });
    res.json({ selected: true, startTime: slot.startTime, endTime: slot.endTime });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

export default router;
