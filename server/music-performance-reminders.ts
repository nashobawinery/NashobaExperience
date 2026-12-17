import { sendTomorrowPerformanceReminders } from "./music-booking";

function scheduleNextRun() {
  const now = new Date();
  const next = new Date();
  next.setHours(8, 0, 0, 0);
  if (next <= now) next.setDate(next.getDate() + 1);
  const msUntilNext = next.getTime() - now.getTime();
  console.log(`[Music Reminders] Next day-before reminder run is ${next.toLocaleString("en-US")} (in ${Math.round(msUntilNext / 60000)} minutes)`);
  setTimeout(() => {
    sendTomorrowPerformanceReminders()
      .catch((error) => console.error("[Music Reminders] Scheduled run failed:", error))
      .finally(() => scheduleNextRun());
  }, msUntilNext);
}

export function initMusicPerformanceReminders() {
  setTimeout(() => {
    sendTomorrowPerformanceReminders().catch((error) => {
      console.error("[Music Reminders] Startup run failed:", error);
    });
  }, 20_000);
  scheduleNextRun();
  console.log("[Music Reminders] Scheduler initialized");
}
