import { and, eq, gte, lte, ne } from "drizzle-orm";
import { db } from "./db";
import { resyLocations, resyPrivateEvents } from "@shared/schema";
import type { PrivateHold } from "@shared/hours";
import { getOrdersBulk, getRestaurants, toastApiRequest } from "./reactivation/toast-api";
import { notifyNewToastEvents, type ToastNoticeMaps } from "./website-event-notice";

const LOOKBACK_MONTHS = 12;
const FULL_MS = 6 * 60 * 60_000;
const RECENT_MS = 10 * 60_000;
const RECENT_DAYS = 3;

type ToastEvent = { guid: string; date: string; hold: PrivateHold | null; order: any };

let wineryGuid = "";
let maps: ToastNoticeMaps = { centers: {}, tables: {}, dining: {}, areas: {}, servers: {} };
let events = new Map<string, ToastEvent>();
let holds: Record<string, PrivateHold[]> = {};
let ready = false;
let fullAt = 0;
let recentAt = 0;
let running: Promise<void> | null = null;

const boston = (iso: string) => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, start: `${parts.hour}:${parts.minute}` };
};

const addMonths = (iso: string, n: number) => {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1 + n, day)).toISOString().slice(0, 10);
};

const stamp = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, ".000Z");

function itemsOf(order: any) {
  return (order.checks || []).flatMap((c: any) => (c.selections || []).filter((s: any) => !s.voided).map((s: any) => String(s.displayName || "")));
}

function placeOf(order: any, items: string[], revenue: string): PrivateHold | null {
  const text = items.join(" | ");
  const pavilion = /pavilion rental|pav rental|pavilion casual|pavilion formal|pavilion weekday|pavilion september/i.test(text) || revenue === "Pavilion Beverages";
  const patio = /rental \$450/i.test(text);
  const restaurant = /rental restaurant|private dining|restaurant hourly|restaurant wedding|restaurant jup/i.test(text)
    || (/function deposit|food minimum|j'?s /i.test(text) && revenue === "Restaurant")
    || (revenue === "Restaurant" && /invoice|catering/i.test(order.source || ""));
  if (patio && !pavilion && !restaurant) return null;
  if (!pavilion && !restaurant) return null;
  const when = order.promisedDate || order.openedDate;
  if (!when) return null;
  const at = boston(when);
  return { location: pavilion && !restaurant ? "The Pavilion" : at.start >= "16:00" ? "Restaurant Evening" : "Restaurant Lunch", start: at.start };
}

function readEvent(order: any): ToastEvent | null {
  if (!order?.guid || order.voided || order.deleted) return null;
  if (!/invoice|catering/i.test(order.source || "")) return null;
  const items = itemsOf(order);
  const revenue = maps.centers[order.revenueCenter?.guid] || "";
  const hold = placeOf(order, items, revenue);
  const when = order.promisedDate || order.openedDate;
  if (!when) return null;
  return { guid: order.guid, date: boston(when).date, hold, order };
}

function rebuild() {
  const next: Record<string, PrivateHold[]> = {};
  for (const event of Array.from(events.values())) if (event.hold) (next[event.date] ||= []).push(event.hold);
  holds = next;
}

const named = (rows: any[], label: (row: any) => string) => Object.fromEntries((rows || []).map((row: any) => [row.guid, label(row)]).filter(([, name]) => name));

async function loadMaps(guid: string) {
  const [centers, tables, dining, areas, servers] = await Promise.all([
    toastApiRequest("/config/v2/revenueCenters", guid).catch(() => []),
    toastApiRequest("/config/v2/tables", guid).catch(() => []),
    toastApiRequest("/config/v2/diningOptions", guid).catch(() => []),
    toastApiRequest("/config/v2/serviceAreas", guid).catch(() => []),
    toastApiRequest("/labor/v1/employees", guid).catch(() => []),
  ]);
  maps = {
    centers: named(centers, (row) => row.name),
    tables: named(tables, (row) => row.name),
    dining: named(dining, (row) => row.name),
    areas: named(areas, (row) => row.name),
    servers: named(servers, (row) => [row.chosenName || row.firstName, row.lastName].filter(Boolean).join(" ")),
  };
}

async function winery() {
  if (wineryGuid) return wineryGuid;
  const restaurants = await getRestaurants();
  wineryGuid = restaurants.find((r: any) => /Nashoba Valley Winery/i.test(r.restaurantName || r.name || ""))?.restaurantGuid || "";
  if (wineryGuid) await loadMaps(wineryGuid);
  return wineryGuid;
}

async function scan(from: Date, to: Date, replace: boolean) {
  const guid = await winery();
  if (!guid) return;
  const next = replace ? new Map<string, ToastEvent>() : events;
  let cursor = from.toISOString().slice(0, 10);
  const last = to.toISOString().slice(0, 10);
  while (cursor <= last) {
    const monthEnd = addMonths(cursor, 1);
    const startDate = `${cursor}T00:00:00.000Z`;
    const endDate = monthEnd < last ? `${monthEnd}T00:00:00.000Z` : stamp(to);
    for (let page = 1; page <= 50; page++) {
      const batch = await getOrdersBulk(guid, startDate, endDate, page, 100);
      const orders = Array.isArray(batch) ? batch : [];
      for (const order of orders) {
        if (!order?.guid) continue;
        if (order.voided || order.deleted || !/invoice|catering/i.test(order.source || "")) {
          next.delete(order.guid);
          continue;
        }
        const event = readEvent(order);
        if (event) next.set(order.guid, { ...event, order });
        else next.delete(order.guid);
      }
      if (orders.length < 100) break;
    }
    cursor = monthEnd;
  }
  events = next;
  rebuild();
  await notifyNewToastEvents(Array.from(events.values()).map((event) => event.order), maps).catch((error) => {
    console.error("[Website] Toast private function notices failed:", error);
  });
}

async function refreshToastHolds() {
  if (running) return running;
  running = (async () => {
    const now = new Date();
    if (!ready || Date.now() - fullAt > FULL_MS) {
      const from = new Date(now);
      from.setUTCMonth(from.getUTCMonth() - LOOKBACK_MONTHS);
      await scan(from, now, true);
      fullAt = Date.now();
      recentAt = fullAt;
      ready = true;
      console.log(`[Website] Toast event holds ready: ${events.size} bookings`);
    } else if (Date.now() - recentAt > RECENT_MS) {
      const from = new Date(now.getTime() - RECENT_DAYS * 86400_000);
      await scan(from, now, false);
      recentAt = Date.now();
    }
  })().catch((error) => {
    console.error("[Website] Toast event holds failed:", error);
  }).finally(() => { running = null; });
  return running;
}

async function loadResyHolds(from: string, to: string): Promise<Record<string, PrivateHold[]>> {
  const rows = await db
    .select({ date: resyPrivateEvents.eventDate, start: resyPrivateEvents.startTime, location: resyLocations.name })
    .from(resyPrivateEvents)
    .leftJoin(resyLocations, eq(resyPrivateEvents.locationId, resyLocations.id))
    .where(and(ne(resyPrivateEvents.status, "cancelled"), gte(resyPrivateEvents.eventDate, from), lte(resyPrivateEvents.eventDate, to)));
  const out: Record<string, PrivateHold[]> = {};
  for (const row of rows) {
    if (!row.location || !row.date) continue;
    (out[row.date] ||= []).push({ location: row.location, start: row.start || "" });
  }
  return out;
}

void refreshToastHolds();

/** Private events from Toast invoices and the internal booking book, without guest names. */
export async function loadPrivateHolds(from: string, to = from): Promise<Record<string, PrivateHold[]>> {
  const resy = await loadResyHolds(from, to).catch((error) => { console.error("[Website] Booking holds failed:", error); return {}; });
  if (!ready) await Promise.race([refreshToastHolds(), new Promise((resolve) => setTimeout(resolve, 1500))]);
  else void refreshToastHolds();
  const out: Record<string, PrivateHold[]> = { ...resy };
  for (const [date, list] of Object.entries(holds)) {
    if (date < from || date > to) continue;
    out[date] = [...(out[date] || []), ...list];
  }
  return out;
}
