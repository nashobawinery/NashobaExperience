export const ENHANCEMENT_MODULES = [
  "Admin Dashboard",
  "B2B Wholesale",
  "Command Center",
  "Compliance",
  "Contracts",
  "Daily Procedures",
  "Daily Reports",
  "Department Calendar",
  "LMS / Training",
  "Maintenance",
  "Reservations",
  "Retail/Taproom Inventory",
  "Staff Portal",
  "Support",
  "Tasting Experience",
  "Toast Connect",
  "Other",
] as const;

export const ENHANCEMENT_STATUSES = [
  { id: "new", label: "New" },
  { id: "reviewing", label: "Reviewing" },
  { id: "in_progress", label: "In progress" },
  { id: "waiting", label: "Waiting" },
  { id: "completed", label: "Completed" },
  { id: "declined", label: "Not doing this" },
] as const;

export type EnhancementStatus = (typeof ENHANCEMENT_STATUSES)[number]["id"];

export function enhancementStatusLabel(status: string) {
  return ENHANCEMENT_STATUSES.find((item) => item.id === status)?.label || status;
}

export function moduleFromPath(pathname: string): (typeof ENHANCEMENT_MODULES)[number] {
  const path = pathname.toLowerCase();
  if (path.startsWith("/cellartraks") || path.startsWith("/compliance")) return "Compliance";
  if (path.startsWith("/b2b")) return "B2B Wholesale";
  if (path.startsWith("/lms") || path.startsWith("/training")) return "LMS / Training";
  if (path.startsWith("/staff")) return "Staff Portal";
  if (path.startsWith("/support") || path.startsWith("/contact") || path.startsWith("/faq")) return "Support";
  if (path.startsWith("/toast")) return "Toast Connect";
  if (path.startsWith("/procedures")) return "Daily Procedures";
  if (path.startsWith("/daily-report")) return "Daily Reports";
  if (path.startsWith("/reservations") || path.startsWith("/host") || path.startsWith("/knoll")) return "Reservations";
  if (path.startsWith("/command-center")) return "Command Center";
  if (path.startsWith("/tasting")) return "Tasting Experience";
  if (path.startsWith("/department-calendar") || path.startsWith("/music") || path.startsWith("/food-trucks") || path.startsWith("/events")) return "Department Calendar";
  return "Other";
}

/** Keep only an in-app path. Reject protocol-relative and off-site values before they are stored or linked. */
export function safeAppPath(value: string | null | undefined): string | null {
  if (!value) return null;
  const raw = value.trim();
  if (!raw.startsWith("/") || raw.startsWith("//")) return null;
  if (raw.includes("://") || /[\r\n\t\\]/.test(raw)) return null;
  return raw.slice(0, 500);
}

export function currentPageRecord(): { pagePath: string; pageTitle: string } {
  const path = safeAppPath(window.location.pathname) || "/";
  const search = window.location.search || "";
  const pagePath = safeAppPath(path + search) || path;
  const pageTitle = (document.title || path).replace(/[\r\n]+/g, " ").trim().slice(0, 200);
  return { pagePath, pageTitle };
}

const PROMPT_LIMIT = 6000;

export function cursorPromptForRequest(row: {
  id: number | string;
  module: string | null;
  title: string;
  description: string;
  pagePath: string | null;
  pageTitle: string | null;
  submittedBy: string;
}): string {
  const page = row.pagePath || "the page was not recorded";
  const title = row.pageTitle ? ` (${row.pageTitle})` : "";
  const text = [
    "Approved Nashoba Experience enhancement request.",
    `Request id: ${row.id}`,
    `Module: ${row.module || "Other"}`,
    `Page: ${page}${title}`,
    `Submitted by: ${row.submittedBy}`,
    `Summary: ${row.title}`,
    "",
    "What they asked for:",
    row.description,
    "",
    "An admin approved addressing this in the Nashoba Experience repo. Investigate that page and implement the change. Do not commit or push unless asked. If the request is unclear, or it would change payments, inventory, or tax behavior, say what you would change and wait.",
  ].join("\n");
  return text.replace(/&/g, "and").slice(0, PROMPT_LIMIT);
}

export function cursorPromptDeeplink(prompt: string): string {
  const url = new URL("cursor://anysphere.cursor-deeplink/prompt");
  url.searchParams.set("text", prompt);
  return url.toString();
}

export function cursorWebPromptLink(prompt: string): string {
  const url = new URL("https://cursor.com/link/prompt");
  url.searchParams.set("text", prompt);
  return url.toString();
}
