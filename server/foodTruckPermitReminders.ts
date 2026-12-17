import { db } from "./db";
import { sql } from "drizzle-orm";
import sgMail from "@sendgrid/mail";
import { sendEmail, generateBrandedEmailFooter } from "./email";
import {
  calendarYmdEastern,
  isFoodTruckEventPastScheduleWindow,
  shiftCalendarYmd,
} from "./special-calendar";
import { sendTomorrowFoodTruckReminders } from "./food-truck-booking";

if (process.env.SENDGRID_API_KEY) {
  sgMail.setApiKey(process.env.SENDGRID_API_KEY);
}

const SUPPORT_REPLY = {
  from: "support@nashobawinery.com",
  fromName: "Nashoba Valley Winery Support",
  replyTo: "support@nashobawinery.com",
};

/** Whole calendar days from today (Eastern) until eventDate (YYYY-MM-DD). */
function daysUntil(dateStr: string, now = new Date()): number {
  const today = calendarYmdEastern(now);
  const t1 = Date.parse(`${dateStr}T12:00:00Z`);
  const t2 = Date.parse(`${today}T12:00:00Z`);
  if (Number.isNaN(t1) || Number.isNaN(t2)) return Number.POSITIVE_INFINITY;
  return Math.round((t1 - t2) / (1000 * 60 * 60 * 24));
}

function generateVendorReminderEmail(
  truckName: string,
  eventDate: string,
  eventTitle: string,
  daysOut: number,
  isRemoval: boolean,
  annual: boolean
): string {
  const formattedDate = new Date(eventDate + "T00:00:00").toLocaleDateString("en-US", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  });

  if (isRemoval) {
    return `
<!DOCTYPE html>
<html>
<head><style>
  body { font-family: Arial, sans-serif; line-height: 1.6; color: #333; }
  .header { background-color: #dc2626; color: white; padding: 20px; text-align: center; }
  .content { padding: 30px; max-width: 600px; margin: 0 auto; }
  .alert { background-color: #fef2f2; border: 1px solid #fecaca; border-radius: 6px; padding: 16px; margin: 20px 0; }
</style></head>
<body>
<div class="header"><h2>Nashoba Valley Winery — Food Truck Scheduling Notice</h2></div>
<div class="content">
  <p>Dear ${truckName},</p>
  <p>We regret to inform you that your scheduled appearance at Nashoba Valley Winery on <strong>${formattedDate}</strong> has been <strong>removed from our calendar</strong>.</p>
  <div class="alert">
    <strong>Reason:</strong> ${annual
      ? "Your annual Nashoba Board of Health permit, which runs through October 31, was not on file before this date."
      : "A valid Nashoba Board of Health food vendor permit was not on file 30 days before this date."}
  </div>
  <p>Per our vendor policy, all food trucks must hold a valid permit from the <strong>Nashoba Board of Health (Ayer, MA)</strong> to appear at our venue. Without an active permit on file, we are unable to host your truck.</p>
  <p>We would love to have you back in the future. Once you have obtained your permit, please resubmit your application through our website and we will be happy to reschedule you.</p>
  <p>Thank you for your understanding.</p>
  <p>Warm regards,<br><strong>Nashoba Valley Winery Events Team</strong></p>
  ${generateBrandedEmailFooter(true)}
</div>
</body></html>`;
  }

  const urgencyColor = daysOut <= 7 ? "#dc2626" : daysOut <= 14 ? "#f59e0b" : "#2563eb";
  const urgencyLabel = daysOut <= 7 ? "URGENT" : daysOut <= 14 ? "ACTION REQUIRED" : "REMINDER";

  return `
<!DOCTYPE html>
<html>
<head><style>
  body { font-family: Arial, sans-serif; line-height: 1.6; color: #333; }
  .header { background-color: #4f46e5; color: white; padding: 20px; text-align: center; }
  .content { padding: 30px; max-width: 600px; margin: 0 auto; }
  .alert { background-color: #eff6ff; border: 1px solid #bfdbfe; border-radius: 6px; padding: 16px; margin: 20px 0; }
  .urgent { color: ${urgencyColor}; font-weight: bold; }
  .steps { background-color: #f9fafb; border-radius: 6px; padding: 16px; margin: 20px 0; }
  .steps ol { margin: 8px 0; padding-left: 20px; }
</style></head>
<body>
<div class="header"><h2>Food Permit Required — ${urgencyLabel}</h2></div>
<div class="content">
  <p>Dear ${truckName},</p>
  <p>You have an upcoming scheduled appearance at <strong>Nashoba Valley Winery</strong>:</p>
  <div class="alert">
    <strong>Event:</strong> ${eventTitle}<br>
    <strong>Date:</strong> ${formattedDate}<br>
    <span class="urgent">Days Remaining: ${daysOut}</span>
  </div>
  <p>Our records show that we have <strong>not yet received a copy of your valid Nashoba Board of Health food vendor permit</strong>. This permit is required for all food truck vendors appearing at our venue.</p>
  <p><strong>Please submit your permit as soon as possible.</strong> ${annual
    ? "Because you hold an annual permit through October 31, you may send it any time before this date. If it is still missing after the event, the date will be removed."
    : "If a valid permit is not on file <strong>30 days before this date</strong>, the date will be removed. There are no exceptions."}</p>
  <div class="steps">
    <strong>How to obtain your permit (if you haven't already):</strong>
    <ol>
      <li>Contact the <strong>Nashoba Board of Health</strong>, Town of Ayer, MA at (978) 772-8220</li>
      <li>Complete the Mobile Food Vendor permit application</li>
      <li>Ensure your ServSafe or equivalent food safety certification is current</li>
      <li>Once approved, email a copy of your permit to <a href="mailto:events@nashobawinery.com">events@nashobawinery.com</a></li>
    </ol>
  </div>
  <p>If you have already submitted your permit and believe this message was sent in error, please contact us at <a href="mailto:events@nashobawinery.com">events@nashobawinery.com</a>.</p>
  <p>Thank you for your cooperation.</p>
  <p>Warm regards,<br><strong>Nashoba Valley Winery Events Team</strong></p>
  ${generateBrandedEmailFooter(true)}
</div>
</body></html>`;
}

function generateAdminAlertEmail(
  truckName: string,
  eventDate: string,
  eventTitle: string,
  eventId: number,
  daysOut: number,
  isRemoval: boolean,
  truckEmail: string | null,
  annual: boolean
): string {
  const formattedDate = new Date(eventDate + "T00:00:00").toLocaleDateString("en-US", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  });

  const manageUrl = `${process.env.APP_URL || "https://nashobawinery.org"}/media-center`;

  if (isRemoval) {
    return `
<!DOCTYPE html>
<html>
<head><style>
  body { font-family: Arial, sans-serif; line-height: 1.6; color: #333; }
  .header { background-color: #dc2626; color: white; padding: 20px; text-align: center; }
  .content { padding: 30px; max-width: 600px; margin: 0 auto; }
  .info { background-color: #fef2f2; border: 1px solid #fecaca; border-radius: 6px; padding: 16px; margin: 20px 0; }
</style></head>
<body>
<div class="header"><h2>Food Truck Auto-Removed — Permit Not Submitted</h2></div>
<div class="content">
  <p>This is an automated notification from Nashoba Valley Winery's Food Truck system.</p>
  <div class="info">
    <strong>Truck:</strong> ${truckName}<br>
    <strong>Event:</strong> ${eventTitle}<br>
    <strong>Scheduled Date:</strong> ${formattedDate}<br>
    <strong>Vendor Email:</strong> ${truckEmail || "Not on file"}
  </div>
  <p>This food truck event has been <strong>automatically removed from the public calendar</strong> because ${annual
    ? "an annual Board of Health permit was not on file before the event."
    : "no valid Board of Health permit was on file 30 days before the date."}</p>
  <p>A removal notice has been sent to the vendor${truckEmail ? ` at ${truckEmail}` : ""}.</p>
  <p><a href="${manageUrl}">Manage Food Trucks →</a></p>
  ${generateBrandedEmailFooter(false)}
</div>
</body></html>`;
  }

  return `
<!DOCTYPE html>
<html>
<head><style>
  body { font-family: Arial, sans-serif; line-height: 1.6; color: #333; }
  .header { background-color: #f59e0b; color: white; padding: 20px; text-align: center; }
  .content { padding: 30px; max-width: 600px; margin: 0 auto; }
  .info { background-color: #fffbeb; border: 1px solid #fde68a; border-radius: 6px; padding: 16px; margin: 20px 0; }
  .urgent { color: #dc2626; font-weight: bold; }
</style></head>
<body>
<div class="header"><h2>Food Truck Permit Missing — Admin Alert</h2></div>
<div class="content">
  <p>This is an automated notification from Nashoba Valley Winery's Food Truck scheduling system.</p>
  <div class="info">
    <strong>Truck:</strong> ${truckName}<br>
    <strong>Event:</strong> ${eventTitle}<br>
    <strong>Scheduled Date:</strong> ${formattedDate}<br>
    <strong>Vendor Email:</strong> ${truckEmail || "Not on file"}<br>
    <span class="urgent">Days Until Event: ${daysOut}</span>
  </div>
  <p>A weekly permit reminder has been sent to this vendor. ${annual
    ? "Annual permits, which run through October 31, may be filed any time before the event. The date is removed only if the permit is still missing after that day."
    : "If no permit is on file 30 days before the event, the date will be removed with no exceptions."}</p>
  <p>You may manually update the permit status or remove the event via the admin panel:</p>
  <p><a href="${manageUrl}">Manage Food Trucks →</a></p>
  ${generateBrandedEmailFooter(false)}
</div>
</body></html>`;
}

async function getAdminEmails(): Promise<{ email: string; firstName: string }[]> {
  try {
    const result = await db.execute(sql`
      SELECT email, first_name
      FROM platform_users
      WHERE global_role = 'admin'
        AND email IS NOT NULL
        AND active = true
    `);
    return (result.rows as any[]).map((r) => ({
      email: r.email as string,
      firstName: (r.first_name as string) || "Admin",
    }));
  } catch {
    return [];
  }
}

export function isAnnualFoodTruckPermit(kind: string | null | undefined, expiry: string | null | undefined): boolean {
  if ((kind || "").toLowerCase() === "annual") return true;
  return (expiry || "").endsWith("-10-31");
}

export function hasValidFoodTruckPermit(
  imageUrl: string | null | undefined,
  expiry: string | null | undefined,
  eventDate: string,
): boolean {
  if (!String(imageUrl || "").trim()) return false;
  if (!expiry) return true;
  return expiry >= eventDate;
}

export async function runFoodTruckPermitReminders(): Promise<void> {
  console.log(`[Food Truck Permits] Starting permit reminder check at ${new Date().toISOString()}`);

  if (!process.env.SENDGRID_API_KEY) {
    console.log("[Food Truck Permits] SendGrid not configured, skipping reminders");
    return;
  }

  try {
    await sendTomorrowFoodTruckReminders();
  } catch (error) {
    console.error("[Food Truck Permits] Day-before reminder run failed:", error);
  }

  try {
    const today = calendarYmdEastern(new Date());
    // Include yesterday so the 8 AM job can deactivate no-permit events after their 8 PM window.
    const activeLookbackDate = shiftCalendarYmd(today, -1);

    // Find active events (yesterday through future, Eastern) where the truck still lacks a compliant permit.
    // A permit PDF upload (permit_image_url) satisfies the requirement when no expiry is recorded yet;
    // if an expiry date is present and in the past, keep reminding until staff renews (image + future expiry).
    const upcomingEvents = await db.execute(sql`
      SELECT
        e.id AS event_id,
        e.title,
        e.event_date,
        e.permit_reminder_sent_at,
        t.id AS truck_id,
        t.name AS truck_name,
        t.contact_email,
        t.permit_expiry,
        t.permit_kind,
        t.permit_image_url
      FROM media_food_truck_events e
      JOIN media_food_trucks t ON e.food_truck_id = t.id
      WHERE e.is_active = true
        AND e.event_date >= ${activeLookbackDate}
      ORDER BY e.event_date ASC
    `);

    const rows = upcomingEvents.rows as any[];
    const adminUsers = await getAdminEmails();

    let remindersSent = 0;
    let removedCount = 0;

    for (const row of rows) {
      if (hasValidFoodTruckPermit(row.permit_image_url, row.permit_expiry, row.event_date)) continue;
      const annual = isAnnualFoodTruckPermit(row.permit_kind, row.permit_expiry);
      const days = daysUntil(row.event_date);
      const pastWindow = isFoodTruckEventPastScheduleWindow(row.event_date);
      const removeNow = pastWindow || (!annual && days <= 30);

      if (removeNow) {
        await db.execute(sql`
          UPDATE media_food_truck_events SET is_active = false WHERE id = ${row.event_id}
        `);
        removedCount++;
        console.log(`[Food Truck Permits] Auto-removed event ${row.event_id} (${row.truck_name}) — ${annual ? "annual permit still missing after the event" : "no permit 30 days before"}`);

        // Notify vendor of removal
        if (row.contact_email) {
          try {
            const html = generateVendorReminderEmail(row.truck_name, row.event_date, row.title, days, true, annual);
            await sendEmail(row.contact_email, `Your Nashoba Valley Winery appearance has been removed — ${row.title}`, html, `Your scheduled appearance on ${row.event_date} has been removed because no Board of Health permit was on file.`, SUPPORT_REPLY);
          } catch (err) {
            console.error(`[Food Truck Permits] Failed to send removal notice to ${row.contact_email}:`, err);
          }
        }

        // Notify admins of removal
        for (const admin of adminUsers) {
          try {
            const html = generateAdminAlertEmail(row.truck_name, row.event_date, row.title, row.event_id, days, true, row.contact_email, annual);
            await sendEmail(admin.email, `[Food Truck Auto-Removed] ${row.truck_name} — ${row.event_date}`, html, `Food truck ${row.truck_name} was auto-removed from the calendar (no permit on file).`);
          } catch (err) {
            console.error(`[Food Truck Permits] Failed to send admin removal alert to ${admin.email}:`, err);
          }
        }
        continue;
      }

      if (days > 60 || pastWindow) continue;

      // Throttle: only send once per week per event
      const lastSent = row.permit_reminder_sent_at ? new Date(row.permit_reminder_sent_at) : null;
      if (lastSent) {
        const daysSinceLastSent = Math.floor((Date.now() - lastSent.getTime()) / (1000 * 60 * 60 * 24));
        if (daysSinceLastSent < 7) continue;
      }

      console.log(`[Food Truck Permits] Sending reminder for event ${row.event_id} (${row.truck_name}) — ${days} days out`);

      // Send to vendor
      if (row.contact_email) {
        try {
          const html = generateVendorReminderEmail(row.truck_name, row.event_date, row.title, days, false, annual);
          await sendEmail(
            row.contact_email,
            `Action Required: Food Permit Needed for Your Nashoba Valley Winery Appearance (${days} days away)`,
            html,
            `Your appearance at Nashoba Valley Winery on ${row.event_date} requires a valid Board of Health permit. Please submit your permit immediately.`,
            SUPPORT_REPLY,
          );
          remindersSent++;
        } catch (err) {
          console.error(`[Food Truck Permits] Failed to send vendor reminder to ${row.contact_email}:`, err);
        }
      }

      // Send to all admins
      for (const admin of adminUsers) {
        try {
          const html = generateAdminAlertEmail(row.truck_name, row.event_date, row.title, row.event_id, days, false, row.contact_email, annual);
          await sendEmail(
            admin.email,
            `[Food Truck Permit Alert] ${row.truck_name} — ${days} days until event`,
            html,
            `Food truck ${row.truck_name} has an appearance on ${row.event_date} but no valid Board of Health permit is on file.`
          );
        } catch (err) {
          console.error(`[Food Truck Permits] Failed to send admin alert to ${admin.email}:`, err);
        }
      }

      // Update reminder timestamp
      await db.execute(sql`
        UPDATE media_food_truck_events SET permit_reminder_sent_at = NOW() WHERE id = ${row.event_id}
      `);
    }

    console.log(`[Food Truck Permits] Completed: ${remindersSent} vendor reminders sent, ${removedCount} events auto-removed`);
  } catch (error) {
    console.error("[Food Truck Permits] Fatal error in reminder job:", error);
  }
}

function scheduleNextRun() {
  const now = new Date();
  const next = new Date();
  next.setHours(8, 0, 0, 0);
  if (next <= now) next.setDate(next.getDate() + 1);

  const msUntilNext = next.getTime() - now.getTime();
  const minutesUntilNext = Math.round(msUntilNext / 60000);
  console.log(`[Food Truck Permits] Next reminder run scheduled for ${next.toLocaleString("en-US")} (in ${minutesUntilNext} minutes)`);

  setTimeout(async () => {
    try {
      await runFoodTruckPermitReminders();
    } catch (error) {
      console.error("[Food Truck Permits] Error running scheduled job:", error);
    }
    scheduleNextRun();
  }, msUntilNext);
}

export function initFoodTruckPermitReminders() {
  scheduleNextRun();
  setTimeout(() => {
    sendTomorrowFoodTruckReminders().catch((error) => {
      console.error("[Food Truck Permits] Startup day-before reminder failed:", error);
    });
  }, 20_000);
  console.log("[Food Truck Permits] Scheduler initialized");
}
