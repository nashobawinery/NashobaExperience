import "dotenv/config";
import { Pool } from "@neondatabase/serverless";

const host = "https://ws-api.toasttab.com";
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const notices = await pool.query(
  "SELECT order_guid, event_date, seeded, notified_at FROM media_toast_event_notices WHERE notified_at IS NOT NULL ORDER BY notified_at, event_date",
);
await pool.end();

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
const restaurantGuid = winery?.restaurantGuid;
if (!restaurantGuid) throw new Error("Winery restaurant not found");

const headers = {
  Authorization: `Bearer ${token}`,
  "Toast-Restaurant-External-ID": restaurantGuid,
};

const [employees, tables, centers] = await Promise.all([
  fetch(`${host}/labor/v1/employees`, { headers }).then((r) => r.json()).catch(() => []),
  fetch(`${host}/config/v2/tables`, { headers }).then((r) => r.json()).catch(() => []),
  fetch(`${host}/config/v2/revenueCenters`, { headers }).then((r) => r.json()).catch(() => []),
]);
const emp = Object.fromEntries((employees || []).map((row) => [row.guid, [row.chosenName || row.firstName, row.lastName].filter(Boolean).join(" ")]));
const table = Object.fromEntries((tables || []).map((row) => [row.guid, row.name]));
const center = Object.fromEntries((centers || []).map((row) => [row.guid, row.name]));

const guestOf = (order) => (order.checks || []).map((c) => c.customer).find((c) => c && (c.firstName || c.lastName || c.email || c.phone)) || order.customer || {};
const itemsOf = (order) => (order.checks || []).flatMap((c) => (c.selections || []).filter((s) => !s.voided).map((s) => `${s.quantity || 1} x ${s.displayName || "Item"}`));

const rows = [];
for (const notice of notices.rows) {
  const order = await fetch(`${host}/orders/v2/orders/${notice.order_guid}`, { headers }).then(async (r) => {
    if (!r.ok) throw new Error(`order ${notice.order_guid} ${r.status}`);
    return r.json();
  });
  const guest = guestOf(order);
  const paid = (order.checks || []).reduce((sum, c) => sum + Number(c.totalAmount || 0), 0);
  rows.push({
    eventDate: notice.event_date,
    notifiedAt: notice.notified_at,
    guid: notice.order_guid,
    displayNumber: order.displayNumber,
    source: order.source,
    voided: !!order.voided,
    deleted: !!order.deleted,
    approval: order.approvalStatus,
    promised: order.promisedDate,
    created: order.createdDate,
    closed: order.closedDate,
    guests: order.numberOfGuests,
    table: table[order.table?.guid] || "",
    revenue: center[order.revenueCenter?.guid] || "",
    server: emp[order.server?.guid] || "",
    guest: [guest.firstName, guest.lastName].filter(Boolean).join(" "),
    email: guest.email || "",
    phone: guest.phone || "",
    paidTotal: paid,
    checks: (order.checks || []).map((c) => ({
      number: c.displayNumber,
      tab: c.tabName || "",
      status: c.paymentStatus,
      total: c.totalAmount,
    })),
    items: itemsOf(order).slice(0, 8),
  });
}
console.log(JSON.stringify({ count: rows.length, rows }, null, 2));
