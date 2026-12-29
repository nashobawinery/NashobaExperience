import { z } from "zod";
import type { WebsiteContent } from "./website";

/** Central hours kept in Media Center > Hours. The website, the Ask box and function scheduling all read this. */

export const HOURS_LOCATIONS = ["winery", "knoll", "pavilion", "js"] as const;
export type HoursLocation = (typeof HOURS_LOCATIONS)[number];
export const LOCATION_NAMES: Record<HoursLocation, string> = { winery: "The winery", knoll: "The Knoll", pavilion: "The Pavilion", js: "J’s Restaurant" };

export const HOURS_HOLIDAYS = {
  newyear: "New Year’s Day",
  july4: "July 4",
  thanksgiving: "Thanksgiving Day",
  christmas: "Christmas Day",
  thanksgivingeve: "Thanksgiving Eve",
  christmaseve: "Christmas Eve",
  newyearseve: "New Year’s Eve",
} as const;
export type HoursHoliday = keyof typeof HOURS_HOLIDAYS;

const time = z.string().regex(/^\d\d:\d\d$/, "Use a time like 11:00");
const date = z.string().regex(/^\d{4}-\d\d-\d\d$/, "Choose a date");
const dayHoursSchema = z.object({
  open: z.boolean(),
  start: time,
  end: time,
  food: z.boolean(),
  foodStart: time,
  foodEnd: time,
}).refine((d) => !d.open || d.end > d.start, "Closing time must be after opening time")
  .refine((d) => !d.food || d.foodEnd > d.foodStart, "Food end time must be after food start time");
export type DayHours = z.infer<typeof dayHoursSchema>;

const closedFlags = z.object({ winery: z.boolean(), knoll: z.boolean(), pavilion: z.boolean(), js: z.boolean() });
export const hoursBookSchema = z.object({
  week: z.object({
    winery: z.array(dayHoursSchema).length(7),
    knoll: z.array(dayHoursSchema).length(7),
    pavilion: z.array(dayHoursSchema).length(7),
    js: z.array(dayHoursSchema).length(7),
  }),
  holidays: z.record(z.enum(Object.keys(HOURS_HOLIDAYS) as [HoursHoliday, ...HoursHoliday[]]), closedFlags),
  closures: z.array(z.object({
    id: z.string().max(40),
    location: z.enum(HOURS_LOCATIONS),
    from: date,
    to: date,
    kind: z.enum(["closed", "food"]),
    reason: z.string().trim().min(1).max(80),
  }).refine((c) => c.to >= c.from, "The last day must be on or after the first day")).max(80),
  overrides: z.array(z.object({
    id: z.string().max(40),
    date,
    location: z.enum(HOURS_LOCATIONS),
    open: z.boolean(),
    start: time,
    end: time,
    food: z.boolean(),
    foodStart: time,
    foodEnd: time,
    note: z.string().trim().max(80).optional(),
  })).max(200),
});
export type HoursBook = z.infer<typeof hoursBookSchema>;

export type LocationDay = {
  location: HoursLocation;
  open: boolean;
  start: string;
  end: string;
  food: boolean;
  foodStart: string;
  foodEnd: string;
  why: string;
};

const pad = (n: number) => String(n).padStart(2, "0");
const parse = (s: string) => { const [y, m, d] = s.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d, 12)); };
const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (s: string, n: number) => { const d = parse(s); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
const dow = (s: string) => parse(s).getUTCDay();
const thanksgiving = (y: number) => {
  const first = new Date(Date.UTC(y, 10, 1, 12)).getUTCDay();
  return `${y}-11-${pad(1 + ((4 - first + 7) % 7) + 21)}`;
};

export function holidayDate(key: HoursHoliday, year: number): string {
  const t = thanksgiving(year);
  if (key === "thanksgiving") return t;
  if (key === "thanksgivingeve") return addDays(t, -1);
  return ({ newyear: `${year}-01-01`, july4: `${year}-07-04`, christmaseve: `${year}-12-24`, christmas: `${year}-12-25`, newyearseve: `${year}-12-31` } as Record<string, string>)[key];
}

export function holidayOn(s: string): HoursHoliday | undefined {
  const year = Number(s.slice(0, 4));
  return (Object.keys(HOURS_HOLIDAYS) as HoursHoliday[]).find((k) => holidayDate(k, year) === s);
}

export function holidayYears(fromYear: number, count = 2) {
  return Array.from({ length: count }, (_, i) => fromYear + i).flatMap((year) =>
    (Object.keys(HOURS_HOLIDAYS) as HoursHoliday[]).map((key) => ({ key, name: HOURS_HOLIDAYS[key], year, date: holidayDate(key, year) })),
  );
}

const shut = (location: HoursLocation, why: string): LocationDay => ({ location, open: false, start: "11:00", end: "17:00", food: false, foodStart: "11:00", foodEnd: "16:00", why });

/** What one location is doing on one date, after weekly hours, holidays, closures and date overrides. */
export function locationOn(book: HoursBook, date: string, location: HoursLocation): LocationDay {
  const over = book.overrides.find((o) => o.date === date && o.location === location);
  if (over) {
    return {
      location, open: over.open, start: over.start, end: over.end, food: over.open && over.food, foodStart: over.foodStart, foodEnd: over.foodEnd,
      why: over.note || (over.open ? `${LOCATION_NAMES[location]} has special hours on this date.` : `${LOCATION_NAMES[location]} is closed on this date.`),
    };
  }
  const closed = book.closures.find((c) => c.location === location && c.kind === "closed" && date >= c.from && date <= c.to);
  if (closed) return shut(location, `${LOCATION_NAMES[location]} is closed for ${closed.reason}.`);
  const holiday = holidayOn(date);
  if (holiday && book.holidays[holiday]?.[location]) return shut(location, `${LOCATION_NAMES[location]} is closed on ${HOURS_HOLIDAYS[holiday]}.`);
  const day = book.week[location][dow(date)];
  if (!day?.open) return shut(location, `${LOCATION_NAMES[location]} is closed on this weekday.`);
  const foodShut = book.closures.find((c) => c.location === location && c.kind === "food" && date >= c.from && date <= c.to);
  const food = day.food && !foodShut;
  return {
    location, open: true, start: day.start, end: day.end, food, foodStart: day.foodStart, foodEnd: day.foodEnd,
    why: foodShut ? `${LOCATION_NAMES[location]} is open, and food is closed for ${foodShut.reason}.` : food ? `${LOCATION_NAMES[location]} is open, and food is offered.` : `${LOCATION_NAMES[location]} is open.`,
  };
}

export function dayHours(book: HoursBook, date: string): Record<HoursLocation, LocationDay> {
  return Object.fromEntries(HOURS_LOCATIONS.map((location) => [location, locationOn(book, date, location)])) as Record<HoursLocation, LocationDay>;
}

export function isJsLocation(name: string | null | undefined) {
  return !!name && /j['’]?s\b|restaurant|private dining/i.test(name);
}

/** Maps a booking or event location name onto the Hours record. */
export function hoursLocationOf(name: string | null | undefined): HoursLocation | null {
  if (!name) return null;
  if (/pavilion/i.test(name)) return "pavilion";
  if (/knoll/i.test(name)) return "knoll";
  if (isJsLocation(name)) return "js";
  if (/patio|terrace|distillery|winery/i.test(name)) return "winery";
  return null;
}

const DEPARTMENT_HOURS: Record<string, HoursLocation> = {
  tasting_room: "winery",
  retail: "winery",
  the_knoll: "knoll",
  pavilion: "pavilion",
  js_restaurant: "js",
};

/** Maps a daily-report or procedure department onto the Hours record. */
export function hoursLocationForDepartment(department: string | null | undefined): HoursLocation | null {
  if (!department) return null;
  const key = department.trim().toLowerCase().replace(/[\s-]+/g, "_");
  return DEPARTMENT_HOURS[key] ?? hoursLocationOf(department);
}

/** Daily reports and opening or closing procedures are required only when that location is open. */
export function departmentHoursOn(book: HoursBook, department: string | null | undefined, date: string) {
  const location = hoursLocationForDepartment(department);
  if (!location) return { location: null, open: true, required: true, why: null as string | null };
  const day = locationOn(book, date, location);
  return { location, open: day.open, required: day.open, why: day.open ? null : day.why };
}

const clockOf = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return (h % 12 || 12) + (m ? ":" + String(m).padStart(2, "0") : "") + (h < 12 ? " am" : " pm");
};
const minsOf = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + (m || 0); };
const weekText = (d: DayHours) => {
  if (!d.open) return "Closed";
  const open = `${clockOf(d.start)} to ${clockOf(d.end)}`;
  if (!d.food) return `${open}\nNo food`;
  if (d.foodStart !== d.start || d.foodEnd !== d.end) return `${open}\nFood ${clockOf(d.foodStart)} to ${clockOf(d.foodEnd)}`;
  return open;
};
const jsWeekText = (d: DayHours, dow: number) => {
  if (!d.open) return "Closed";
  const lastLunch = d.food && minsOf(d.foodEnd) <= 14 * 60 ? d.foodEnd : "14:00";
  const lastDinner = d.food && minsOf(d.foodEnd) > 16 * 60 ? d.foodEnd : "20:00";
  if (dow === 0) return `Brunch reservations ${clockOf(d.start)} to ${clockOf(lastLunch)}\nWe close at ${clockOf(d.end)}`;
  if (minsOf(d.end) > 16 * 60) return `Lunch reservations ${clockOf(d.start)} to ${clockOf(lastLunch)}\nDinner reservations 5 pm to ${clockOf(lastDinner)}\nWe close at ${clockOf(d.end)}`;
  return `Lunch reservations ${clockOf(d.start)} to ${clockOf(lastLunch)}\nWe close at ${clockOf(d.end)}`;
};

/** The usual week for one location, with matching days joined together. */
export function weekFromBook(book: HoursBook, location: HoursLocation) {
  const order = [1, 2, 3, 4, 5, 6, 0], names = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const out: { from: number; to: number; text: string }[] = [];
  for (const d of order) {
    const text = location === "js" ? jsWeekText(book.week.js[d], d) : weekText(book.week[location][d]), last = out[out.length - 1];
    if (last?.text === text) last.to = d;
    else out.push({ from: d, to: d, text });
  }
  return out.map((x) => ({ days: x.from === x.to ? names[x.from] : `${names[x.from]} to ${names[x.to]}`, text: x.text }));
}

/** Open or closed right now, from the Hours record. */
export function statusFromBook(book: HoursBook, location: HoursLocation, now: { date: string; min: number }) {
  const today = locationOn(book, now.date, location);
  if (today.open) {
    if (now.min >= minsOf(today.start) && now.min < minsOf(today.end)) return { open: true, text: `Open now until ${clockOf(today.end)}` };
    if (now.min < minsOf(today.start)) return { open: false, text: `Opens today at ${clockOf(today.start)}` };
  }
  for (let i = 1; i <= 21; i++) {
    const d = addDays(now.date, i), next = locationOn(book, d, location);
    if (!next.open) continue;
    const when = i === 1 ? "tomorrow" : i < 7 ? new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: "UTC" }).format(parse(d)) : new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" }).format(parse(d));
    return { open: false, text: `Closed now. Next open ${when} at ${clockOf(next.start)}` };
  }
  return { open: false, text: today.why || "Closed now" };
}

export function closedNotice(book: HoursBook, locationName: string | null | undefined, date: string): string | null {
  const location = hoursLocationOf(locationName);
  if (!location) return null;
  const day = locationOn(book, date, location);
  return day.open ? null : day.why;
}

const ACTIVITY_LOCATION: Record<string, HoursLocation> = { knoll: "knoll", pavilion: "pavilion", plates: "pavilion" };

/** Puts Media Center hours onto the website content the calendar and Ask box already use. */
export function applyHoursBook(c: WebsiteContent, book: HoursBook): WebsiteContent {
  const next: WebsiteContent = structuredClone(c);
  next.holidays = {
    newyear: { winery: book.holidays.newyear?.winery ? "closed" : "usual", js: book.holidays.newyear?.js ? "closed" : "usual" },
    july4: { winery: book.holidays.july4?.winery ? "closed" : "usual", js: book.holidays.july4?.js ? "closed" : "usual" },
    thanksgivingeve: { winery: book.holidays.thanksgivingeve?.winery ? "closed" : "usual", js: book.holidays.thanksgivingeve?.js ? "closed" : "usual" },
    thanksgiving: { winery: book.holidays.thanksgiving?.winery ? "closed" : "usual", js: book.holidays.thanksgiving?.js ? "closed" : "usual" },
    christmaseve: { winery: book.holidays.christmaseve?.winery ? "closed" : "usual", js: book.holidays.christmaseve?.js ? "closed" : "usual" },
    christmas: { winery: book.holidays.christmas?.winery ? "closed" : "usual", js: book.holidays.christmas?.js ? "closed" : "usual" },
    newyearseve: { winery: book.holidays.newyearseve?.winery ? "closed" : "usual", js: book.holidays.newyearseve?.js ? "closed" : "usual" },
  };
  next.closings = book.closures.filter((x) => x.kind === "closed" && (x.location === "winery" || x.location === "js")).map((x) => ({ id: x.id, place: x.location === "js" ? "js" : "winery", from: x.from, to: x.to, reason: x.reason }));
  next.hours = next.hours.map((row) => {
    const place = row.place === "js" ? "js" : ACTIVITY_LOCATION[row.activity] ?? "winery";
    return { ...row, days: row.days.filter((d) => book.week[place][d]?.open) };
  }).filter((row) => row.days.length);
  for (const over of book.overrides) {
    if (over.location !== "winery" && over.location !== "js") continue;
    next.special = next.special.filter((s) => !(s.date === over.date && s.place === over.location));
    if (over.open) next.special.push({ id: over.id, place: over.location, date: over.date, start: over.start, end: over.end });
    else next.closings.push({ id: over.id, place: over.location, from: over.date, to: over.date, reason: over.note || "a closed day" });
  }
  return next;
}

export function keepOpenItems<T extends { activity: string; place: string }>(items: T[], book: HoursBook, date: string): T[] {
  const day = dayHours(book, date);
  return items.filter((item) => {
    if (item.activity === "knoll") return day.knoll.open && day.knoll.food;
    if (item.activity === "pavilion" || item.activity === "plates") return day.pavilion.open && day.pavilion.food;
    if (item.place === "js") return day.js.open;
    if (item.place === "winery") return day.winery.open;
    return day.winery.open;
  });
}

export type DayAlert = { place: "all" | HoursLocation; text: string };
export type PrivateHold = { location: string; start: string };

const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];
const holdPlace = (name: string): HoursLocation | null => (/pavilion/i.test(name) ? "pavilion" : /restaurant|private dining|j['’]?s/i.test(name) ? "js" : hoursLocationOf(name));
const holdWhen = (hold: PrivateHold) => (/brunch/i.test(hold.location) ? "for brunch" : /lunch/i.test(hold.location) ? "at lunch" : /evening/i.test(hold.location) || hold.start >= "16:00" ? "this evening" : "today");
const winterKnoll = (book: HoursBook, date: string) => {
  if (locationOn(book, date, "knoll").open) return false;
  return book.closures.some((c) => c.location === "knoll" && c.kind === "closed" && date >= c.from && date <= c.to && /winter/i.test(c.reason));
};
const joinDays = (days: number[]) => {
  const sorted = WEEK_ORDER.filter((d) => days.includes(d));
  if (!sorted.length) return "";
  const groups: number[][] = [];
  for (const d of sorted) {
    const last = groups[groups.length - 1];
    const prev = last?.[last.length - 1];
    if (last && WEEK_ORDER.indexOf(d) === WEEK_ORDER.indexOf(prev) + 1) last.push(d);
    else groups.push([d]);
  }
  const parts = groups.map((g) => g.length === 1 ? WEEKDAY_NAMES[g[0]] : g.length === 2 ? `${WEEKDAY_NAMES[g[0]]} and ${WEEKDAY_NAMES[g[1]]}` : `${WEEKDAY_NAMES[g[0]]} through ${WEEKDAY_NAMES[g[g.length - 1]]}`);
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
};
const openDays = (book: HoursBook, location: HoursLocation) => WEEK_ORDER.filter((d) => book.week[location][d].open);
const usualOpen = (book: HoursBook, location: HoursLocation) => {
  const days = openDays(book, location);
  if (!days.length) return "";
  if (days.length === 7) return "open every day";
  return `only open on ${joinDays(days)}`;
};
const jsUsual = (book: HoursBook) => {
  const lunch: number[] = [], evening: number[] = [], brunch: number[] = [];
  for (const d of WEEK_ORDER) {
    const day = book.week.js[d];
    if (!day.open) continue;
    if (d === 0 && minsOf(day.end) <= 15 * 60) brunch.push(d);
    else {
      if (minsOf(day.start) < 16 * 60) lunch.push(d);
      if (minsOf(day.end) > 16 * 60) evening.push(d);
    }
  }
  const bits = [
    lunch.length ? `lunch ${joinDays(lunch)}` : "",
    evening.length ? `evening service ${joinDays(evening)}` : "",
    brunch.length ? `${joinDays(brunch)} brunch` : "",
  ].filter(Boolean);
  return bits.length === 1 ? bits[0] : bits.length === 2 ? `${bits[0]} and ${bits[1]}` : `${bits.slice(0, -1).join(", ")} and ${bits[bits.length - 1]}`;
};
const closedWhy = (book: HoursBook, date: string, location: HoursLocation, name: string) => {
  const why = locationOn(book, date, location).why;
  if (/weekday/i.test(why)) {
    if (location === "js") {
      const usual = jsUsual(book);
      return usual ? `${name} is closed, as it serves ${usual}.` : `${name} is closed.`;
    }
    const usual = usualOpen(book, location);
    return usual ? `${name} is closed, as it is ${usual}.` : `${name} is closed.`;
  }
  if (/winter/i.test(why) && location === "knoll") return "The Knoll, our outdoor restaurant, is closed for the season.";
  return why.replace(/\.$/, "") + ".";
};

/** Friendly notes for What’s happening, from Hours and any private-event holds. */
export function guestDayNotes(book: HoursBook, date: string, holds: PrivateHold[] = []): DayAlert[] {
  const hours = dayHours(book, date), alerts: DayAlert[] = [];
  if (HOURS_LOCATIONS.every((id) => !hours[id].open)) {
    const holiday = holidayOn(date);
    return [{ place: "all", text: holiday ? `We’re closed on ${HOURS_HOLIDAYS[holiday]}.` : "We’re closed on this date." }];
  }
  const jsHolds = holds.filter((h) => holdPlace(h.location) === "js");
  const pavHolds = holds.filter((h) => holdPlace(h.location) === "pavilion");
  if (winterKnoll(book, date)) {
    alerts.push({
      place: "knoll",
      text: hours.pavilion.open && !pavHolds.length
        ? "The Knoll, our outdoor restaurant, is closed for the season. The Pavilion is serving the Knoll menu."
        : "The Knoll, our outdoor restaurant, is closed for the season.",
    });
  } else if (!hours.knoll.open) {
    alerts.push({ place: "knoll", text: closedWhy(book, date, "knoll", "The Knoll") });
  }
  if (pavHolds.length) {
    alerts.push({ place: "pavilion", text: "The Pavilion is hosting a private event, so lunch there is not available." });
  } else if (!hours.pavilion.open) {
    alerts.push({ place: "pavilion", text: closedWhy(book, date, "pavilion", "The Pavilion") });
  }
  if (jsHolds.length && hours.js.open) {
    const when = jsHolds.every((h) => holdWhen(h) === "this evening") ? "this evening" : jsHolds.length === 1 ? holdWhen(jsHolds[0]) : "today";
    alerts.push({ place: "js", text: `J’s Restaurant is hosting a private event ${when}, so reservations are not available.` });
  } else if (!hours.js.open) {
    alerts.push({ place: "js", text: closedWhy(book, date, "js", "J’s Restaurant") });
  }
  if (!hours.winery.open) alerts.push({ place: "winery", text: closedWhy(book, date, "winery", "The winery") });
  return alerts;
}

/** Hides public dining that a private event has taken for the day. */
export function hideHeldItems<T extends { activity: string; place: string }>(items: T[], holds: PrivateHold[] = []): T[] {
  const js = holds.some((h) => holdPlace(h.location) === "js"), pav = holds.some((h) => holdPlace(h.location) === "pavilion");
  return items.filter((item) => !(pav && (item.activity === "pavilion" || item.activity === "plates")) && !(js && item.place === "js"));
}

const day = (open: boolean, start: string, end: string, food = open, foodStart = start, foodEnd = end): DayHours => ({ open, start, end, food, foodStart, foodEnd });
const week = (days: DayHours[]) => days;
const closedAll = { winery: true, knoll: true, pavilion: true, js: true };
const openAll = { winery: false, knoll: false, pavilion: false, js: false };

export const hoursSeed: HoursBook = {
  week: {
    winery: week([day(true, "11:00", "17:00", true, "11:00", "16:00"), day(true, "11:00", "17:00", true, "11:00", "16:00"), day(true, "11:00", "17:00", true, "11:00", "16:00"), day(true, "11:00", "17:00", true, "11:00", "16:00"), day(true, "11:00", "18:00", true, "11:00", "16:00"), day(true, "11:00", "18:00", true, "11:00", "16:30"), day(true, "11:00", "18:00", true, "11:00", "16:30")]),
    knoll: week([day(true, "11:00", "18:00", true, "11:00", "16:00"), day(false, "11:00", "18:00", false), day(false, "11:00", "18:00", false), day(false, "11:00", "18:00", false), day(true, "11:00", "18:00", true, "11:00", "16:00"), day(true, "11:00", "18:00", true, "11:00", "16:00"), day(true, "11:00", "18:00", true, "11:00", "16:00")]),
    pavilion: week([day(true, "11:00", "17:00", true, "11:00", "16:30"), day(false, "11:00", "17:00", false), day(false, "11:00", "17:00", false), day(false, "11:00", "17:00", false), day(false, "11:00", "17:00", false), day(false, "11:00", "17:00", false), day(true, "11:00", "17:00", true, "11:00", "16:30")]),
    js: week([day(true, "10:00", "15:30", true, "10:00", "14:00"), day(false, "11:30", "15:30", false), day(false, "11:30", "15:30", false), day(true, "11:30", "15:30", true, "11:30", "14:00"), day(true, "11:30", "22:30", true, "11:30", "20:00"), day(true, "11:30", "22:30", true, "11:30", "20:00"), day(true, "11:30", "22:30", true, "11:30", "20:00")]),
  },
  holidays: {
    newyear: closedAll, july4: closedAll, thanksgiving: closedAll, christmas: closedAll,
    thanksgivingeve: { ...openAll, js: true }, christmaseve: openAll, newyearseve: { ...openAll, js: true },
  },
  closures: [
    { id: "js-winter-27", location: "js", from: "2026-12-30", to: "2027-01-12", kind: "closed", reason: "winter break" },
    { id: "knoll-food-winter", location: "knoll", from: "2026-12-01", to: "2027-04-01", kind: "food", reason: "winter" },
    { id: "knoll-closed-winter", location: "knoll", from: "2026-12-01", to: "2027-04-01", kind: "closed", reason: "winter" },
  ],
  overrides: [
    { id: "nye26", date: "2026-12-31", location: "winery", open: true, start: "11:00", end: "18:00", food: true, foodStart: "11:00", foodEnd: "16:00", note: "New Year’s Eve hours" },
  ],
};

const OLD_JS_WEEK = [
  day(true, "10:00", "14:00", true, "10:00", "14:00"), day(false, "11:30", "14:00", false), day(false, "11:30", "14:00", false), day(true, "11:30", "14:00", true, "11:30", "14:00"),
  day(true, "11:30", "19:30", true, "11:30", "19:30"), day(true, "11:30", "19:30", true, "11:30", "19:30"), day(true, "11:30", "19:30", true, "11:30", "19:30"),
];

const sameDay = (a: DayHours, b: DayHours) => a.open === b.open && a.start === b.start && a.end === b.end && a.food === b.food && a.foodStart === b.foodStart && a.foodEnd === b.foodEnd;

/** If J’s still has the old single span that ended at the last dinner reservation, use reservation times and the real closing times. */
export function withCurrentJsHours(book: HoursBook): HoursBook {
  if (book.week.js.length !== OLD_JS_WEEK.length || book.week.js.some((d, i) => !sameDay(d, OLD_JS_WEEK[i]))) return book;
  return { ...book, week: { ...book.week, js: hoursSeed.week.js } };
}
