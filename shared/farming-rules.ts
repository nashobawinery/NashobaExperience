export type MixRule = {
  material: string;
  statement: string;
  daysBefore: number | null;
  daysAfter: number | null;
};

function numberOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function readMixRules(value: unknown): MixRule[] {
  if (!Array.isArray(value)) return [];
  const rules: MixRule[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const material = typeof row.material === "string" ? row.material.trim() : "";
    if (!material) continue;
    rules.push({
      material,
      statement: typeof row.statement === "string" ? row.statement.trim() : "",
      daysBefore: numberOrNull(row.daysBefore),
      daysAfter: numberOrNull(row.daysAfter),
    });
  }
  return rules;
}

export function namesConflict(rule: MixRule, otherName: string, otherIngredients: string[]): boolean {
  const needle = rule.material.toLowerCase();
  const hay = [otherName, ...otherIngredients].join(" ").toLowerCase();
  return needle.length > 0 && hay.includes(needle);
}

export function daysBetween(earlier: string, later: string): number {
  const start = Date.parse(`${earlier}T00:00:00Z`);
  const end = Date.parse(`${later}T00:00:00Z`);
  return Math.round((end - start) / 86400000);
}

export type MixDecision = "ok" | "block" | "confirm";

export function mixDecision(rule: MixRule, otherUsedOn: string | null, thisDate: string, sameTank: boolean): MixDecision {
  const noNumber = rule.daysBefore === null && rule.daysAfter === null;
  if (sameTank) return noNumber ? "confirm" : "block";
  if (!otherUsedOn) return "ok";
  if (noNumber) return "confirm";
  const gap = Math.abs(daysBetween(otherUsedOn, thisDate));
  const needed = Math.max(rule.daysBefore ?? 0, rule.daysAfter ?? 0);
  return gap < needed ? "block" : "ok";
}

export function seasonBlocked(applications: number, amountUsed: number, adding: number, maxApplications: number | null, maxAmount: number | null): string | null {
  if (maxApplications !== null && applications + 1 > maxApplications) return "season applications";
  if (maxAmount !== null && amountUsed + adding > maxAmount + 1e-9) return "season amount";
  return null;
}

export function intervalOpen(lastOn: string | null, minDays: number | null, thisDate: string): boolean {
  if (!lastOn || minDays === null) return true;
  return daysBetween(lastOn, thisDate) >= minDays;
}

const PRIVATE_HOST = /^(localhost|.*\.local|.*\.internal)$/i;

function privateAddress(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (PRIVATE_HOST.test(host) || host === "0.0.0.0" || host === "::1") return true;
  if (host.startsWith("127.") || host.startsWith("10.") || host.startsWith("192.168.") || host.startsWith("169.254.")) return true;
  const parts = host.split(".").map(Number);
  if (parts.length === 4 && parts.every((part) => part >= 0 && part <= 255) && parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
  if (host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe80")) return true;
  return false;
}

export function publicHttpsUrl(value: string): { ok: true; url: URL } | { ok: false; message: string } {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return { ok: false, message: "Enter a public https address." };
  }
  if (url.protocol !== "https:" || url.username || url.password || !url.hostname || privateAddress(url.hostname)) {
    return { ok: false, message: "Enter a public https address." };
  }
  return { ok: true, url };
}
