import "dotenv/config";
import { Pool } from "@neondatabase/serverless";

const host = "https://ws-api.toasttab.com";
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const known = await pool.query("SELECT order_guid FROM media_toast_event_notices");
await pool.end();
const seen = new Set(known.rows.map((row) => row.order_guid));

const login = await fetch(`${host}/authentication/v1/authentication/login`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    clientId: process.env.TOAST_CLIENT_ID,
    clientSecret: process.env.TOAST_CLIENT_SECRET,
    userAccessType: "TOAST_MACHINE_CLIENT",
  }),
});
if (!login.ok) throw new Error(`Toast auth failed (${login.status})`);
const token = (await login.json()).token.accessToken;
const restaurants = await fetch(`${host}/partners/v1/restaurants`, {
  headers: { Authorization: `Bearer ${token}` },
}).then((r) => r.json());
const winery = (Array.isArray(restaurants) ? restaurants : []).find((r) => /Nashoba Valley Winery/i.test(r.restaurantName || r.name || ""));
if (!winery?.restaurantGuid) throw new Error("Winery restaurant not found");
const headers = {
  Authorization: `Bearer ${token}`,
  "Toast-Restaurant-External-ID": winery.restaurantGuid,
};

const bostonDate = (iso) => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
};

const missing = [];
const start = new Date("2026-01-01T00:00:00.000Z");
const end = new Date("2027-06-01T00:00:00.000Z");
for (let cursor = new Date(start); cursor < end; cursor.setUTCMonth(cursor.getUTCMonth() + 1)) {
  const from = cursor.toISOString().replace(/\.\d{3}Z$/, ".000Z");
  const next = new Date(cursor);
  next.setUTCMonth(next.getUTCMonth() + 1);
  const to = (next < end ? next : end).toISOString().replace(/\.\d{3}Z$/, ".000Z");
  for (let page = 1; page <= 50; page++) {
    const url = `${host}/orders/v2/ordersBulk?startDate=${encodeURIComponent(from)}&endDate=${encodeURIComponent(to)}&page=${page}&pageSize=100`;
    const batch = await fetch(url, { headers }).then(async (r) => {
      if (!r.ok) throw new Error(`ordersBulk ${r.status} ${from}`);
      return r.json();
    });
    const orders = Array.isArray(batch) ? batch : [];
    for (const order of orders) {
      if (!order?.guid || order.voided || order.deleted) continue;
      if (!/invoice|catering/i.test(order.source || "")) continue;
      if (seen.has(order.guid)) continue;
      const when = order.promisedDate || order.openedDate;
      missing.push({
        guid: order.guid,
        date: when ? bostonDate(when) : "",
        source: order.source,
        closed: !!order.closedDate,
        displayNumber: order.displayNumber,
      });
    }
    if (orders.length < 100) break;
  }
}

const today = bostonDate(new Date().toISOString());
console.log(JSON.stringify({
  today,
  known: seen.size,
  missing: missing.length,
  missingPast: missing.filter((row) => row.date && row.date < today),
  missingTodayOrFuture: missing.filter((row) => !row.date || row.date >= today),
}, null, 2));
