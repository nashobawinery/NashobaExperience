export type GoogleAnalyticsPage = {
  name: string;
  views: number;
  activeUsers: number;
  bounceRate: number;
  suspect: boolean;
  broken: boolean;
};

export type GoogleAnalyticsReport = {
  periodStart: string;
  periodEnd: string;
  activeUsers: number | null;
  activeUsersChange: number | null;
  newUsers: number | null;
  newUsersChange: number | null;
  avgEngagementSeconds: number | null;
  avgEngagementChange: number | null;
  eventCount: number | null;
  eventCountChange: number | null;
  pages: GoogleAnalyticsPage[];
};

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
  may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8,
  sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11,
  dec: 12, december: 12,
};

const PERIOD_RE = /(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec|May)\s+(\d{1,2})(?:st|nd|rd|th)?\s*(?:-|–|—|\bto\b)\s*(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec|May)\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s*(20\d{2}))?/i;

const METRIC_RE = /(\d+(?:\.\d+)?K|\d+s)\s+(-?\d+(?:\.\d+)?)%/gi;

const PAGE_RE = /([A-Za-z0-9][^%]{2,300}?)\s+(\d{1,3}(?:,\d{3})+|\d{2,6})\s+(\d{1,3}(?:,\d{3})+|\d{1,6})\s+(\d+(?:\.\d+)?)%/g;

export function isGoogleAnalyticsPerformanceReport(subject: string, body: string): boolean {
  return `${subject}\n${body}`.toLowerCase().includes("google analytics performance report");
}

export function parseGoogleAnalyticsReport(
  subject: string,
  body: string,
  receivedAt = new Date(),
): GoogleAnalyticsReport | null {
  if (!isGoogleAnalyticsPerformanceReport(subject, body)) return null;
  const cleaned = cleanMail(`${subject}\n${body}`);
  const period = parsePeriod(subject, receivedAt) || parsePeriod(cleaned, receivedAt);
  if (!period) return null;

  const pageAt = cleaned.toLowerCase().indexOf("page/screen name");
  const head = pageAt === -1 ? cleaned : cleaned.slice(0, pageAt);
  const metrics = [...head.matchAll(METRIC_RE)].slice(0, 4).map((match) => ({
    value: parseMetricValue(match[1]),
    change: Number(match[2]),
  }));

  return {
    ...period,
    activeUsers: metrics[0]?.value ?? null,
    activeUsersChange: metrics[0]?.change ?? null,
    newUsers: metrics[1]?.value ?? null,
    newUsersChange: metrics[1]?.change ?? null,
    avgEngagementSeconds: metrics[2]?.value ?? null,
    avgEngagementChange: metrics[2]?.change ?? null,
    eventCount: metrics[3]?.value ?? null,
    eventCountChange: metrics[3]?.change ?? null,
    pages: parsePages(cleaned),
  };
}

/** Percent change from one filed report to the next. Null when the earlier value is missing or zero. */
export function changeFromPrevious(previous: number | null, current: number | null): number | null {
  if (previous == null || current == null || previous === 0) return null;
  return Math.round(((current - previous) / Math.abs(previous)) * 1000) / 10;
}

export function describeWebsiteReport(report: GoogleAnalyticsReport): string {
  const parts: string[] = [];
  if (report.activeUsers != null) {
    parts.push(`active users ${report.activeUsers.toLocaleString("en-US")}${formatChange(report.activeUsersChange)}`);
  }
  if (report.newUsers != null) {
    parts.push(`new users ${report.newUsers.toLocaleString("en-US")}${formatChange(report.newUsersChange)}`);
  }
  if (report.avgEngagementSeconds != null) {
    parts.push(`average engagement ${report.avgEngagementSeconds}s${formatChange(report.avgEngagementChange)}`);
  }
  if (report.eventCount != null) {
    parts.push(`events ${report.eventCount.toLocaleString("en-US")}${formatChange(report.eventCountChange)}`);
  }
  const pages = report.pages
    .filter((page) => !page.suspect)
    .slice(0, 5)
    .map((page) => `${page.name}: ${page.views.toLocaleString("en-US")} views, ${page.bounceRate}% bounce`);
  const pageText = pages.length > 0 ? ` Top pages: ${pages.join("; ")}.` : "";
  return `Website performance ${report.periodStart} to ${report.periodEnd}: ${parts.join("; ")}.${pageText}`;
}

function formatChange(change: number | null): string {
  if (change == null || Number.isNaN(change)) return "";
  const rounded = Math.round(change * 10) / 10;
  const text = Number.isInteger(rounded) ? rounded.toFixed(0) : String(rounded);
  return ` (${rounded > 0 ? "+" : ""}${text}%)`;
}

function cleanMail(text: string): string {
  return text
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/[ \t\r\n\u00a0]+/g, " ")
    .trim();
}

function parsePeriod(text: string, receivedAt: Date): { periodStart: string; periodEnd: string } | null {
  const match = text.match(PERIOD_RE);
  if (!match) return null;
  const startMonth = MONTHS[match[1].toLowerCase()];
  const startDay = Number(match[2]);
  const endMonth = MONTHS[match[3].toLowerCase()];
  const endDay = Number(match[4]);
  if (!startMonth || !endMonth) return null;

  let endYear = match[5] ? Number(match[5]) : receivedAt.getFullYear();
  let startYear = endYear;
  if (startMonth > endMonth || (startMonth === endMonth && startDay > endDay)) startYear = endYear - 1;

  let periodStart = isoDate(startYear, startMonth, startDay);
  let periodEnd = isoDate(endYear, endMonth, endDay);
  const receivedIso = isoDate(receivedAt.getFullYear(), receivedAt.getMonth() + 1, receivedAt.getDate());
  if (!match[5] && periodEnd > addDays(receivedIso, 14)) {
    endYear -= 1;
    startYear = endYear;
    if (startMonth > endMonth || (startMonth === endMonth && startDay > endDay)) startYear = endYear - 1;
    periodStart = isoDate(startYear, startMonth, startDay);
    periodEnd = isoDate(endYear, endMonth, endDay);
  }
  return { periodStart, periodEnd };
}

function parsePages(cleaned: string): GoogleAnalyticsPage[] {
  const lower = cleaned.toLowerCase();
  const start = lower.indexOf("page/screen name");
  if (start === -1) return [];
  let end = lower.indexOf("happy measuring", start);
  const viewMore = lower.indexOf("view more", start);
  if (viewMore !== -1 && (end === -1 || viewMore < end)) end = viewMore;
  const section = cleaned.slice(start, end === -1 ? undefined : end);

  const pages: GoogleAnalyticsPage[] = [];
  const seen = new Set<string>();
  for (const match of section.matchAll(PAGE_RE)) {
    const name = cleanPageName(match[1]);
    if (name.length < 3) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const broken = /^page not found\b/i.test(name);
    pages.push({
      name,
      views: parseCount(match[2]),
      activeUsers: parseCount(match[3]),
      bounceRate: Number(match[4]),
      suspect: !broken && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(name) && !/nashoba/i.test(name),
      broken,
    });
    if (pages.length >= 12) break;
  }
  return pages;
}

function cleanPageName(name: string): string {
  return name
    .replace(/\uFFFD/g, "-")
    .replace(/\b(?:Page\/Screen Name|Active Users|Bounce Rate|Views)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseMetricValue(raw: string): number {
  if (/k$/i.test(raw)) return Math.round(parseFloat(raw) * 1000);
  return Math.round(parseFloat(raw));
}

function parseCount(raw: string): number {
  return Number(raw.replace(/,/g, ""));
}

function isoDate(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function addDays(iso: string, days: number): string {
  const [year, month, day] = iso.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  date.setDate(date.getDate() + days);
  return isoDate(date.getFullYear(), date.getMonth() + 1, date.getDate());
}
