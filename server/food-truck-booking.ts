import { randomBytes } from "crypto";
import { and, asc, desc, eq, gte, inArray, isNull, lte } from "drizzle-orm";
import { z } from "zod";
import {
  mediaFoodTruckBookingSeasons,
  mediaFoodTruckDateRequests,
  mediaFoodTruckEvents,
  mediaFoodTrucks,
  type FoodTruckBookingSeason,
} from "@shared/schema";
import { db } from "./db";
import { generateBrandedEmailFooter, generateBrandedEmailHeader, sendEmail } from "./email";
import { blockedHostDates, datesInRange, planHoursForDate } from "./host-plan";

const DAY_NAMES = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"];
const PROGRAM = {
  location: "Nashoba Valley Winery",
};
/** Friday, Saturday, and Sunday each have their own hours. Other weekdays are not food-truck days. */
const HOURS_BY_WEEKDAY: Record<number, { startTime: string; endTime: string; label: string }> = {
  5: { startTime: "16:00", endTime: "19:00", label: "Food Truck Friday, 4:00 PM to 7:00 PM" },
  6: { startTime: "11:00", endTime: "18:30", label: "Saturday, 11:00 AM to 6:30 PM" },
  0: { startTime: "11:00", endTime: "17:30", label: "Sunday, 11:00 AM to 5:30 PM" },
};
const SUPPORT_FROM = "support@nashobawinery.com";

export class FoodTruckBookingError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function sendTruckEmail(to: string, subject: string, html: string, text: string): Promise<void> {
  return sendEmail(to, subject, html, text, {
    from: SUPPORT_FROM,
    fromName: "Nashoba Valley Winery Support",
    replyTo: SUPPORT_FROM,
  });
}

export function defaultFoodTruckInvitationEmail(): { subject: string; body: string } {
  return {
    subject: "An invitation to bring your food truck to Nashoba Valley Winery",
    body: [
      "Hi {{name}},",
      "",
      "We would like to invite your food truck to Nashoba Valley Winery.",
      "",
      "The calendar shows only the dates we are offering. We do not host a food truck every day. Food Truck Friday runs from 4:00 PM to 7:00 PM. Saturdays run from 11:00 AM to 6:30 PM. Sundays run from 11:00 AM to 5:30 PM.",
      "",
      "You may highlight more than one of those days. Submitting your dates is a notice of availability, not a confirmation. We will email you if you are scheduled.",
      "",
      "A food permit from the Nashoba Board of Health is required. If you hold an annual permit, which runs through October 31, you may send that permit before your first scheduled date. Otherwise the permit must be on file at least 30 days before the date. If it is not, that date will be removed from the schedule.",
    ].join("\n"),
  };
}

function appBaseUrl(): string {
  if (process.env.NODE_ENV === "production") return "https://nashobawinery.org";
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, "");
  return `http://localhost:${process.env.PORT || "5000"}`;
}

function formatYmd(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function todayYmd(): string {
  return formatYmd(new Date());
}

function tomorrowYmd(): string {
  const [year, month, day] = todayYmd().split("-").map(Number);
  const next = new Date(year, month - 1, day);
  next.setDate(next.getDate() + 1);
  return formatYmd(next);
}

export function hoursForFoodTruckDate(ymd: string): { startTime: string; endTime: string; label: string } | null {
  const [year, month, day] = ymd.split("-").map(Number);
  if (!year || !month || !day) return null;
  const weekday = new Date(year, month - 1, day).getDay();
  return HOURS_BY_WEEKDAY[weekday] ?? null;
}

export function listFoodTruckDates(startDate: string, endDate: string, daysOfWeek: string): string[] {
  const days = daysOfWeek.split(",").map((part) => Number(part.trim())).filter((day) => Number.isInteger(day) && day >= 0 && day <= 6);
  const allowed = days.length > 0 ? days : [0, 6];
  const [sy, sm, sd] = startDate.split("-").map(Number);
  const [ey, em, ed] = endDate.split("-").map(Number);
  if (!sy || !ey) return [];
  const cursor = new Date(sy, sm - 1, sd);
  const last = new Date(ey, em - 1, ed);
  const dates: string[] = [];
  while (cursor <= last) {
    if (allowed.includes(cursor.getDay())) dates.push(formatYmd(cursor));
    cursor.setDate(cursor.getDate() + 1);
  }
  return dates;
}

export function formatLongDate(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" });
}

function formatTime12(time24: string): string {
  const [hRaw, mRaw] = time24.split(":");
  const hour = Number(hRaw);
  const hour12 = hour % 12 || 12;
  return `${hour12}:${mRaw ?? "00"} ${hour >= 12 ? "PM" : "AM"}`;
}

function daysLabel(daysOfWeek: string): string {
  const days = daysOfWeek.split(",").map((part) => Number(part.trim())).filter((day) => day >= 0 && day <= 6);
  if (days.length === 2 && days.includes(0) && days.includes(6)) return "Saturdays and Sundays";
  return days.map((day) => DAY_NAMES[day]).join(", ") || "Saturdays and Sundays";
}

function openDatesFor(season: { offeredDates?: string | null; startDate: string; endDate: string; daysOfWeek: string }): string[] {
  const stored = parseDates(season.offeredDates).filter((date) => hoursForFoodTruckDate(date));
  if (stored.length > 0) return stored.slice().sort();
  return listFoodTruckDates(season.startDate, season.endDate, season.daysOfWeek);
}

function parseDates(raw: string | null | undefined): string[] {
  try {
    const parsed = JSON.parse(raw || "[]");
    return Array.isArray(parsed) ? parsed.filter((value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) : [];
  } catch {
    return [];
  }
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function fillLetter(body: string, name: string): string {
  return (body.trim() || defaultFoodTruckInvitationEmail().body).split("{{name}}").join(name);
}

export async function getFoodTruckBookingOverview() {
  const [trucks, invitations, requests, events] = await Promise.all([
    db.select().from(mediaFoodTrucks).where(and(eq(mediaFoodTrucks.isApproved, true), eq(mediaFoodTrucks.isActive, true))).orderBy(asc(mediaFoodTrucks.name)),
    db.select().from(mediaFoodTruckBookingSeasons).orderBy(desc(mediaFoodTruckBookingSeasons.id)),
    db.select().from(mediaFoodTruckDateRequests),
    db.select({
      id: mediaFoodTruckEvents.id,
      eventDate: mediaFoodTruckEvents.eventDate,
      foodTruckId: mediaFoodTruckEvents.foodTruckId,
      title: mediaFoodTruckEvents.title,
      truckName: mediaFoodTrucks.name,
    })
      .from(mediaFoodTruckEvents)
      .leftJoin(mediaFoodTrucks, eq(mediaFoodTruckEvents.foodTruckId, mediaFoodTrucks.id))
      .where(and(eq(mediaFoodTruckEvents.isActive, true), gte(mediaFoodTruckEvents.eventDate, todayYmd()))),
  ]);
  const truckBlocks = await blockedHostDates("food-truck");
  const takenBy = new Map<string, string>();
  const takenTruckId = new Map<string, number>();
  const bookedIds = new Set<number>();
  const liveEventIds = new Set(events.map((event) => event.id));
  for (const event of events) {
    if (!takenBy.has(event.eventDate)) takenBy.set(event.eventDate, event.truckName || event.title);
    if (event.foodTruckId && !takenTruckId.has(event.eventDate)) takenTruckId.set(event.eventDate, event.foodTruckId);
    if (event.foodTruckId) bookedIds.add(event.foodTruckId);
  }
  const invitationById = new Map(invitations.map((invitation) => [invitation.id, invitation]));
  const truckById = new Map(trucks.map((truck) => [truck.id, truck]));
  const sent = invitations.filter((invitation) => invitation.sentAt || requests.some((request) => request.seasonId === invitation.id && request.emailSentAt));
  return {
    program: {
      location: PROGRAM.location,
      slots: [5, 6, 0].map((weekday) => ({
        weekday,
        label: HOURS_BY_WEEKDAY[weekday].label,
        startTime: HOURS_BY_WEEKDAY[weekday].startTime,
        endTime: HOURS_BY_WEEKDAY[weekday].endTime,
      })),
    },
    takenDates: Array.from(takenBy.keys()),
    defaultEmail: defaultFoodTruckInvitationEmail(),
    trucks: trucks.map((truck) => ({
      id: truck.id,
      name: truck.name,
      cuisineType: truck.cuisineType,
      contactEmail: truck.contactEmail,
      permitKind: truck.permitKind,
      booked: bookedIds.has(truck.id),
    })),
    invitations: sent.map((invitation) => {
      const mine = requests.filter((request) => request.seasonId === invitation.id);
      return {
        id: invitation.id,
        name: invitation.name,
        startDate: invitation.startDate,
        endDate: invitation.endDate,
        dateCount: openDatesFor(invitation).length,
        recipientCount: mine.filter((request) => request.emailSentAt).length,
        openReplies: mine.filter((request) => request.status === "submitted").length,
      };
    }),
    inbox: requests
      .filter((request) => request.status === "submitted" || request.status === "approved")
      .map((request) => {
        const invitation = invitationById.get(request.seasonId);
        const truck = truckById.get(request.foodTruckId);
        const preferred = parseDates(request.preferredDates);
        const today = todayYmd();
        const bookedHere = preferred.some((date) => takenTruckId.get(date) === request.foodTruckId);
        return {
          id: request.id,
          truckName: truck?.name || "Food truck",
          contactEmail: truck?.contactEmail || null,
          invitationName: invitation?.name || "Invitation",
          permitAcknowledged: request.permitAcknowledged,
          booked: bookedHere || (request.foodTruckEventId != null && liveEventIds.has(request.foodTruckEventId)),
          dates: preferred.map((date) => {
            const takenName = takenBy.get(date) || null;
            const mine = takenTruckId.get(date) === request.foodTruckId;
            const takenByOther = Boolean(takenName) && !mine;
            const past = date < today;
            const available = !past && !mine && !takenByOther && !truckBlocks.has(date);
            const hours = hoursForFoodTruckDate(date);
            const canBook = available && Boolean(hours);
            const label = mine
              ? "Booked"
              : past || truckBlocks.has(date) || !hours
                ? "Not open"
                : takenByOther
                  ? `Already accepted · ${takenName}`
                  : "Available";
            return {
              date,
              available: canBook,
              booked: mine,
              label,
              hoursLabel: hours ? `${formatTime12(hours.startTime)}–${formatTime12(hours.endTime)}` : "",
            };
          }),
        };
      }),
  };
}

const invitationSchema = z.object({
  name: z.string().trim().min(1).max(255),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  emailSubject: z.string().trim().min(1).max(255),
  emailBody: z.string().trim().min(1).max(8000),
  truckIds: z.array(z.number().int().positive()).min(1).max(200),
});

async function seasonEvents(season: FoodTruckBookingSeason) {
  return db.select({
    id: mediaFoodTruckEvents.id,
    eventDate: mediaFoodTruckEvents.eventDate,
    foodTruckId: mediaFoodTruckEvents.foodTruckId,
    title: mediaFoodTruckEvents.title,
    truckName: mediaFoodTrucks.name,
  }).from(mediaFoodTruckEvents).leftJoin(mediaFoodTrucks, eq(mediaFoodTruckEvents.foodTruckId, mediaFoodTrucks.id)).where(and(
    eq(mediaFoodTruckEvents.isActive, true),
    gte(mediaFoodTruckEvents.eventDate, season.startDate),
    lte(mediaFoodTruckEvents.eventDate, season.endDate),
  ));
}

function emailCalendar(season: FoodTruckBookingSeason, link: string, taken: Set<string>): string {
  const weekends = new Set(openDatesFor(season));
  const today = todayYmd();
  const [startYear, startMonth] = season.startDate.split("-").map(Number);
  const [endYear, endMonth] = season.endDate.split("-").map(Number);
  const months: { year: number; month: number }[] = [];
  let year = startYear;
  let month = startMonth;
  while (year < endYear || (year === endYear && month <= endMonth)) {
    months.push({ year, month });
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return months.map(({ year: y, month: m }) => {
    const first = new Date(y, m - 1, 1);
    const cells: string[] = [];
    for (let i = 0; i < first.getDay(); i++) cells.push("<td></td>");
    for (let day = 1; day <= new Date(y, m, 0).getDate(); day++) {
      const date = `${y}-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      const open = weekends.has(date) && date >= today && !taken.has(date);
      if (open) cells.push(`<td style="padding:3px;"><a href="${link}" style="display:block;background:#5C2535;color:#F5F5F0;text-align:center;text-decoration:none;border-radius:4px;padding:6px 0;font-weight:600;">${day}</a></td>`);
      else cells.push(`<td style="padding:3px;color:#999;text-align:center;">${day}</td>`);
    }
    while (cells.length % 7 !== 0) cells.push("<td></td>");
    const rows: string[] = [];
    for (let i = 0; i < cells.length; i += 7) rows.push(`<tr>${cells.slice(i, i + 7).join("")}</tr>`);
    const title = new Date(y, m - 1, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" });
    return `<p style="margin:18px 0 6px;font-weight:600;">${title}</p><table style="border-collapse:collapse;width:100%;max-width:420px;"><tr>${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((label) => `<th>${label}</th>`).join("")}</tr>${rows.join("")}</table>`;
  }).join("");
}

export async function createFoodTruckInvitation(body: unknown) {
  const parsed = invitationSchema.safeParse(body);
  if (!parsed.success) throw new FoodTruckBookingError(400, "Add a name, a date range, the email, and at least one food truck");
  const input = parsed.data;
  if (input.startDate > input.endDate) throw new FoodTruckBookingError(400, "The start date must be on or before the end date");
  const [planned, truckBlocks] = await Promise.all([
    datesInRange("food-truck", input.startDate, input.endDate),
    blockedHostDates("food-truck"),
  ]);
  const today = todayYmd();
  const openDates = planned
    .map((row) => row.planDate)
    .filter((date) => date >= today && !truckBlocks.has(date))
    .sort();
  if (openDates.length === 0) throw new FoodTruckBookingError(400, "Plan the food truck days for this period first. Days blocked by an event are left out.");
  const trucks = await db.select().from(mediaFoodTrucks).where(and(eq(mediaFoodTrucks.isApproved, true), eq(mediaFoodTrucks.isActive, true)));
  const byId = new Map(trucks.map((truck) => [truck.id, truck]));
  const chosen = Array.from(new Set(input.truckIds)).map((id) => byId.get(id));
  if (chosen.some((truck) => !truck)) throw new FoodTruckBookingError(400, "Choose approved food trucks only");
  const missingEmail = chosen.filter((truck) => truck && !truck.contactEmail?.trim()).map((truck) => truck!.name);
  if (missingEmail.length > 0) throw new FoodTruckBookingError(400, `Add an email address for ${missingEmail.join(", ")}`);
  const weekdays = Array.from(new Set(openDates.map((date) => {
    const [year, month, day] = date.split("-").map(Number);
    return new Date(year, month - 1, day).getDay();
  }))).sort((a, b) => a - b);
  const [invitation] = await db.insert(mediaFoodTruckBookingSeasons).values({
    name: input.name,
    startDate: openDates[0],
    endDate: openDates[openDates.length - 1],
    offeredDates: JSON.stringify(openDates),
    daysOfWeek: weekdays.join(","),
    location: PROGRAM.location,
    startTime: "11:00",
    endTime: "19:00",
    emailSubject: input.emailSubject,
    emailBody: input.emailBody,
  }).returning();
  const events = await seasonEvents(invitation);
  const alreadyBooked = openDates.filter((date) => events.some((event) => event.eventDate === date));
  if (alreadyBooked.length > 0) {
    await db.delete(mediaFoodTruckBookingSeasons).where(eq(mediaFoodTruckBookingSeasons.id, invitation.id));
    throw new FoodTruckBookingError(409, `Already booked: ${alreadyBooked.map(formatLongDate).join(", ")}`);
  }
  const taken = new Set(events.map((event) => event.eventDate));
  const result = { invitationId: invitation.id, sent: [] as { truckId: number; name: string }[], failed: [] as { truckId: number; name: string; error: string }[] };
  for (const truck of chosen) {
    if (!truck) continue;
    try {
      const [request] = await db.insert(mediaFoodTruckDateRequests).values({
        seasonId: invitation.id,
        foodTruckId: truck.id,
        token: randomBytes(24).toString("hex"),
      }).returning();
      const link = `${appBaseUrl()}/food-trucks/dates/${request.token}`;
      const letter = fillLetter(input.emailBody, truck.name);
      const subject = input.emailSubject;
      const html = `<!DOCTYPE html><html><body style="margin:0;padding:0;background:#F5F5F0;">
        ${generateBrandedEmailHeader(escapeHtml(subject), "Highlight the days you can come")}
        <div style="padding:28px 24px;font-family:'Segoe UI',Tahoma,Geneva,Verdana,sans-serif;color:#333;background:#fff;line-height:1.5;">
          ${letter.split(/\n{2,}/).map((paragraph) => `<p style="margin:0 0 16px;">${escapeHtml(paragraph).replace(/\n/g, "<br>")}</p>`).join("")}
          <p><a href="${link}" style="display:inline-block;background:#5C2535;color:#F5F5F0;text-decoration:none;padding:12px 18px;border-radius:6px;font-weight:600;">Open the calendar</a></p>
          <p style="padding:12px 14px;background:#F5F5F0;border-radius:8px;">You may offer more than one day. Submitting your dates is a notice of availability, not a confirmation. We will email you if you are scheduled. Gray days are already booked.</p>
          ${emailCalendar(invitation, link, taken)}
        </div>
        ${generateBrandedEmailFooter(true)}
      </body></html>`;
      await sendTruckEmail(truck.contactEmail!.trim(), subject, html, `${letter}\n\n${link}`);
      await db.update(mediaFoodTruckDateRequests).set({ emailSentAt: new Date() }).where(eq(mediaFoodTruckDateRequests.id, request.id));
      result.sent.push({ truckId: truck.id, name: truck.name });
    } catch (error) {
      result.failed.push({ truckId: truck.id, name: truck.name, error: error instanceof Error ? error.message : "Email failed" });
    }
  }
  if (result.sent.length > 0) {
    await db.update(mediaFoodTruckBookingSeasons).set({ sentAt: new Date() }).where(eq(mediaFoodTruckBookingSeasons.id, invitation.id));
  }
  return result;
}

async function loadByToken(token: string) {
  if (!/^[a-f0-9]{32,64}$/i.test(token)) throw new FoodTruckBookingError(404, "This date link is not valid");
  const [request] = await db.select().from(mediaFoodTruckDateRequests).where(eq(mediaFoodTruckDateRequests.token, token));
  if (!request) throw new FoodTruckBookingError(404, "This date link is not valid");
  const [truck] = await db.select().from(mediaFoodTrucks).where(eq(mediaFoodTrucks.id, request.foodTruckId));
  const [season] = await db.select().from(mediaFoodTruckBookingSeasons).where(eq(mediaFoodTruckBookingSeasons.id, request.seasonId));
  if (!truck || !season) throw new FoodTruckBookingError(404, "This date link is not valid");
  const events = await seasonEvents(season);
  return { request, truck, season, events };
}

export async function getPublicFoodTruckDatePick(token: string) {
  const loaded = await loadByToken(token);
  const today = todayYmd();
  const truckBlocks = await blockedHostDates("food-truck");
  const plannedRows = await datesInRange("food-truck", loaded.season.startDate, loaded.season.endDate);
  const plannedByDate = new Map(plannedRows.map((row) => [row.planDate, row]));
  return {
    truckName: loaded.truck.name,
    status: loaded.request.status,
    selectedDate: loaded.request.selectedDate,
    bookedDates: loaded.events
      .filter((event) => event.foodTruckId === loaded.truck.id)
      .map((event) => event.eventDate)
      .sort(),
    preferredDates: parseDates(loaded.request.preferredDates),
    permitAcknowledged: loaded.request.permitAcknowledged,
    letter: fillLetter(loaded.season.emailBody || "", loaded.truck.name),
    season: {
      location: loaded.season.location,
      startTime: loaded.season.startTime,
      endTime: loaded.season.endTime,
      startDate: loaded.season.startDate,
      endDate: loaded.season.endDate,
      daysLabel: daysLabel(loaded.season.daysOfWeek),
    },
    dates: Array.from(new Set([
      ...openDatesFor(loaded.season),
      ...parseDates(loaded.request.preferredDates),
    ]))
      .filter((date) => date >= today && !truckBlocks.has(date))
      .sort()
      .map((date) => {
        const planned = plannedByDate.get(date);
        const hours = planned
          ? { startTime: planned.startTime, endTime: planned.endTime }
          : hoursForFoodTruckDate(date);
        const holder = loaded.events.find((event) => event.eventDate === date);
        const mine = holder?.foodTruckId === loaded.truck.id;
        return {
          date,
          taken: Boolean(holder) && !mine,
          mine,
          startTime: hours?.startTime || "",
          endTime: hours?.endTime || "",
          hoursLabel: hours ? `${formatTime12(hours.startTime)}–${formatTime12(hours.endTime)}` : "",
        };
      })
      .filter((slot) => slot.hoursLabel || slot.mine),
  };
}

export async function submitPublicFoodTruckDatePick(token: string, dates: string[], permitAcknowledged: boolean) {
  if (!permitAcknowledged) throw new FoodTruckBookingError(400, "Please agree to the Nashoba Board of Health permit requirement");
  const unique = Array.from(new Set(dates));
  if (unique.length === 0) throw new FoodTruckBookingError(400, "Pick at least one date");
  const loaded = await loadByToken(token);
  const today = todayYmd();
  const truckBlocks = await blockedHostDates("food-truck");
  const open = new Set(openDatesFor(loaded.season).filter((date) => !truckBlocks.has(date)));
  const preferred = new Set(parseDates(loaded.request.preferredDates));
  const mine = new Set(loaded.events.filter((event) => event.foodTruckId === loaded.truck.id).map((event) => event.eventDate));
  const takenByOther = new Set(loaded.events.filter((event) => event.foodTruckId !== loaded.truck.id).map((event) => event.eventDate));
  const chosen = Array.from(new Set([...unique, ...mine]));
  const blocked = chosen.filter((date) => date < today || truckBlocks.has(date) || takenByOther.has(date) || (!hoursForFoodTruckDate(date) && !mine.has(date)) || (!open.has(date) && !mine.has(date) && !preferred.has(date)));
  if (blocked.length > 0) throw new FoodTruckBookingError(400, `These dates are not open: ${blocked.map(formatLongDate).join(", ")}`);
  await db.update(mediaFoodTruckDateRequests).set({
    preferredDates: JSON.stringify(chosen.slice().sort()),
    status: mine.size > 0 ? "approved" : "submitted",
    submittedAt: new Date(),
    permitAcknowledged: true,
  }).where(eq(mediaFoodTruckDateRequests.id, loaded.request.id));
  return getPublicFoodTruckDatePick(token);
}

async function notifyOthers(bookedTruckId: number, selectedDate: string) {
  const requests = await db.select().from(mediaFoodTruckDateRequests).where(inArray(mediaFoodTruckDateRequests.status, ["submitted", "approved"]));
  const remaining = new Map<number, Set<string>>();
  for (const request of requests) {
    if (request.foodTruckId === bookedTruckId) continue;
    const dates = parseDates(request.preferredDates);
    if (!dates.includes(selectedDate)) continue;
    const set = remaining.get(request.foodTruckId) ?? new Set<string>();
    dates.filter((date) => date !== selectedDate).forEach((date) => set.add(date));
    remaining.set(request.foodTruckId, set);
  }
  if (remaining.size === 0) return;
  const trucks = await db.select().from(mediaFoodTrucks);
  for (const truck of trucks) {
    if (!remaining.has(truck.id) || !truck.contactEmail?.trim()) continue;
    const others = Array.from(remaining.get(truck.id) ?? []).sort().map(formatLongDate);
    const when = formatLongDate(selectedDate);
    const still = others.length > 0
      ? `The other dates you offered are still under consideration: ${others.join("; ")}. We will email you if you are scheduled.`
      : "That was the only date you offered, so this request is no longer open.";
    try {
      await sendTruckEmail(
        truck.contactEmail.trim(),
        `${when} is already booked`,
        `<p>Hi ${escapeHtml(truck.name)},</p><p><strong>${escapeHtml(when)}</strong> is already booked, so we cannot schedule you that day.</p><p>${escapeHtml(still)}</p>`,
        `Hi ${truck.name},\n\n${when} is already booked.\n\n${still}`,
      );
    } catch (error) {
      console.error(`[food-truck-booking] Could not tell ${truck.name} that ${selectedDate} was booked:`, error);
    }
  }
}

export async function approveFoodTruckDateRequest(requestId: number, selectedDate: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(selectedDate)) throw new FoodTruckBookingError(400, "Choose a date");
  const booked = await db.transaction(async (tx) => {
    const [request] = await tx.select().from(mediaFoodTruckDateRequests).where(eq(mediaFoodTruckDateRequests.id, requestId));
    if (!request || (request.status !== "submitted" && request.status !== "approved")) throw new FoodTruckBookingError(400, "This food truck has not submitted dates yet");
    if (!parseDates(request.preferredDates).includes(selectedDate)) throw new FoodTruckBookingError(400, "Choose one of the dates this food truck submitted");
    const [season] = await tx.select().from(mediaFoodTruckBookingSeasons).where(eq(mediaFoodTruckBookingSeasons.id, request.seasonId));
    if (!season) throw new FoodTruckBookingError(400, "Invitation not found");
    const truckBlocks = await blockedHostDates("food-truck");
    const planned = await planHoursForDate("food-truck", selectedDate);
    const hours = planned || hoursForFoodTruckDate(selectedDate);
    if (!hours || truckBlocks.has(selectedDate) || selectedDate < todayYmd()) throw new FoodTruckBookingError(400, "That date is not open on this invitation");
    const events = await tx.select().from(mediaFoodTruckEvents).where(and(
      eq(mediaFoodTruckEvents.isActive, true),
      gte(mediaFoodTruckEvents.eventDate, season.startDate),
      lte(mediaFoodTruckEvents.eventDate, season.endDate),
    ));
    if (events.some((event) => event.eventDate === selectedDate)) throw new FoodTruckBookingError(409, "That date is already booked");
    const [truck] = await tx.select().from(mediaFoodTrucks).where(eq(mediaFoodTrucks.id, request.foodTruckId));
    if (!truck) throw new FoodTruckBookingError(400, "Food truck not found");
    const [event] = await tx.insert(mediaFoodTruckEvents).values({
      foodTruckId: truck.id,
      title: truck.name.slice(0, 255),
      eventDate: selectedDate,
      startTime: hours.startTime,
      endTime: hours.endTime,
      location: season.location,
      isActive: true,
    }).returning();
    await tx.update(mediaFoodTruckDateRequests).set({
      status: "approved",
      selectedDate,
      foodTruckEventId: event.id,
      reviewedAt: new Date(),
    }).where(eq(mediaFoodTruckDateRequests.id, request.id));
    return { truck, season, selectedDate, eventId: event.id, hours };
  });
  await notifyOthers(booked.truck.id, booked.selectedDate);
  const email = booked.truck.contactEmail?.trim();
  if (!email) return { emailSent: false };
  const when = formatLongDate(booked.selectedDate);
  const time = `${formatTime12(booked.hours.startTime)} to ${formatTime12(booked.hours.endTime)}`;
  try {
    await sendTruckEmail(
      email,
      "You're scheduled at Nashoba Valley Winery",
      `<p>Hi ${escapeHtml(booked.truck.name)},</p><p>You are scheduled at Nashoba Valley Winery.</p><p><strong>${escapeHtml(when)}</strong><br>${escapeHtml(time)}<br>${escapeHtml(booked.season.location)}</p><p>This is a confirmation. Annual Board of Health permits, which run through October 31, may be sent before this date. Every other permit must be on file at least 30 days before, or the date will be removed.</p>`,
      `Hi ${booked.truck.name},\n\nYou are scheduled on ${when}, ${time}, ${booked.season.location}.`,
    );
    return { emailSent: true };
  } catch (error) {
    return { emailSent: false, emailError: error instanceof Error ? error.message : "Email failed" };
  }
}

export async function declineFoodTruckDateRequest(requestId: number) {
  const [request] = await db.select().from(mediaFoodTruckDateRequests).where(eq(mediaFoodTruckDateRequests.id, requestId));
  if (!request || request.status === "approved") throw new FoodTruckBookingError(400, "This request cannot be cleared");
  await db.update(mediaFoodTruckDateRequests).set({ status: "declined", reviewedAt: new Date(), selectedDate: null }).where(eq(mediaFoodTruckDateRequests.id, request.id));
}

export async function unapproveFoodTruckEvent(eventId: number): Promise<{ emailSent: boolean; emailError?: string }> {
  if (!Number.isInteger(eventId) || eventId <= 0) throw new FoodTruckBookingError(400, "Choose a booked date");
  const [event] = await db.select().from(mediaFoodTruckEvents).where(eq(mediaFoodTruckEvents.id, eventId));
  if (!event || !event.isActive) throw new FoodTruckBookingError(404, "That food truck date is not booked");
  if (!event.foodTruckId) throw new FoodTruckBookingError(400, "That date has no food truck to unapprove");

  const [truck] = await db.select().from(mediaFoodTrucks).where(eq(mediaFoodTrucks.id, event.foodTruckId));
  const otherEvents = await db
    .select({ eventDate: mediaFoodTruckEvents.eventDate })
    .from(mediaFoodTruckEvents)
    .where(and(eq(mediaFoodTruckEvents.foodTruckId, event.foodTruckId), eq(mediaFoodTruckEvents.isActive, true)));
  const remainingDates = otherEvents
    .map((row) => row.eventDate)
    .filter((date) => date !== event.eventDate)
    .sort();

  await reopenFoodTruckDateRequestForEvent(event.id);
  await db.delete(mediaFoodTruckEvents).where(eq(mediaFoodTruckEvents.id, event.id));

  const email = truck?.contactEmail?.trim();
  if (!truck || !email) {
    return { emailSent: false, emailError: truck ? "Food truck has no email address" : "Food truck not found" };
  }
  const when = formatLongDate(event.eventDate);
  const remaining = remainingDates.map(formatLongDate);
  const stillBooked = remaining.length > 0
    ? `You are still scheduled on ${remaining.join("; ")}.`
    : "This date is no longer on the food truck schedule.";
  try {
    await sendTruckEmail(
      email,
      `${when} is no longer scheduled`,
      `<p>Hi ${escapeHtml(truck.name)},</p><p><strong>${escapeHtml(when)}</strong> is no longer scheduled at Nashoba Valley Winery.</p><p>${escapeHtml(stillBooked)}</p><p>We will email you if you are scheduled.</p>`,
      `Hi ${truck.name},\n\n${when} is no longer scheduled at Nashoba Valley Winery.\n\n${stillBooked}\n\nWe will email you if you are scheduled.`,
    );
    return { emailSent: true };
  } catch (error) {
    return { emailSent: false, emailError: error instanceof Error ? error.message : "Email failed" };
  }
}

export async function unapproveFoodTruckDateRequest(requestId: number, selectedDate: string): Promise<{ emailSent: boolean; emailError?: string }> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(selectedDate)) throw new FoodTruckBookingError(400, "Choose a date");
  const [request] = await db.select().from(mediaFoodTruckDateRequests).where(eq(mediaFoodTruckDateRequests.id, requestId));
  if (!request) throw new FoodTruckBookingError(404, "Date request not found");
  const [event] = await db
    .select({ id: mediaFoodTruckEvents.id })
    .from(mediaFoodTruckEvents)
    .where(and(
      eq(mediaFoodTruckEvents.foodTruckId, request.foodTruckId),
      eq(mediaFoodTruckEvents.eventDate, selectedDate),
      eq(mediaFoodTruckEvents.isActive, true),
    ));
  if (!event) throw new FoodTruckBookingError(400, "That date is not booked for this food truck");
  return unapproveFoodTruckEvent(event.id);
}

export async function reopenFoodTruckDateRequestForEvent(eventId: number) {
  if (!Number.isInteger(eventId) || eventId <= 0) return;
  const [event] = await db.select().from(mediaFoodTruckEvents).where(eq(mediaFoodTruckEvents.id, eventId));
  if (!event?.foodTruckId) return;
  const requests = await db.select().from(mediaFoodTruckDateRequests).where(and(
    eq(mediaFoodTruckDateRequests.foodTruckId, event.foodTruckId),
    eq(mediaFoodTruckDateRequests.status, "approved"),
  ));
  const remainingEvents = await db.select({ id: mediaFoodTruckEvents.id, eventDate: mediaFoodTruckEvents.eventDate })
    .from(mediaFoodTruckEvents)
    .where(and(eq(mediaFoodTruckEvents.foodTruckId, event.foodTruckId), eq(mediaFoodTruckEvents.isActive, true)));
  for (const request of requests) {
    const preferred = parseDates(request.preferredDates);
    if (request.foodTruckEventId !== eventId && !preferred.includes(event.eventDate)) continue;
    const stillBooked = remainingEvents.filter((row) => row.id !== eventId && preferred.includes(row.eventDate));
    if (stillBooked.length === 0) {
      await db.update(mediaFoodTruckDateRequests).set({
        status: "submitted",
        selectedDate: null,
        foodTruckEventId: null,
      }).where(eq(mediaFoodTruckDateRequests.id, request.id));
    } else if (request.foodTruckEventId === eventId) {
      await db.update(mediaFoodTruckDateRequests).set({
        selectedDate: stillBooked[0].eventDate,
        foodTruckEventId: stillBooked[0].id,
      }).where(eq(mediaFoodTruckDateRequests.id, request.id));
    }
  }
}

export async function sendTomorrowFoodTruckReminders() {
  const tomorrow = tomorrowYmd();
  const events = await db.select().from(mediaFoodTruckEvents).where(and(
    eq(mediaFoodTruckEvents.isActive, true),
    eq(mediaFoodTruckEvents.eventDate, tomorrow),
    isNull(mediaFoodTruckEvents.appearanceReminderSentAt),
  ));
  for (const event of events) {
    const [claimed] = await db.update(mediaFoodTruckEvents).set({ appearanceReminderSentAt: new Date() }).where(and(
      eq(mediaFoodTruckEvents.id, event.id),
      isNull(mediaFoodTruckEvents.appearanceReminderSentAt),
    )).returning();
    if (!claimed?.foodTruckId) continue;
    const [truck] = await db.select().from(mediaFoodTrucks).where(eq(mediaFoodTrucks.id, claimed.foodTruckId));
    if (!truck?.contactEmail?.trim()) {
      await db.update(mediaFoodTruckEvents).set({ appearanceReminderSentAt: null }).where(eq(mediaFoodTruckEvents.id, event.id));
      continue;
    }
    try {
      const when = formatLongDate(claimed.eventDate);
      await sendTruckEmail(
        truck.contactEmail.trim(),
        "Reminder: your food truck is scheduled tomorrow",
        `<p>Hi ${escapeHtml(truck.name)},</p><p>This is a reminder that you are scheduled at Nashoba Valley Winery tomorrow, <strong>${escapeHtml(when)}</strong>.</p>`,
        `Hi ${truck.name},\n\nYou are scheduled tomorrow, ${when}.`,
      );
    } catch (error) {
      await db.update(mediaFoodTruckEvents).set({ appearanceReminderSentAt: null }).where(eq(mediaFoodTruckEvents.id, event.id));
      console.error(`[food-truck-booking] Reminder failed for event ${event.id}:`, error);
    }
  }
}
