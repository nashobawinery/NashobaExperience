import { and, eq, gte, lte } from "drizzle-orm";
import { Router, type Request, type Response } from "express";
import { mediaFoodTruckEvents, mediaFoodTrucks, mediaHostPlanDates, mediaHostPlanHours, mediaMusicEvents, mediaMusicians, mediaSpecialEvents } from "@shared/schema";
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

type BookedRow = { id: number; date: string; title: string; startTime: string; endTime: string | null; location: string | null };
type PlanRow = { date: string; startTime: string; endTime: string };
type EventRow = BookedRow & { blockMusic: boolean; blockFoodTrucks: boolean };
type ActivityCheck = { severity: "conflict" | "notice" | "open"; date: string; kind: string; message: string };

function todayYmd(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function formatLongDate(ymd: string): string {
  const [year, month, day] = ymd.split("-").map(Number);
  return new Date(year, month - 1, day).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
}

function groupByDate<T extends { date: string }>(rows: T[]): Map<string, T[]> {
  const grouped = new Map<string, T[]>();
  for (const row of rows) {
    const list = grouped.get(row.date) || [];
    list.push(row);
    grouped.set(row.date, list);
  }
  return grouped;
}

function buildActivityChecks(input: {
  today: string;
  musicPlan: PlanRow[];
  foodTruckPlan: PlanRow[];
  musicBooked: BookedRow[];
  foodTruckBooked: BookedRow[];
  events: EventRow[];
  musicBlocked: Map<string, string>;
  foodTruckBlocked: Map<string, string>;
}): ActivityCheck[] {
  const checks: ActivityCheck[] = [];
  const musicByDate = groupByDate(input.musicBooked);
  const trucksByDate = groupByDate(input.foodTruckBooked);
  const musicPlanned = new Set(input.musicPlan.map((row) => row.date));
  const trucksPlanned = new Set(input.foodTruckPlan.map((row) => row.date));

  for (const [date, rows] of Array.from(musicByDate.entries())) {
    if (rows.length > 1) {
      checks.push({ severity: "conflict", date, kind: "music-double-booked", message: `${formatLongDate(date)} has ${rows.length} music bookings: ${rows.map((row) => row.title).join(", ")}.` });
    }
  }
  for (const [date, rows] of Array.from(trucksByDate.entries())) {
    if (rows.length > 1) {
      checks.push({ severity: "conflict", date, kind: "truck-double-booked", message: `${formatLongDate(date)} has ${rows.length} food trucks: ${rows.map((row) => row.title).join(", ")}.` });
    }
  }

  for (const event of input.events) {
    const music = musicByDate.get(event.date) || [];
    const trucks = trucksByDate.get(event.date) || [];
    if (event.blockMusic && music.length > 0) {
      checks.push({ severity: "conflict", date: event.date, kind: "music-blocked-but-booked", message: `${event.title} blocks music on ${formatLongDate(event.date)}, and ${music.map((row) => row.title).join(", ")} is still booked.` });
    } else if (!event.blockMusic && music.length > 0 && event.date >= input.today) {
      checks.push({ severity: "notice", date: event.date, kind: "event-shares-music", message: `${event.title} shares ${formatLongDate(event.date)} with ${music.map((row) => row.title).join(", ")}. Block music on the event if this should be a quiet day.` });
    }
    if (event.blockFoodTrucks && trucks.length > 0) {
      checks.push({ severity: "conflict", date: event.date, kind: "truck-blocked-but-booked", message: `${event.title} blocks food trucks on ${formatLongDate(event.date)}, and ${trucks.map((row) => row.title).join(", ")} is still booked.` });
    } else if (!event.blockFoodTrucks && trucks.length > 0 && event.date >= input.today) {
      checks.push({ severity: "notice", date: event.date, kind: "event-shares-truck", message: `${event.title} shares ${formatLongDate(event.date)} with ${trucks.map((row) => row.title).join(", ")}. Block food trucks on the event if a truck should not come that day.` });
    }
    if (event.blockMusic && musicPlanned.has(event.date) && music.length === 0) {
      checks.push({ severity: "notice", date: event.date, kind: "music-plan-blocked", message: `${formatLongDate(event.date)} is on the music plan, but ${event.title} blocks music. Invitations skip that day.` });
    }
    if (event.blockFoodTrucks && trucksPlanned.has(event.date) && trucks.length === 0) {
      checks.push({ severity: "notice", date: event.date, kind: "truck-plan-blocked", message: `${formatLongDate(event.date)} is on the food truck plan, but ${event.title} blocks food trucks. Invitations skip that day.` });
    }
  }

  for (const row of input.musicPlan) {
    if (row.date < input.today || musicByDate.has(row.date) || input.musicBlocked.has(row.date)) continue;
    checks.push({ severity: "open", date: row.date, kind: "music-open", message: `${formatLongDate(row.date)} is planned for music and still needs a musician.` });
  }
  for (const row of input.foodTruckPlan) {
    if (row.date < input.today || trucksByDate.has(row.date) || input.foodTruckBlocked.has(row.date)) continue;
    checks.push({ severity: "open", date: row.date, kind: "truck-open", message: `${formatLongDate(row.date)} is planned for a food truck and still needs a vendor.` });
  }

  const rank = { conflict: 0, notice: 1, open: 2 };
  return checks.sort((a, b) => rank[a.severity] - rank[b.severity] || a.date.localeCompare(b.date));
}

router.get("/api/media/activities-plan", requireAuth, async (_req, res) => {
  try {
    const [musicRows, truckRows, eventRows, musicPlanRows, truckPlanRows, musicHours, foodTruckHours, musicBlocked, foodTruckBlocked] = await Promise.all([
      db.select({
        id: mediaMusicEvents.id,
        date: mediaMusicEvents.eventDate,
        title: mediaMusicEvents.title,
        name: mediaMusicians.name,
        startTime: mediaMusicEvents.startTime,
        endTime: mediaMusicEvents.endTime,
        location: mediaMusicEvents.location,
      }).from(mediaMusicEvents).leftJoin(mediaMusicians, eq(mediaMusicEvents.musicianId, mediaMusicians.id)).where(eq(mediaMusicEvents.isActive, true)),
      db.select({
        id: mediaFoodTruckEvents.id,
        date: mediaFoodTruckEvents.eventDate,
        title: mediaFoodTruckEvents.title,
        name: mediaFoodTrucks.name,
        startTime: mediaFoodTruckEvents.startTime,
        endTime: mediaFoodTruckEvents.endTime,
        location: mediaFoodTruckEvents.location,
      }).from(mediaFoodTruckEvents).leftJoin(mediaFoodTrucks, eq(mediaFoodTruckEvents.foodTruckId, mediaFoodTrucks.id)).where(eq(mediaFoodTruckEvents.isActive, true)),
      db.select({
        id: mediaSpecialEvents.id,
        date: mediaSpecialEvents.eventDate,
        title: mediaSpecialEvents.title,
        startTime: mediaSpecialEvents.startTime,
        endTime: mediaSpecialEvents.endTime,
        location: mediaSpecialEvents.location,
        blockMusic: mediaSpecialEvents.blockMusic,
        blockFoodTrucks: mediaSpecialEvents.blockFoodTrucks,
      }).from(mediaSpecialEvents).where(eq(mediaSpecialEvents.isActive, true)),
      db.select().from(mediaHostPlanDates).where(eq(mediaHostPlanDates.program, "music")),
      db.select().from(mediaHostPlanDates).where(eq(mediaHostPlanDates.program, "food-truck")),
      loadHours("music"),
      loadHours("food-truck"),
      blockedHostDates("music"),
      blockedHostDates("food-truck"),
    ]);

    const musicBooked: BookedRow[] = musicRows.map((row) => ({
      id: row.id,
      date: row.date,
      title: row.name || row.title,
      startTime: row.startTime,
      endTime: row.endTime,
      location: row.location,
    }));
    const foodTruckBooked: BookedRow[] = truckRows.map((row) => ({
      id: row.id,
      date: row.date,
      title: row.name || row.title,
      startTime: row.startTime,
      endTime: row.endTime,
      location: row.location,
    }));
    const events: EventRow[] = eventRows.map((row) => ({ ...row }));
    const musicPlan: PlanRow[] = musicPlanRows.map((row) => ({ date: row.planDate, startTime: row.startTime, endTime: row.endTime }));
    const foodTruckPlan: PlanRow[] = truckPlanRows.map((row) => ({ date: row.planDate, startTime: row.startTime, endTime: row.endTime }));
    const checks = buildActivityChecks({
      today: todayYmd(),
      musicPlan,
      foodTruckPlan,
      musicBooked,
      foodTruckBooked,
      events,
      musicBlocked,
      foodTruckBlocked,
    });

    res.json({ musicHours, foodTruckHours, musicPlan, foodTruckPlan, musicBooked, foodTruckBooked, events, checks });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

export default router;
