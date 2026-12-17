const TZ = "America/New_York";

export type Coverage = "full" | "alternate_row" | "selected_rows" | "spot";

export type TankLoad = {
  fullTanks: number;
  fullGallons: number;
  fullProduct: number;
  remainderGallons: number;
  remainderProduct: number;
};

type NyParts = { year: number; month: number; day: number; hour: number; minute: number };

function nyParts(instant: Date): NyParts {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: TZ,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(instant);
  const read = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  return { year: read("year"), month: read("month"), day: read("day"), hour: read("hour"), minute: read("minute") };
}

export function instantInNewYork(isoDate: string, hour: number, minute: number): Date {
  const [year, month, day] = isoDate.split("-").map(Number);
  let cursor = Date.UTC(year, month - 1, day, hour + 5, minute);
  for (let pass = 0; pass < 4; pass += 1) {
    const shown = nyParts(new Date(cursor));
    const wanted = Date.UTC(year, month - 1, day, hour, minute);
    const got = Date.UTC(shown.year, shown.month - 1, shown.day, shown.hour, shown.minute);
    if (wanted === got) break;
    cursor += wanted - got;
  }
  return new Date(cursor);
}

export function formatNewYorkDay(isoDate: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: TZ,
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(instantInNewYork(isoDate, 12, 0));
}

export function formatNewYork(instant: Date): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: TZ,
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(instant);
}

export function newYorkDate(instant: Date): string {
  const shown = nyParts(instant);
  return `${shown.year}-${String(shown.month).padStart(2, "0")}-${String(shown.day).padStart(2, "0")}`;
}

export function addCalendarDays(isoDate: string, days: number): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + days));
  return next.toISOString().slice(0, 10);
}

export function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export function treatedAcres(acres: number, coverage: Coverage, rowShare = 1, spotAcres: number | null = null): number {
  if (!(acres > 0)) return 0;
  if (coverage === "full") return round3(acres);
  if (coverage === "alternate_row") return round3(acres * 0.5);
  if (coverage === "selected_rows") return round3(acres * Math.min(1, Math.max(0, rowShare)));
  return round3(Math.min(acres, Math.max(0, spotAcres ?? 0)));
}

export function productTotal(ratePerAcre: number, acres: number): number {
  return round3(ratePerAcre * acres);
}

export function waterGallons(gallonsPerAcre: number, acres: number): number {
  return round1(gallonsPerAcre * acres);
}

export function tankLoads(totalWater: number, tankGallons: number, totalProduct: number): TankLoad {
  if (!(tankGallons > 0) || !(totalWater > 0)) {
    return { fullTanks: 0, fullGallons: 0, fullProduct: 0, remainderGallons: round1(totalWater), remainderProduct: round1(totalProduct) };
  }
  const fullTanks = Math.floor((totalWater + 1e-9) / tankGallons);
  const remainderGallons = round1(totalWater - fullTanks * tankGallons);
  const perGallon = totalProduct / totalWater;
  return {
    fullTanks,
    fullGallons: tankGallons,
    fullProduct: round1(perGallon * tankGallons),
    remainderGallons,
    remainderProduct: round1(perGallon * remainderGallons),
  };
}

export function addHours(instant: Date, hours: number): Date {
  return new Date(instant.getTime() + hours * 60 * 60 * 1000);
}

export function stillClosed(now: Date, clearsAt: Date | null): boolean {
  if (!clearsAt) return false;
  return now.getTime() < clearsAt.getTime();
}

export type MixProduct = { reiHours: number | null; phiDays: number | null };

export type Clearance =
  | { known: true; reiHours: number; clearsAt: Date; phiDays: number; harvestOn: string }
  | { known: false };

export function mixClearance(endedAt: Date, products: MixProduct[]): Clearance {
  if (products.length === 0 || products.some((product) => product.reiHours === null || product.phiDays === null)) {
    return { known: false };
  }
  const reiHours = Math.max(...products.map((product) => product.reiHours ?? 0));
  const phiDays = Math.max(...products.map((product) => product.phiDays ?? 0));
  return {
    known: true,
    reiHours,
    clearsAt: addHours(endedAt, reiHours),
    phiDays,
    harvestOn: addCalendarDays(newYorkDate(endedAt), phiDays),
  };
}
