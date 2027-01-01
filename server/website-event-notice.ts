import { pool } from "./db";
import { generateBrandedEmailFooter, generateBrandedEmailHeader, sendEmail } from "./email";
import { escapeHtml } from "./support-intake";

export const EVENT_NOTICE_RECIPIENTS = [
  { name: "Anne Parrow", email: "aparrow@nashobawinery.com" },
  { name: "Justin Pelletier", email: "jp@nashobawinery.com" },
  { name: "Chef Matt Sciabarrasi", email: "chefmatt@nashobawinery.com" },
  { name: "Cindy Pelletier", email: "crp@nashobawinery.com" },
] as const;

export type ToastNoticeMaps = {
  centers: Record<string, string>;
  tables: Record<string, string>;
  dining: Record<string, string>;
  areas: Record<string, string>;
  servers: Record<string, string>;
};

export type ToastEventNotice = {
  guid: string;
  date: string;
  start: string;
  place: string;
  order: any;
  maps: ToastNoticeMaps;
};

type Mailer = (to: string, subject: string, html: string, text: string) => Promise<void>;

const SUPPORT_FROM = "support@nashobawinery.com";

export function isToastPrivateFunction(order: any): boolean {
  if (!order?.guid || order.voided || order.deleted) return false;
  return /invoice|catering/i.test(order.source || "");
}

const boston = (iso: string) => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, start: `${parts.hour}:${parts.minute}` };
};

export function bostonToday(now = new Date()): string {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now).map((x) => [x.type, x.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/** Event dates before today in Boston are past and must not be emailed as new. */
export function isPastToastEventDate(eventDate: string, today = bostonToday()): boolean {
  return !!eventDate && eventDate < today;
}

const money = (value: unknown) => {
  const n = Number(value);
  return Number.isFinite(n) ? n.toLocaleString("en-US", { style: "currency", currency: "USD" }) : "";
};

const whenText = (iso: string | null | undefined) => {
  if (!iso) return "";
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return String(iso);
  return at.toLocaleString("en-US", { timeZone: "America/New_York", weekday: "long", month: "long", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
};

const durationText = (value: unknown) => {
  const raw = String(value || "");
  const match = raw.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i);
  if (!match) return raw;
  const hours = Number(match[1] || 0), minutes = Number(match[2] || 0);
  return [hours ? `${hours} hour${hours === 1 ? "" : "s"}` : "", minutes ? `${minutes} minute${minutes === 1 ? "" : "s"}` : ""].filter(Boolean).join(" ") || raw;
};

const nameOf = (maps: Record<string, string>, guid: string | undefined, fallback = "") => (guid && maps[guid]) || fallback;

function itemsOf(order: any) {
  return (order.checks || []).flatMap((c: any) => (c.selections || []).filter((s: any) => !s.voided).map((s: any) => String(s.displayName || "")));
}

export function placeOfNotice(order: any, maps: ToastNoticeMaps): string {
  const items = itemsOf(order).join(" | ");
  const revenue = nameOf(maps.centers, order.revenueCenter?.guid);
  const table = nameOf(maps.tables, order.table?.guid);
  if (/pavilion rental|pav rental|pavilion casual|pavilion formal|pavilion weekday|pavilion september/i.test(items) || revenue === "Pavilion Beverages" || /^PAV/i.test(table)) return "The Pavilion";
  if (/rental restaurant|private dining|restaurant hourly|restaurant wedding|restaurant jup/i.test(items) || revenue === "Restaurant" || /^PD/i.test(table)) return "J’s Restaurant";
  if (/rental \$450/i.test(items)) return "The winery patio";
  if (/distillery/i.test(items) || /^DSP/i.test(table) || revenue === "Distillery") return "The Distillery";
  if (/terrace/i.test(items) || /rental \$100/i.test(items) || /^TB/i.test(table)) return "The Terrace Bar";
  return table || revenue || "Private function";
}

export function readToastEventNotice(order: any, maps: ToastNoticeMaps): ToastEventNotice | null {
  if (!isToastPrivateFunction(order)) return null;
  const when = order.promisedDate || order.openedDate;
  if (!when) return null;
  const at = boston(when);
  return { guid: order.guid, date: at.date, start: at.start, place: placeOfNotice(order, maps), order, maps };
}

function customerOf(order: any) {
  return (order.checks || []).map((c: any) => c.customer).find((c: any) => c && (c.firstName || c.lastName || c.email || c.phone)) || order.customer || null;
}

function guestName(customer: any) {
  return [customer?.firstName, customer?.lastName].filter(Boolean).join(" ");
}

function rows(pairs: Array<[string, unknown]>): Array<[string, string]> {
  return pairs.map(([label, value]) => [label, String(value ?? "").trim()] as [string, string]).filter(([, value]) => value);
}

function itemLines(order: any): string[] {
  const lines: string[] = [];
  for (const check of order.checks || []) {
    for (const selection of check.selections || []) {
      if (selection.voided) continue;
      const qty = selection.quantity != null ? `${selection.quantity} × ` : "";
      const mods = (selection.modifiers || []).map((m: any) => m.displayName).filter(Boolean);
      const extra = [mods.length ? mods.join(", ") : "", selection.specialRequest || "", money(selection.price)].filter(Boolean).join(" · ");
      lines.push(`${qty}${selection.displayName || "Item"}${extra ? ` (${extra})` : ""}`);
    }
  }
  return lines;
}

function checkBlocks(order: any): string[] {
  return (order.checks || []).map((check: any, index: number) => {
    const customer = check.customer || {};
    const payments = (check.payments || []).map((p: any) => `${p.type || "Payment"} ${money(p.amount)}${p.tipAmount ? ` + tip ${money(p.tipAmount)}` : ""}`);
    const discounts = (check.appliedDiscounts || []).map((d: any) => `${d.name || "Discount"} ${money(d.discountAmount ?? d.amount)}`);
    const charges = (check.appliedServiceCharges || []).map((c: any) => `${c.name || "Service charge"} ${money(c.chargeAmount ?? c.amount)}`);
    return [
      `Check ${check.displayNumber || index + 1}${check.tabName ? ` · ${check.tabName}` : ""}`,
      guestName(customer) ? `Guest: ${guestName(customer)}` : "",
      customer.email ? `Email: ${customer.email}` : "",
      customer.phone ? `Phone: ${customer.phone}` : "",
      check.paymentStatus ? `Payment status: ${check.paymentStatus}` : "",
      money(check.amount) ? `Amount: ${money(check.amount)}` : "",
      money(check.taxAmount) ? `Tax: ${money(check.taxAmount)}` : "",
      money(check.totalAmount) ? `Total: ${money(check.totalAmount)}` : "",
      discounts.length ? `Discounts: ${discounts.join("; ")}` : "",
      charges.length ? `Service charges: ${charges.join("; ")}` : "",
      payments.length ? `Payments: ${payments.join("; ")}` : "",
    ].filter(Boolean).join("\n");
  });
}

export const OPENTABLE_SIGN_IN = "https://guestcenter.opentable.com/login";

export function openTableWarning(notice: ToastEventNotice): string {
  if (notice.place !== "J’s Restaurant") return "";
  const dateLabel = new Date(`${notice.date}T12:00:00`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" });
  const when = notice.start >= "16:00" ? "this evening" : "lunch";
  return `Warning: OpenTable reservations are still open for ${dateLabel} at ${when}. Please close OpenTable for this date so no reservations are booked.`;
}

export function formatToastEventNotice(notice: ToastEventNotice): { subject: string; html: string; text: string } {
  const { order, maps } = notice;
  const customer = customerOf(order);
  const guest = guestName(customer) || "Guest not named";
  const dateLabel = new Date(`${notice.date}T12:00:00`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" });
  const warning = openTableWarning(notice);
  const subject = `${warning ? "Close OpenTable: " : ""}New private function: ${notice.place} on ${dateLabel}${guest !== "Guest not named" ? ` for ${guest}` : ""}`;
  const facts = rows([
    ["Place", notice.place],
    ["Event date", dateLabel],
    ["Start", notice.start],
    ["Promised", whenText(order.promisedDate)],
    ["Opened", whenText(order.openedDate)],
    ["Estimated fulfillment", whenText(order.estimatedFulfillmentDate)],
    ["Created", whenText(order.createdDate)],
    ["Last modified", whenText(order.modifiedDate)],
    ["Closed", whenText(order.closedDate)],
    ["Paid", whenText(order.paidDate)],
    ["Duration", durationText(order.duration)],
    ["Guests", order.numberOfGuests ?? order.calculatedGuestCount],
    ["Toast order", order.displayNumber],
    ["Source", order.source],
    ["Approval", order.approvalStatus],
    ["Revenue center", nameOf(maps.centers, order.revenueCenter?.guid, order.revenueCenter?.guid)],
    ["Dining option", nameOf(maps.dining, order.diningOption?.guid, order.diningOption?.guid)],
    ["Table", nameOf(maps.tables, order.table?.guid, order.table?.guid)],
    ["Service area", nameOf(maps.areas, order.serviceArea?.guid, order.serviceArea?.guid)],
    ["Server", nameOf(maps.servers, order.server?.guid, order.server?.guid)],
    ["Guest", guestName(customer)],
    ["Guest email", customer?.email],
    ["Guest phone", customer?.phone],
    ["Toast GUID", order.guid],
  ]);
  const items = itemLines(order);
  const checks = checkBlocks(order);
  const text = [
    "A new private function was booked in Toast and synced to the website calendar.",
    ...(warning ? ["", warning, `Sign in to OpenTable: ${OPENTABLE_SIGN_IN}`] : []),
    "",
    ...facts.map(([label, value]) => `${label}: ${value}`),
    "",
    "Items",
    ...(items.length ? items : ["No items were on the Toast order."]),
    "",
    "Checks",
    ...(checks.length ? checks : ["No checks were on the Toast order."]),
  ].join("\n");
  const htmlFacts = facts.map(([label, value]) => `<tr><td style="padding:6px 12px 6px 0;color:#5C2535;font-weight:bold;vertical-align:top;white-space:nowrap;">${escapeHtml(label)}</td><td style="padding:6px 0;">${escapeHtml(value)}</td></tr>`).join("");
  const htmlItems = (items.length ? items : ["No items were on the Toast order."]).map((line) => `<li>${escapeHtml(line)}</li>`).join("");
  const htmlChecks = (checks.length ? checks : ["No checks were on the Toast order."]).map((block) => `<pre style="white-space:pre-wrap;font-family:Arial,sans-serif;background:#F5F5F0;padding:12px;border-radius:8px;">${escapeHtml(block)}</pre>`).join("");
  const html = `<!DOCTYPE html><html><body style="margin:0;background:#F5F5F0;">
    ${generateBrandedEmailHeader("New private function", `${notice.place} · ${dateLabel}`)}
    <div style="padding:24px 20px;font-family:Arial,sans-serif;color:#333;max-width:720px;margin:0 auto;background:#fff;">
      <p>A new private function was booked in Toast and synced to the website calendar. Every detail Toast has for this booking is below.</p>
      ${warning ? `<p style="margin:0 0 18px;padding:14px 16px;background:#6b1f33;color:#fff;font-weight:700;border-radius:6px;">${escapeHtml(warning)}<br><a href="${OPENTABLE_SIGN_IN}" style="color:#fff;text-decoration:underline;">Sign in to OpenTable</a></p>` : ""}
      <table style="border-collapse:collapse;width:100%;">${htmlFacts}</table>
      <h3 style="color:#5C2535;">Items</h3>
      <ul>${htmlItems}</ul>
      <h3 style="color:#5C2535;">Checks</h3>
      ${htmlChecks}
    </div>
    ${generateBrandedEmailFooter(true)}
  </body></html>`;
  return { subject, html, text };
}

export async function ensureToastEventNotices(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS media_toast_event_notices (
      order_guid VARCHAR(80) PRIMARY KEY,
      event_date VARCHAR(10),
      seeded BOOLEAN NOT NULL DEFAULT FALSE,
      notified_at TIMESTAMP,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS media_toast_event_notice_meta (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      seeded_at TIMESTAMP NOT NULL DEFAULT NOW()
    );`);
}

async function sendNotice(notice: ToastEventNotice, mailer: Mailer) {
  const mail = formatToastEventNotice(notice);
  const failed: string[] = [];
  for (const person of EVENT_NOTICE_RECIPIENTS) {
    try {
      await mailer(person.email, mail.subject, mail.html, mail.text);
    } catch (error) {
      failed.push(person.email);
      console.error(`[Website] Private function notice failed for ${person.email}:`, error);
    }
  }
  if (failed.length) throw new Error(`Notice did not send to ${failed.join(", ")}`);
}

const defaultMailer: Mailer = (to, subject, html, text) => sendEmail(to, subject, html, text, {
  from: SUPPORT_FROM,
  fromName: "Nashoba Valley Winery",
  replyTo: SUPPORT_FROM,
});

async function recordPastNotice(notice: ToastEventNotice) {
  await pool.query(
    `INSERT INTO media_toast_event_notices (order_guid, event_date, seeded) VALUES ($1, $2, TRUE)
     ON CONFLICT (order_guid) DO UPDATE SET seeded = TRUE, event_date = EXCLUDED.event_date
     WHERE media_toast_event_notices.notified_at IS NULL`,
    [notice.guid, notice.date],
  );
}

/** Email staff the first time a Toast private function is seen. Existing and past bookings are recorded once and not emailed. */
export async function notifyNewToastEvents(orders: any[], maps: ToastNoticeMaps, mailer: Mailer = defaultMailer, today = bostonToday()): Promise<{ seeded: number; sent: number }> {
  await ensureToastEventNotices();
  const notices = orders.map((order) => readToastEventNotice(order, maps)).filter((notice): notice is ToastEventNotice => !!notice);
  const { rows: meta } = await pool.query(`SELECT id FROM media_toast_event_notice_meta WHERE id = 1`);
  if (!meta.length) {
    for (const notice of notices) {
      await pool.query(
        `INSERT INTO media_toast_event_notices (order_guid, event_date, seeded) VALUES ($1, $2, TRUE) ON CONFLICT (order_guid) DO NOTHING`,
        [notice.guid, notice.date],
      );
    }
    await pool.query(`INSERT INTO media_toast_event_notice_meta (id) VALUES (1) ON CONFLICT (id) DO NOTHING`);
    console.log(`[Website] Toast private function notices ready: ${notices.length} existing bookings recorded`);
    return { seeded: notices.length, sent: 0 };
  }

  const { rows: known } = await pool.query(`SELECT order_guid, notified_at, seeded FROM media_toast_event_notices`);
  const seen = new Map(known.map((row: any) => [row.order_guid, row]));
  let seeded = 0;
  let sent = 0;
  for (const notice of notices) {
    const row = seen.get(notice.guid);
    if (row?.seeded || row?.notified_at) continue;
    if (isPastToastEventDate(notice.date, today)) {
      await recordPastNotice(notice);
      seeded++;
      continue;
    }
    await pool.query(
      `INSERT INTO media_toast_event_notices (order_guid, event_date, seeded) VALUES ($1, $2, FALSE) ON CONFLICT (order_guid) DO NOTHING`,
      [notice.guid, notice.date],
    );
    try {
      await sendNotice(notice, mailer);
      await pool.query(`UPDATE media_toast_event_notices SET notified_at = NOW(), event_date = $2 WHERE order_guid = $1`, [notice.guid, notice.date]);
      sent++;
      console.log(`[Website] Private function notice sent for ${notice.place} on ${notice.date}`);
    } catch (error) {
      console.error(`[Website] Private function notice not sent for ${notice.guid}:`, error);
    }
  }
  if (seeded) console.log(`[Website] ${seeded} past private functions recorded without notice`);
  return { seeded, sent };
}
