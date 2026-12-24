import { randomBytes } from "crypto";
import { and, asc, desc, eq, gte, inArray, isNull, lte } from "drizzle-orm";
import { z } from "zod";
import {
  mediaMusicBookingSeasons,
  mediaMusicDateRequests,
  mediaMusicEvents,
  mediaMusicians,
  type MusicBookingSeason,
  type MusicDateRequest,
} from "@shared/schema";
import { db } from "./db";
import { blockedHostDates, datesInRange, planHoursForDate } from "./host-plan";
import { generateBrandedEmailFooter, generateBrandedEmailHeader, sendEmail } from "./email";

const DAY_NAMES = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"];

export class MusicBookingError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export type BookingDateSlot = {
  date: string;
  taken: boolean;
  takenBy: string | null;
  past: boolean;
};

export type BookingRequestView = {
  id: number;
  status: string;
  preferredDates: string[];
  selectedDate: string | null;
  emailSentAt: string | null;
  submittedAt: string | null;
  reviewNotes: string | null;
  licensingAcknowledged: boolean;
  pickUrl: string;
  musicEventId: number | null;
};

export type BookingMusicianView = {
  id: number;
  name: string;
  genre: string | null;
  contactEmail: string | null;
  alreadyInvited: boolean;
  booked: boolean;
};

export type BookingInvitationView = {
  id: number;
  name: string;
  startDate: string;
  endDate: string;
  sentAt: string | null;
  recipientCount: number;
  openReplies: number;
};

export type BookingInboxDate = {
  date: string;
  available: boolean;
  takenBy: string | null;
};

export type BookingInboxItem = {
  id: number;
  musicianName: string;
  contactEmail: string | null;
  invitationName: string;
  licensingAcknowledged: boolean;
  dates: BookingInboxDate[];
};

export type BookingOverview = {
  program: {
    location: string;
    startTime: string;
    endTime: string;
    feeCents: number;
    daysLabel: string;
  };
  defaultEmail: { subject: string; body: string };
  musicians: BookingMusicianView[];
  invitations: BookingInvitationView[];
  agreedMusicianIds: number[];
  inbox: BookingInboxItem[];
};

const PROGRAM = {
  location: "Pavilion",
  startTime: "13:00",
  endTime: "16:00",
  feeCents: 25000,
  daysOfWeek: "0,6",
};

const SUPPORT_FROM = "support@nashobawinery.com";

function sendMusicEmail(to: string, subject: string, html: string, text: string): Promise<void> {
  return sendEmail(to, subject, html, text, {
    from: SUPPORT_FROM,
    fromName: "Nashoba Valley Winery Support",
    replyTo: SUPPORT_FROM,
  });
}

export function defaultInvitationEmail(): { subject: string; body: string } {
  return {
    subject: "An invitation to play at Nashoba Valley Winery",
    body: [
      "Hi {{name}},",
      "",
      "We have enjoyed your performances at Nashoba Valley Winery, and we would be delighted to welcome you back.",
      "",
      "This invitation is for Saturdays and Sundays in the Pavilion, from 1:00 PM to 4:00 PM. The fee is $250. You may highlight more than one day. Submitting your dates is a notice of availability, not a confirmation that you are booked. We will email you if you are scheduled.",
      "",
      "Our music policy: Nashoba Valley Winery is licensed by BMI and ASCAP. Please play only music licensed by BMI or ASCAP. Original music you wrote is welcome. We are not licensed for SESAC, so please do not perform SESAC-only songs.",
      "",
      "By submitting your dates, you agree that you will song-check every song you intend to play that day, and that you will refrain from taking requests unless you are absolutely sure the song and artist are licensed by BMI or ASCAP.",
    ].join("\n"),
  };
}

type SeasonEvent = {
  id: number;
  eventDate: string;
  musicianId: number | null;
  title: string;
  musicianName: string | null;
};

function appBaseUrl(): string {
  if (process.env.NODE_ENV === "production") return "https://nashobawinery.org";
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, "");
  const port = process.env.PORT || "5000";
  return `http://localhost:${port}`;
}

function seasonDateList(season: { offeredDates?: string | null; startDate: string; endDate: string; daysOfWeek: string }): string[] {
  try {
    const parsed = JSON.parse(season.offeredDates || "[]");
    if (Array.isArray(parsed) && parsed.length > 0 && parsed.every((value) => typeof value === "string")) return parsed;
  } catch {
    // Older invitations still use every weekend in the period.
  }
  return listWeekendDates(season.startDate, season.endDate, season.daysOfWeek);
}

export function listWeekendDates(startDate: string, endDate: string, daysOfWeek: string): string[] {
  const days = parseDays(daysOfWeek);
  const [sy, sm, sd] = startDate.split("-").map(Number);
  const [ey, em, ed] = endDate.split("-").map(Number);
  if (!sy || !sm || !sd || !ey || !em || !ed) return [];
  const cursor = new Date(sy, sm - 1, sd);
  const last = new Date(ey, em - 1, ed);
  const dates: string[] = [];
  while (cursor <= last) {
    if (days.includes(cursor.getDay())) dates.push(formatYmd(cursor));
    cursor.setDate(cursor.getDate() + 1);
  }
  return dates;
}

function parseDays(daysOfWeek: string): number[] {
  const days = daysOfWeek
    .split(",")
    .map((part) => Number(part.trim()))
    .filter((day) => Number.isInteger(day) && day >= 0 && day <= 6);
  return days.length > 0 ? days : [0, 6];
}

function formatYmd(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function todayYmd(): string {
  return formatYmd(new Date());
}

export function formatLongDate(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

export function formatMonthDayYear(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

export function formatTime12(time24: string): string {
  const [hRaw, mRaw] = time24.split(":");
  const hour = Number(hRaw);
  const minutes = mRaw ?? "00";
  const ampm = hour >= 12 ? "PM" : "AM";
  const hour12 = hour % 12 || 12;
  return `${hour12}:${minutes} ${ampm}`;
}

export function formatFee(cents: number): string {
  const dollars = cents / 100;
  return Number.isInteger(dollars) ? `$${dollars.toFixed(0)}` : `$${dollars.toFixed(2)}`;
}

export function daysLabel(daysOfWeek: string): string {
  const days = parseDays(daysOfWeek);
  if (days.length === 2 && days.includes(0) && days.includes(6)) return "Saturdays and Sundays";
  const names = days.map((day) => DAY_NAMES[day]);
  if (names.length === 1) return names[0];
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

function parsePreferredDates(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((value): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value));
  } catch {
    return [];
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function iso(value: Date | null | undefined): string | null {
  return value ? value.toISOString() : null;
}

async function activeSeason(): Promise<MusicBookingSeason> {
  const rows = await db.select().from(mediaMusicBookingSeasons).orderBy(asc(mediaMusicBookingSeasons.id));
  const season = rows.find((row) => row.isActive) || rows[0];
  if (!season) throw new MusicBookingError(500, "Pavilion booking season is not set up");
  return season;
}

async function seasonEvents(season: MusicBookingSeason): Promise<SeasonEvent[]> {
  return db
    .select({
      id: mediaMusicEvents.id,
      eventDate: mediaMusicEvents.eventDate,
      musicianId: mediaMusicEvents.musicianId,
      title: mediaMusicEvents.title,
      musicianName: mediaMusicians.name,
    })
    .from(mediaMusicEvents)
    .leftJoin(mediaMusicians, eq(mediaMusicEvents.musicianId, mediaMusicians.id))
    .where(
      and(
        eq(mediaMusicEvents.isActive, true),
        gte(mediaMusicEvents.eventDate, season.startDate),
        lte(mediaMusicEvents.eventDate, season.endDate),
      ),
    );
}

function slotList(season: MusicBookingSeason, events: SeasonEvent[]): BookingDateSlot[] {
  const today = todayYmd();
  const takenBy = new Map<string, string>();
  for (const event of events) {
    const name = event.musicianName || event.title;
    const prev = takenBy.get(event.eventDate);
    takenBy.set(event.eventDate, prev ? `${prev}, ${name}` : name);
  }
  return seasonDateList(season).map((date) => ({
    date,
    taken: takenBy.has(date),
    takenBy: takenBy.get(date) || null,
    past: date < today,
  }));
}

function scheduledDates(events: SeasonEvent[]): Map<number, string> {
  const scheduled = new Map<number, string>();
  for (const event of events) {
    if (!event.musicianId) continue;
    const prev = scheduled.get(event.musicianId);
    if (!prev || event.eventDate < prev) scheduled.set(event.musicianId, event.eventDate);
  }
  return scheduled;
}

function requestView(request: MusicDateRequest): BookingRequestView {
  return {
    id: request.id,
    status: request.status,
    preferredDates: parsePreferredDates(request.preferredDates),
    selectedDate: request.selectedDate,
    emailSentAt: iso(request.emailSentAt),
    submittedAt: iso(request.submittedAt),
    reviewNotes: request.reviewNotes,
    licensingAcknowledged: request.licensingAcknowledged,
    pickUrl: `${appBaseUrl()}/music/dates/${request.token}`,
    musicEventId: request.musicEventId,
  };
}

export async function getBookingOverview(): Promise<BookingOverview> {
  const [musicians, invitations, requests, events] = await Promise.all([
    db.select().from(mediaMusicians).where(and(eq(mediaMusicians.isApproved, true), eq(mediaMusicians.isActive, true))).orderBy(asc(mediaMusicians.name)),
    db.select().from(mediaMusicBookingSeasons).orderBy(desc(mediaMusicBookingSeasons.id)),
    db.select().from(mediaMusicDateRequests),
    db.select({
      id: mediaMusicEvents.id,
      eventDate: mediaMusicEvents.eventDate,
      musicianId: mediaMusicEvents.musicianId,
      title: mediaMusicEvents.title,
      musicianName: mediaMusicians.name,
    })
      .from(mediaMusicEvents)
      .leftJoin(mediaMusicians, eq(mediaMusicEvents.musicianId, mediaMusicians.id))
      .where(and(eq(mediaMusicEvents.isActive, true), gte(mediaMusicEvents.eventDate, todayYmd()))),
  ]);
  const takenBy = new Map<string, string>();
  const takenMusicianId = new Map<string, number>();
  const bookedMusicianIds = new Set<number>();
  const liveEventIds = new Set<number>();
  const musicBlocks = await blockedHostDates("music");
  for (const event of events) {
    const name = event.musicianName || event.title;
    if (!takenBy.has(event.eventDate)) takenBy.set(event.eventDate, name);
    if (event.musicianId && !takenMusicianId.has(event.eventDate)) takenMusicianId.set(event.eventDate, event.musicianId);
    if (event.musicianId) bookedMusicianIds.add(event.musicianId);
    liveEventIds.add(event.id);
  }
  const invitedIds = new Set(requests.filter((request) => request.emailSentAt || request.status === "approved").map((request) => request.musicianId));
  const invitationById = new Map(invitations.map((invitation) => [invitation.id, invitation]));
  const musicianById = new Map(musicians.map((musician) => [musician.id, musician]));
  const sentInvitations = invitations.filter((invitation) => invitation.sentAt || requests.some((request) => request.seasonId === invitation.id && request.emailSentAt));

  return {
    program: {
      location: PROGRAM.location,
      startTime: PROGRAM.startTime,
      endTime: PROGRAM.endTime,
      feeCents: PROGRAM.feeCents,
      daysLabel: daysLabel(PROGRAM.daysOfWeek),
    },
    defaultEmail: defaultInvitationEmail(),
    musicians: musicians.map((musician) => ({
      id: musician.id,
      name: musician.name,
      genre: musician.genre,
      contactEmail: musician.contactEmail,
      alreadyInvited: invitedIds.has(musician.id),
      booked: bookedMusicianIds.has(musician.id),
    })),
    invitations: sentInvitations.map((invitation) => {
      const mine = requests.filter((request) => request.seasonId === invitation.id);
      return {
        id: invitation.id,
        name: invitation.name,
        startDate: invitation.startDate,
        endDate: invitation.endDate,
        sentAt: iso(invitation.sentAt),
        recipientCount: mine.filter((request) => request.emailSentAt).length,
        openReplies: mine.filter((request) => request.status === "submitted").length,
      };
    }),
    agreedMusicianIds: Array.from(new Set(requests.filter((request) => request.licensingAcknowledged).map((request) => request.musicianId))),
    inbox: requests
      .filter((request) => request.status === "submitted" || request.status === "approved")
      .map((request) => {
        const invitation = invitationById.get(request.seasonId);
        const musician = musicianById.get(request.musicianId);
        const musicianName = musician?.name || "Musician";
        const preferred = parsePreferredDates(request.preferredDates);
        const today = todayYmd();
        const bookedHere = preferred.some((date) => takenMusicianId.get(date) === request.musicianId);
        return {
          id: request.id,
          musicianName,
          contactEmail: musician?.contactEmail || null,
          invitationName: invitation?.name || "Invitation",
          licensingAcknowledged: request.licensingAcknowledged,
          booked: bookedHere || (request.musicEventId != null && liveEventIds.has(request.musicEventId)),
          dates: preferred.map((date) => {
            const takenName = takenBy.get(date) || null;
            const mine = takenMusicianId.get(date) === request.musicianId;
            const takenByOther = Boolean(takenName) && !mine;
            const past = date < today;
            const available = !past && !mine && !takenByOther && !musicBlocks.has(date);
            const label = mine
              ? "Booked"
              : past || musicBlocks.has(date)
                ? "Not open"
                : takenByOther
                  ? `Already accepted · ${takenName}`
                  : "Available";
            return { date, available, takenBy: takenName, label, booked: mine };
          }),
        };
      }),
  };
}

const seasonUpdateSchema = z.object({
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  startTime: z.string(),
  endTime: z.string(),
  location: z.string().trim().min(1).max(255),
  feeDollars: z.number().positive().max(10000),
});

function normalizeTime(value: string): string {
  const match = /^(\d{1,2}):(\d{2})/.exec(value.trim());
  if (!match) throw new MusicBookingError(400, "Enter a start and end time");
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) throw new MusicBookingError(400, "Enter a valid time");
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

export async function updateBookingSeason(body: unknown): Promise<BookingOverview> {
  const parsed = seasonUpdateSchema.safeParse(body);
  if (!parsed.success) throw new MusicBookingError(400, "Check the season dates, times, location, and fee");
  const input = parsed.data;
  if (input.startDate > input.endDate) throw new MusicBookingError(400, "The start date must be on or before the end date");
  const startTime = normalizeTime(input.startTime);
  const endTime = normalizeTime(input.endTime);
  if (endTime <= startTime) throw new MusicBookingError(400, "The end time must be after the start time");
  const season = await activeSeason();
  await db
    .update(mediaMusicBookingSeasons)
    .set({
      startDate: input.startDate,
      endDate: input.endDate,
      startTime,
      endTime,
      location: input.location,
      feeCents: Math.round(input.feeDollars * 100),
    })
    .where(eq(mediaMusicBookingSeasons.id, season.id));
  return getBookingOverview();
}

export type InviteResult = {
  sent: { musicianId: number; name: string }[];
  failed: { musicianId: number; name: string; error: string }[];
  skipped: { musicianId: number; name: string; reason: string }[];
};

export async function ensureMusicianPickLink(musicianId: number): Promise<string> {
  const [request] = await db
    .select()
    .from(mediaMusicDateRequests)
    .where(eq(mediaMusicDateRequests.musicianId, musicianId))
    .orderBy(desc(mediaMusicDateRequests.id))
    .limit(1);
  if (!request) throw new MusicBookingError(400, "Send this musician an invitation first");
  return `${appBaseUrl()}/music/dates/${request.token}`;
}

const invitationSchema = z.object({
  name: z.string().trim().min(1).max(255),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  emailSubject: z.string().trim().min(1).max(255),
  emailBody: z.string().trim().min(1).max(8000),
  musicianIds: z.array(z.number().int().positive()).min(1).max(200),
});

export async function createInvitation(body: unknown): Promise<InviteResult & { invitationId: number }> {
  const parsed = invitationSchema.safeParse(body);
  if (!parsed.success) throw new MusicBookingError(400, "Add a name, a date range, the email, and at least one musician");
  const input = parsed.data;
  if (input.startDate > input.endDate) throw new MusicBookingError(400, "The start date must be on or before the end date");
  const [planned, musicBlocksForInvite] = await Promise.all([
    datesInRange("music", input.startDate, input.endDate),
    blockedHostDates("music"),
  ]);
  const openDates = planned
    .map((row) => row.planDate)
    .filter((date) => date >= todayYmd() && !musicBlocksForInvite.has(date))
    .sort();
  if (openDates.length === 0) throw new MusicBookingError(400, "Plan the music days for this period first. Days blocked by an event are left out.");

  const uniqueIds = Array.from(new Set(input.musicianIds));
  const musicians = await db.select().from(mediaMusicians).where(and(eq(mediaMusicians.isApproved, true), eq(mediaMusicians.isActive, true)));
  const byId = new Map(musicians.map((musician) => [musician.id, musician]));
  const chosen = uniqueIds.map((id) => byId.get(id));
  if (chosen.some((musician) => !musician)) throw new MusicBookingError(400, "Choose approved musicians only");
  const missingEmail = chosen.filter((musician) => musician && !musician.contactEmail?.trim()).map((musician) => musician!.name);
  if (missingEmail.length > 0) throw new MusicBookingError(400, `Add an email address for ${missingEmail.join(", ")}`);

  const [invitation] = await db.insert(mediaMusicBookingSeasons).values({
    name: input.name,
    startDate: input.startDate,
    endDate: input.endDate,
    offeredDates: JSON.stringify(openDates),
    daysOfWeek: PROGRAM.daysOfWeek,
    location: PROGRAM.location,
    startTime: PROGRAM.startTime,
    endTime: PROGRAM.endTime,
    feeCents: PROGRAM.feeCents,
    isActive: true,
    emailSubject: input.emailSubject,
    emailBody: input.emailBody,
  }).returning();

  const offer = offerFromSeason(invitation);
  const result: InviteResult = { sent: [], failed: [], skipped: [] };
  for (const musician of chosen) {
    if (!musician) continue;
    const email = musician.contactEmail!.trim();
    try {
      const request = await ensureInvite(invitation.id, musician.id);
      await sendInviteEmail(musician.name, email, request.token, offer, {
        subject: input.emailSubject,
        body: input.emailBody,
      });
      await db.update(mediaMusicDateRequests).set({ emailSentAt: new Date() }).where(eq(mediaMusicDateRequests.id, request.id));
      result.sent.push({ musicianId: musician.id, name: musician.name });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Email failed";
      result.failed.push({ musicianId: musician.id, name: musician.name, error: message });
    }
  }
  if (result.sent.length > 0) {
    await db.update(mediaMusicBookingSeasons).set({ sentAt: new Date() }).where(eq(mediaMusicBookingSeasons.id, invitation.id));
  }
  return { invitationId: invitation.id, ...result };
}

export async function inviteMusicians(_musicianIds: number[]): Promise<InviteResult> {
  throw new MusicBookingError(400, "Create an invitation from the Invitations tab");
}

async function ensureInvite(seasonId: number, musicianId: number, existingId?: number): Promise<MusicDateRequest> {
  if (existingId) {
    const [existing] = await db.select().from(mediaMusicDateRequests).where(eq(mediaMusicDateRequests.id, existingId));
    if (existing && existing.status !== "approved") return existing;
  }
  const [created] = await db
    .insert(mediaMusicDateRequests)
    .values({
      seasonId,
      musicianId,
      token: randomBytes(24).toString("hex"),
      preferredDates: "[]",
      status: "invited",
    })
    .returning();
  return created;
}

type SeasonOffer = {
  startDate: string;
  endDate: string;
  daysOfWeek: string;
  location: string;
  startTime: string;
  endTime: string;
  feeCents: number;
  daysLabel: string;
};

function offerFromSeason(season: MusicBookingSeason): SeasonOffer {
  return {
    startDate: season.startDate,
    endDate: season.endDate,
    daysOfWeek: season.daysOfWeek,
    location: season.location,
    startTime: season.startTime,
    endTime: season.endTime,
    feeCents: season.feeCents,
    daysLabel: daysLabel(season.daysOfWeek),
  };
}

function offerLines(season: SeasonOffer): { range: string; when: string; fee: string } {
  return {
    range: `${formatMonthDayYear(season.startDate)} through ${formatMonthDayYear(season.endDate)}`,
    when: `${formatTime12(season.startTime)} to ${formatTime12(season.endTime)}`,
    fee: formatFee(season.feeCents),
  };
}

async function takenDateSet(season: SeasonOffer): Promise<Set<string>> {
  const rows = await db
    .select({ eventDate: mediaMusicEvents.eventDate })
    .from(mediaMusicEvents)
    .where(
      and(
        eq(mediaMusicEvents.isActive, true),
        gte(mediaMusicEvents.eventDate, season.startDate),
        lte(mediaMusicEvents.eventDate, season.endDate),
      ),
    );
  return new Set(rows.map((row) => row.eventDate));
}

function emailCalendarHtml(season: SeasonOffer, link: string, taken: Set<string>): string {
  const weekends = new Set(seasonDateList(season));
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
    const daysInMonth = new Date(y, m, 0).getDate();
    const cells: string[] = [];
    for (let i = 0; i < first.getDay(); i++) cells.push("<td></td>");
    for (let day = 1; day <= daysInMonth; day++) {
      const date = `${y}-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      const open = weekends.has(date) && date >= today && !taken.has(date);
      const booked = weekends.has(date) && taken.has(date);
      if (open) {
        cells.push(`<td style="padding:3px;"><a href="${link}" style="display:block;background:#5C2535;color:#F5F5F0;text-align:center;text-decoration:none;border-radius:4px;padding:6px 0;font-weight:600;">${day}</a></td>`);
      } else if (booked) {
        cells.push(`<td style="padding:3px;color:#999;text-align:center;font-size:12px;">${day}</td>`);
      } else {
        cells.push(`<td style="padding:3px;color:#bbb;text-align:center;">${day}</td>`);
      }
    }
    while (cells.length % 7 !== 0) cells.push("<td></td>");
    const rows: string[] = [];
    for (let i = 0; i < cells.length; i += 7) rows.push(`<tr>${cells.slice(i, i + 7).join("")}</tr>`);
    const title = new Date(y, m - 1, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" });
    return `<p style="margin:18px 0 6px;font-weight:600;">${title}</p>
<table cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%;max-width:420px;font-size:13px;">
  <tr style="color:#666;">${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((label) => `<th style="padding:4px 0;font-weight:500;">${label}</th>`).join("")}</tr>
  ${rows.join("")}
</table>`;
  }).join("");
}

function fillLetter(body: string, name: string): string {
  const source = body.trim() || defaultInvitationEmail().body;
  return source.split("{{name}}").join(name);
}

function letterHtml(body: string, name: string): string {
  return fillLetter(body, name)
    .split(/\n{2,}/)
    .map((paragraph) => `<p style="margin:0 0 16px;">${escapeHtml(paragraph).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

async function sendInviteEmail(
  name: string,
  email: string,
  token: string,
  season: SeasonOffer,
  copy: { subject: string; body: string },
): Promise<void> {
  const link = `${appBaseUrl()}/music/dates/${token}`;
  const offer = offerLines(season);
  const taken = await takenDateSet(season);
  const subject = copy.subject.trim() || defaultInvitationEmail().subject;
  const letter = fillLetter(copy.body, name);
  const text = [
    letter,
    "",
    `${season.location}, ${season.daysLabel}, ${offer.range}, ${offer.when}. Fee: ${offer.fee}.`,
    "",
    "Highlight every open day you can play. Days in the calendar that are still open are linked below.",
    "",
    link,
  ].join("\n");
  const html = `<!DOCTYPE html>
<html>
<body style="margin:0;padding:0;background:#F5F5F0;">
  ${generateBrandedEmailHeader(escapeHtml(subject), "Highlight the days you can play")}
  <div style="padding:28px 24px;font-family:'Segoe UI',Tahoma,Geneva,Verdana,sans-serif;color:#333;background:#ffffff;line-height:1.5;">
    ${letterHtml(copy.body, name)}
    <p style="margin:0 0 8px;">
      <a href="${link}" style="display:inline-block;background:#5C2535;color:#F5F5F0;text-decoration:none;padding:12px 18px;border-radius:6px;font-weight:600;">Open the calendar</a>
    </p>
    <p style="margin:8px 0 16px;font-size:13px;color:#666;">${escapeHtml(season.location)} · ${escapeHtml(season.daysLabel)} · ${escapeHtml(offer.when)} · ${escapeHtml(offer.fee)}. Burgundy days are still open. Highlight every day you can play, then submit.</p>
    <p style="margin:0 0 8px;padding:12px 14px;background:#F5F5F0;border-radius:8px;">You may offer more than one day. Submitting your dates is a notice of availability, not a confirmation that you are booked. We will email you if you are scheduled.</p>
    ${emailCalendarHtml(season, link, taken)}
    <div style="margin:22px 0 0;padding:16px 18px;background:#F5F5F0;border-radius:8px;">
      <p style="margin:0 0 8px;font-weight:600;">Our music policy</p>
      <p style="margin:0 0 8px;">Nashoba Valley Winery is licensed by BMI and ASCAP. Please play only music licensed by BMI or ASCAP. Original music you wrote is welcome. We are not licensed for SESAC, so please do not perform SESAC-only songs.</p>
      <p style="margin:0 0 8px;">By submitting your dates, you agree that you will song-check every song you intend to play that day, and that you will refrain from taking requests unless you are absolutely sure the song and artist are licensed by BMI or ASCAP.</p>
      <p style="margin:0;font-size:13px;">
        <a href="https://www.ascap.com/repertory" style="color:#5C2535;">Search ASCAP</a>
        &nbsp;·&nbsp;
        <a href="https://repertoire.bmi.com/" style="color:#5C2535;">Search BMI</a>
      </p>
    </div>
  </div>
  ${generateBrandedEmailFooter(true)}
</body>
</html>`;
  await sendMusicEmail(email, subject, html, text);
}

async function sendConfirmationEmail(
  name: string,
  email: string,
  selectedDate: string,
  season: MusicBookingSeason,
): Promise<void> {
  const when = formatLongDate(selectedDate);
  const time = `${formatTime12(season.startTime)} to ${formatTime12(season.endTime)}`;
  const fee = formatFee(season.feeCents);
  const subject = "You're booked at Nashoba Valley Winery";
  const text = [
    `Hi ${name},`,
    "",
    "You are booked to play at Nashoba Valley Winery.",
    "",
    when,
    time,
    season.location,
    `Fee: ${fee}`,
    "",
    "This date is on our music schedule.",
    "",
    "Please song-check every song you intend to play, and refrain from taking requests unless you are absolutely sure the song and artist are licensed by BMI or ASCAP.",
  ].join("\n");
  const html = `<!DOCTYPE html>
<html>
<body style="margin:0;padding:0;background:#F5F5F0;">
  ${generateBrandedEmailHeader("You're booked", season.location)}
  <div style="padding:28px 24px;font-family:'Segoe UI',Tahoma,Geneva,Verdana,sans-serif;color:#333;background:#ffffff;">
    <p style="margin:0 0 16px;">Hi ${escapeHtml(name)},</p>
    <p style="margin:0 0 16px;">You are booked to play at Nashoba Valley Winery.</p>
    <div style="margin:0 0 18px;padding:16px 18px;background:#F5F5F0;border-radius:8px;">
      <p style="margin:0 0 6px;"><strong>${escapeHtml(when)}</strong></p>
      <p style="margin:0 0 6px;">${escapeHtml(time)}</p>
      <p style="margin:0 0 6px;">${escapeHtml(season.location)}</p>
      <p style="margin:0;">Fee: ${escapeHtml(fee)}</p>
    </div>
    <p style="margin:0 0 12px;">This date is on our music schedule.</p>
    <p style="margin:0;">Please song-check every song you intend to play, and refrain from taking requests unless you are absolutely sure the song and artist are licensed by BMI or ASCAP.</p>
  </div>
  ${generateBrandedEmailFooter(true)}
</body>
</html>`;
  await sendMusicEmail(email, subject, html, text);
}

async function sendDateTakenEmail(name: string, email: string, takenDate: string, remainingDates: string[]): Promise<void> {
  const when = formatLongDate(takenDate);
  const remaining = remainingDates.map(formatLongDate);
  const stillOpen = remaining.length > 0
    ? `The other ${remaining.length === 1 ? "date" : "dates"} you offered ${remaining.length === 1 ? "is" : "are"} still under consideration: ${remaining.join("; ")}. We will email you if you are scheduled.`
    : "That was the only date you offered, so this request is no longer open.";
  const subject = `${when} is already booked`;
  const text = [
    `Hi ${name},`,
    "",
    `${when} is already booked, so we cannot schedule you that day.`,
    "",
    stillOpen,
  ].join("\n");
  const html = `<!DOCTYPE html>
<html>
<body style="margin:0;padding:0;background:#F5F5F0;">
  ${generateBrandedEmailHeader("Date already booked", "Your other dates")}
  <div style="padding:28px 24px;font-family:'Segoe UI',Tahoma,Geneva,Verdana,sans-serif;color:#333;background:#ffffff;line-height:1.5;">
    <p style="margin:0 0 16px;">Hi ${escapeHtml(name)},</p>
    <p style="margin:0 0 16px;"><strong>${escapeHtml(when)}</strong> is already booked, so we cannot schedule you that day.</p>
    <p style="margin:0;">${escapeHtml(stillOpen)}</p>
  </div>
  ${generateBrandedEmailFooter(true)}
</body>
</html>`;
  await sendMusicEmail(email, subject, html, text);
}

async function notifyOthersDateTaken(bookedMusicianId: number, selectedDate: string): Promise<void> {
  const requests = await db.select().from(mediaMusicDateRequests).where(inArray(mediaMusicDateRequests.status, ["submitted", "approved"]));
  const remainingByMusician = new Map<number, Set<string>>();
  for (const request of requests) {
    if (request.musicianId === bookedMusicianId) continue;
    const dates = parsePreferredDates(request.preferredDates);
    if (!dates.includes(selectedDate)) continue;
    const remaining = remainingByMusician.get(request.musicianId) ?? new Set<string>();
    for (const date of dates) {
      if (date !== selectedDate) remaining.add(date);
    }
    remainingByMusician.set(request.musicianId, remaining);
  }
  const musicianIds = Array.from(remainingByMusician.keys());
  if (musicianIds.length === 0) return;
  const musicians = await db.select().from(mediaMusicians).where(eq(mediaMusicians.isActive, true));
  for (const musician of musicians) {
    if (!remainingByMusician.has(musician.id)) continue;
    const email = musician.contactEmail?.trim();
    if (!email) continue;
    const remaining = Array.from(remainingByMusician.get(musician.id) ?? []).sort();
    try {
      await sendDateTakenEmail(musician.name, email, selectedDate, remaining);
    } catch (error) {
      console.error(`[music-booking] Could not tell ${musician.name} that ${selectedDate} was booked:`, error);
    }
  }
}

function tomorrowYmd(): string {
  const [year, month, day] = todayYmd().split("-").map(Number);
  const next = new Date(year, month - 1, day);
  next.setDate(next.getDate() + 1);
  return formatYmd(next);
}

async function claimAndSendPerformanceReminder(eventId: number): Promise<boolean> {
  const [claimed] = await db
    .update(mediaMusicEvents)
    .set({ reminderSentAt: new Date() })
    .where(and(eq(mediaMusicEvents.id, eventId), isNull(mediaMusicEvents.reminderSentAt)))
    .returning();
  if (!claimed) return false;
  const [musician] = claimed.musicianId
    ? await db.select().from(mediaMusicians).where(eq(mediaMusicians.id, claimed.musicianId))
    : [];
  const email = musician?.contactEmail?.trim();
  if (!email) {
    await db.update(mediaMusicEvents).set({ reminderSentAt: null }).where(eq(mediaMusicEvents.id, eventId));
    return false;
  }
  const when = formatLongDate(claimed.eventDate);
  const time = claimed.endTime
    ? `${formatTime12(claimed.startTime)} to ${formatTime12(claimed.endTime)}`
    : formatTime12(claimed.startTime);
  const where = claimed.location || PROGRAM.location;
  const subject = `Reminder: you play tomorrow at Nashoba Valley Winery`;
  const text = [
    `Hi ${musician.name},`,
    "",
    "This is a reminder that you are scheduled to play at Nashoba Valley Winery tomorrow.",
    "",
    when,
    time,
    where,
    "",
    "Please song-check every song you intend to play, and refrain from taking requests unless you are absolutely sure the song and artist are licensed by BMI or ASCAP.",
  ].join("\n");
  const html = `<!DOCTYPE html>
<html>
<body style="margin:0;padding:0;background:#F5F5F0;">
  ${generateBrandedEmailHeader("You play tomorrow", escapeHtml(where))}
  <div style="padding:28px 24px;font-family:'Segoe UI',Tahoma,Geneva,Verdana,sans-serif;color:#333;background:#ffffff;line-height:1.5;">
    <p style="margin:0 0 16px;">Hi ${escapeHtml(musician.name)},</p>
    <p style="margin:0 0 16px;">This is a reminder that you are scheduled to play at Nashoba Valley Winery tomorrow.</p>
    <div style="margin:0 0 18px;padding:16px 18px;background:#F5F5F0;border-radius:8px;">
      <p style="margin:0 0 6px;"><strong>${escapeHtml(when)}</strong></p>
      <p style="margin:0 0 6px;">${escapeHtml(time)}</p>
      <p style="margin:0;">${escapeHtml(where)}</p>
    </div>
    <p style="margin:0;">Please song-check every song you intend to play, and refrain from taking requests unless you are absolutely sure the song and artist are licensed by BMI or ASCAP.</p>
  </div>
  ${generateBrandedEmailFooter(true)}
</body>
</html>`;
  try {
    await sendMusicEmail(email, subject, html, text);
    return true;
  } catch (error) {
    await db.update(mediaMusicEvents).set({ reminderSentAt: null }).where(eq(mediaMusicEvents.id, eventId));
    throw error;
  }
}

export async function sendTomorrowPerformanceReminders(): Promise<{ sent: number; errors: number }> {
  const tomorrow = tomorrowYmd();
  const events = await db
    .select({ id: mediaMusicEvents.id })
    .from(mediaMusicEvents)
    .where(and(
      eq(mediaMusicEvents.isActive, true),
      eq(mediaMusicEvents.eventDate, tomorrow),
      isNull(mediaMusicEvents.reminderSentAt),
    ));
  let sent = 0;
  let errors = 0;
  for (const event of events) {
    try {
      if (await claimAndSendPerformanceReminder(event.id)) sent += 1;
    } catch (error) {
      errors += 1;
      console.error(`[music-booking] Day-before reminder failed for event ${event.id}:`, error);
    }
  }
  console.log(`[music-booking] Day-before reminders: ${sent} sent, ${errors} errors`);
  return { sent, errors };
}

export async function approveDateRequest(requestId: number, selectedDate: string): Promise<{ emailSent: boolean; emailError?: string }> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(selectedDate)) {
    throw new MusicBookingError(400, "Choose a date");
  }

  const booked = await db.transaction(async (tx) => {
    const [request] = await tx.select().from(mediaMusicDateRequests).where(eq(mediaMusicDateRequests.id, requestId));
    if (!request) throw new MusicBookingError(404, "Date request not found");
    if (request.status !== "submitted" && request.status !== "approved") throw new MusicBookingError(400, "This musician has not submitted dates yet");
    const preferred = parsePreferredDates(request.preferredDates);
    if (!preferred.includes(selectedDate)) {
      throw new MusicBookingError(400, "Choose one of the dates this musician submitted");
    }

    const [season] = await tx.select().from(mediaMusicBookingSeasons).where(eq(mediaMusicBookingSeasons.id, request.seasonId));
    if (!season) throw new MusicBookingError(400, "Booking season not found");
    const musicBlocks = await blockedHostDates("music");
    if (musicBlocks.has(selectedDate)) throw new MusicBookingError(400, "That date is not open in this invitation");
    if (selectedDate < todayYmd()) throw new MusicBookingError(400, "That date has already passed");

    const events = await tx
      .select({
        id: mediaMusicEvents.id,
        eventDate: mediaMusicEvents.eventDate,
        musicianId: mediaMusicEvents.musicianId,
        title: mediaMusicEvents.title,
      })
      .from(mediaMusicEvents)
      .where(
        and(
          eq(mediaMusicEvents.isActive, true),
          gte(mediaMusicEvents.eventDate, season.startDate),
          lte(mediaMusicEvents.eventDate, season.endDate),
        ),
      );
    if (events.some((event) => event.eventDate === selectedDate)) {
      throw new MusicBookingError(409, "That date is already booked");
    }

    const [musician] = await tx.select().from(mediaMusicians).where(eq(mediaMusicians.id, request.musicianId));
    if (!musician) throw new MusicBookingError(400, "Musician not found");

    const [event] = await tx
      .insert(mediaMusicEvents)
      .values({
        musicianId: musician.id,
        title: `${musician.name} Live`.slice(0, 255),
        eventDate: selectedDate,
        startTime: (await planHoursForDate("music", selectedDate))?.startTime || season.startTime,
        endTime: (await planHoursForDate("music", selectedDate))?.endTime || season.endTime,
        location: season.location,
        isActive: true,
        isFeatured: false,
      })
      .returning();

    await tx
      .update(mediaMusicDateRequests)
      .set({
        status: "approved",
        selectedDate,
        musicEventId: event.id,
        reviewedAt: new Date(),
      })
      .where(eq(mediaMusicDateRequests.id, request.id));

    return { musician, season, selectedDate, eventId: event.id };
  });

  await notifyOthersDateTaken(booked.musician.id, booked.selectedDate);
  if (booked.selectedDate === tomorrowYmd() && new Date().getHours() >= 8) {
    try {
      await claimAndSendPerformanceReminder(booked.eventId);
    } catch (error) {
      console.error(`[music-booking] Could not send the day-before reminder for event ${booked.eventId}:`, error);
    }
  }

  const email = booked.musician.contactEmail?.trim();
  if (!email) return { emailSent: false, emailError: "Musician has no email address" };
  try {
    await sendConfirmationEmail(booked.musician.name, email, booked.selectedDate, booked.season);
    return { emailSent: true };
  } catch (error) {
    return { emailSent: false, emailError: error instanceof Error ? error.message : "Email failed" };
  }
}

async function sendUnapprovalEmail(
  name: string,
  email: string,
  selectedDate: string,
  remainingDates: string[],
): Promise<void> {
  const when = formatLongDate(selectedDate);
  const remaining = remainingDates.map(formatLongDate);
  const stillBooked = remaining.length > 0
    ? `You are still booked on ${remaining.join("; ")}.`
    : "This date is no longer on the music schedule.";
  const subject = `${when} is no longer booked`;
  const text = [
    `Hi ${name},`,
    "",
    `${when} is no longer booked at Nashoba Valley Winery.`,
    "",
    stillBooked,
    "",
    "We will email you if you are scheduled.",
  ].join("\n");
  const html = `<!DOCTYPE html>
<html>
<body style="margin:0;padding:0;background:#F5F5F0;">
  ${generateBrandedEmailHeader("Date no longer booked", "Music schedule")}
  <div style="padding:28px 24px;font-family:'Segoe UI',Tahoma,Geneva,Verdana,sans-serif;color:#333;background:#ffffff;line-height:1.5;">
    <p style="margin:0 0 16px;">Hi ${escapeHtml(name)},</p>
    <p style="margin:0 0 16px;"><strong>${escapeHtml(when)}</strong> is no longer booked at Nashoba Valley Winery.</p>
    <p style="margin:0 0 12px;">${escapeHtml(stillBooked)}</p>
    <p style="margin:0;">We will email you if you are scheduled.</p>
  </div>
  ${generateBrandedEmailFooter(true)}
</body>
</html>`;
  await sendMusicEmail(email, subject, html, text);
}

export async function unapproveMusicEvent(eventId: number): Promise<{ emailSent: boolean; emailError?: string }> {
  if (!Number.isInteger(eventId) || eventId <= 0) throw new MusicBookingError(400, "Choose a booked date");
  const [event] = await db.select().from(mediaMusicEvents).where(eq(mediaMusicEvents.id, eventId));
  if (!event || !event.isActive) throw new MusicBookingError(404, "That music date is not booked");
  if (!event.musicianId) throw new MusicBookingError(400, "That date has no musician to unapprove");

  const [musician] = await db.select().from(mediaMusicians).where(eq(mediaMusicians.id, event.musicianId));
  const otherEvents = await db
    .select({ eventDate: mediaMusicEvents.eventDate })
    .from(mediaMusicEvents)
    .where(and(eq(mediaMusicEvents.musicianId, event.musicianId), eq(mediaMusicEvents.isActive, true)));
  const remainingDates = otherEvents
    .map((row) => row.eventDate)
    .filter((date) => date !== event.eventDate)
    .sort();

  await reopenDateRequestForEvent(event.id);
  await db.delete(mediaMusicEvents).where(eq(mediaMusicEvents.id, event.id));

  const email = musician?.contactEmail?.trim();
  if (!musician || !email) {
    return { emailSent: false, emailError: musician ? "Musician has no email address" : "Musician not found" };
  }
  try {
    await sendUnapprovalEmail(musician.name, email, event.eventDate, remainingDates);
    return { emailSent: true };
  } catch (error) {
    return { emailSent: false, emailError: error instanceof Error ? error.message : "Email failed" };
  }
}

export async function unapproveDateRequest(requestId: number, selectedDate: string): Promise<{ emailSent: boolean; emailError?: string }> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(selectedDate)) throw new MusicBookingError(400, "Choose a date");
  const [request] = await db.select().from(mediaMusicDateRequests).where(eq(mediaMusicDateRequests.id, requestId));
  if (!request) throw new MusicBookingError(404, "Date request not found");
  const [event] = await db
    .select({ id: mediaMusicEvents.id })
    .from(mediaMusicEvents)
    .where(and(
      eq(mediaMusicEvents.musicianId, request.musicianId),
      eq(mediaMusicEvents.eventDate, selectedDate),
      eq(mediaMusicEvents.isActive, true),
    ));
  if (!event) throw new MusicBookingError(400, "That date is not booked for this musician");
  return unapproveMusicEvent(event.id);
}

export async function reopenDateRequestForEvent(eventId: number): Promise<void> {
  if (!Number.isInteger(eventId) || eventId <= 0) return;
  const [event] = await db.select().from(mediaMusicEvents).where(eq(mediaMusicEvents.id, eventId));
  if (!event?.musicianId) return;
  const requests = await db
    .select()
    .from(mediaMusicDateRequests)
    .where(and(eq(mediaMusicDateRequests.musicianId, event.musicianId), eq(mediaMusicDateRequests.status, "approved")));
  const remainingEvents = await db
    .select({ id: mediaMusicEvents.id, eventDate: mediaMusicEvents.eventDate })
    .from(mediaMusicEvents)
    .where(and(eq(mediaMusicEvents.musicianId, event.musicianId), eq(mediaMusicEvents.isActive, true)));
  for (const request of requests) {
    const preferred = parsePreferredDates(request.preferredDates);
    if (request.musicEventId !== eventId && !preferred.includes(event.eventDate)) continue;
    const stillBooked = remainingEvents.filter((row) => row.id !== eventId && preferred.includes(row.eventDate));
    if (stillBooked.length === 0) {
      await db
        .update(mediaMusicDateRequests)
        .set({ status: "submitted", selectedDate: null, musicEventId: null })
        .where(eq(mediaMusicDateRequests.id, request.id));
    } else if (request.musicEventId === eventId) {
      await db
        .update(mediaMusicDateRequests)
        .set({ selectedDate: stillBooked[0].eventDate, musicEventId: stillBooked[0].id })
        .where(eq(mediaMusicDateRequests.id, request.id));
    }
  }
}

export async function declineDateRequest(requestId: number, reviewNotes?: string): Promise<void> {
  const [request] = await db.select().from(mediaMusicDateRequests).where(eq(mediaMusicDateRequests.id, requestId));
  if (!request) throw new MusicBookingError(404, "Date request not found");
  if (request.status === "approved") throw new MusicBookingError(400, "This date is already booked");
  if (request.status !== "submitted" && request.status !== "invited") {
    throw new MusicBookingError(400, "This request is not waiting for review");
  }
  await db
    .update(mediaMusicDateRequests)
    .set({
      status: "declined",
      reviewedAt: new Date(),
      reviewNotes: reviewNotes?.trim() || null,
      selectedDate: null,
    })
    .where(eq(mediaMusicDateRequests.id, request.id));
}

export type PublicDatePick = {
  musicianName: string;
  status: string;
  selectedDate: string | null;
  preferredDates: string[];
  season: {
    location: string;
    startTime: string;
    endTime: string;
    feeCents: number;
    startDate: string;
    endDate: string;
    daysLabel: string;
  };
  dates: { date: string; taken: boolean; mine?: boolean }[];
  licensingAcknowledged: boolean;
  bookedDates: string[];
  letter: string;
};

export async function getPublicDatePick(token: string): Promise<PublicDatePick> {
  const loaded = await loadByToken(token);
  const musicBlocks = await blockedHostDates("music");
  const slots = slotList(loaded.season, loaded.events).filter((slot) => !musicBlocks.has(slot.date));
  return {
    musicianName: loaded.musician.name,
    status: loaded.request.status,
    selectedDate: loaded.request.selectedDate,
    preferredDates: parsePreferredDates(loaded.request.preferredDates),
    season: {
      location: loaded.season.location,
      startTime: loaded.season.startTime,
      endTime: loaded.season.endTime,
      feeCents: loaded.season.feeCents,
      startDate: loaded.season.startDate,
      endDate: loaded.season.endDate,
      daysLabel: daysLabel(loaded.season.daysOfWeek),
    },
    dates: Array.from(new Set([
      ...slots.filter((slot) => !slot.past).map((slot) => slot.date),
      ...parsePreferredDates(loaded.request.preferredDates).filter((date) => date >= todayYmd() && !musicBlocks.has(date)),
    ]))
      .sort()
      .map((date) => {
        const holder = loaded.events.find((event) => event.eventDate === date);
        const mine = holder?.musicianId === loaded.musician.id;
        return { date, taken: Boolean(holder) && !mine, mine };
      }),
    licensingAcknowledged: loaded.request.licensingAcknowledged,
    bookedDates: loaded.events
      .filter((event) => event.musicianId === loaded.musician.id)
      .map((event) => event.eventDate)
      .sort(),
    letter: fillLetter(loaded.season.emailBody || "", loaded.musician.name),
  };
}

export async function submitPublicDatePick(token: string, dates: string[], licensingAcknowledged: boolean): Promise<PublicDatePick> {
  if (!licensingAcknowledged) {
    throw new MusicBookingError(400, "Please agree to song-check your music and to the BMI and ASCAP policy");
  }
  const unique = Array.from(new Set(dates));
  if (unique.length === 0) throw new MusicBookingError(400, "Pick at least one date");
  if (unique.length > 40 || unique.some((date) => !/^\d{4}-\d{2}-\d{2}$/.test(date))) {
    throw new MusicBookingError(400, "Pick dates from the list");
  }

  const loaded = await loadByToken(token);
  const today = todayYmd();
  const musicBlocks = await blockedHostDates("music");
  const open = new Set(seasonDateList(loaded.season).filter((date) => !musicBlocks.has(date)));
  const preferred = new Set(parsePreferredDates(loaded.request.preferredDates));
  const mine = new Set(loaded.events.filter((event) => event.musicianId === loaded.musician.id).map((event) => event.eventDate));
  const takenByOther = new Set(loaded.events.filter((event) => event.musicianId !== loaded.musician.id).map((event) => event.eventDate));
  const chosen = Array.from(new Set([...unique, ...mine]));
  const blocked = chosen.filter((date) => date < today || musicBlocks.has(date) || takenByOther.has(date) || (!open.has(date) && !mine.has(date) && !preferred.has(date)));
  if (blocked.length > 0) {
    throw new MusicBookingError(400, `These dates are not open: ${blocked.map(formatLongDate).join(", ")}`);
  }
  await db
    .update(mediaMusicDateRequests)
    .set({
      preferredDates: JSON.stringify(chosen.slice().sort()),
      status: mine.size > 0 ? "approved" : "submitted",
      submittedAt: new Date(),
      reviewNotes: null,
      licensingAcknowledged: true,
    })
    .where(eq(mediaMusicDateRequests.id, loaded.request.id));

  return getPublicDatePick(token);
}

async function loadByToken(token: string): Promise<{
  request: MusicDateRequest;
  musician: typeof mediaMusicians.$inferSelect;
  season: MusicBookingSeason;
  events: SeasonEvent[];
}> {
  if (!/^[a-f0-9]{32,64}$/i.test(token)) throw new MusicBookingError(404, "This date link is not valid");
  const [request] = await db.select().from(mediaMusicDateRequests).where(eq(mediaMusicDateRequests.token, token));
  if (!request) throw new MusicBookingError(404, "This date link is not valid");
  const [musician] = await db.select().from(mediaMusicians).where(eq(mediaMusicians.id, request.musicianId));
  const [season] = await db.select().from(mediaMusicBookingSeasons).where(eq(mediaMusicBookingSeasons.id, request.seasonId));
  if (!musician || !season) throw new MusicBookingError(404, "This date link is not valid");
  const events = await seasonEvents(season);
  return { request, musician, season, events };
}
