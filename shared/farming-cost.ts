const WEIGHT_OZ: Record<string, number> = {
  oz: 1,
  lb: 16,
  g: 0.03527396194958041,
  kg: 35.27396194958041,
};

const VOLUME_FL_OZ: Record<string, number> = {
  "fl oz": 1,
  pt: 16,
  qt: 32,
  gal: 128,
  ml: 0.033814022701843,
  l: 33.814022701843,
};

export type CostResult =
  | { ok: true; low: number; high: number; stockUnit: string }
  | { ok: false; message: string };

function canonical(unit: string): string {
  return unit.trim().toLowerCase().replace(/fl\.?\s*oz/, "fl oz").replace(/millilit(?:er|re)s?/, "ml").replace(/lit(?:er|re)s?/, "l");
}

export function measureOf(unit: string): "weight" | "volume" | "ambiguous" | null {
  const name = canonical(unit);
  if (name === "oz") return "ambiguous";
  if (name in WEIGHT_OZ) return "weight";
  if (name in VOLUME_FL_OZ) return "volume";
  return null;
}

function toBase(unit: string, measure: "weight" | "volume"): number | null {
  const name = canonical(unit);
  return measure === "weight" ? WEIGHT_OZ[name] ?? null : VOLUME_FL_OZ[name] ?? null;
}

export function costPerAcre(input: {
  rateMin: number | null;
  rateMax: number | null;
  rateUnit: string;
  stockUnit: string;
  unitCost: number;
  gallonsPerAcre?: number | null;
}): CostResult {
  if (!(input.unitCost >= 0)) return { ok: false, message: "Enter the price per stock unit." };
  const match = input.rateUnit.trim().toLowerCase().match(/^([a-z. ]+?)\s*\/\s*(acre|100\s*gal(?:lons)?)$/);
  if (!match) return { ok: false, message: "The rate unit must be per acre or per 100 gallons." };
  const amountUnit = canonical(match[1]);
  const per = match[2].startsWith("100") ? "100gal" : "acre";
  const amountMeasure = measureOf(amountUnit);
  const stockMeasure = measureOf(input.stockUnit);
  if (amountMeasure === "ambiguous" || stockMeasure === "ambiguous") {
    return { ok: false, message: "Say whether this ounce is weight or fluid. A plain oz is not assumed." };
  }
  if (!amountMeasure || !stockMeasure) return { ok: false, message: "That unit cannot be priced." };
  if (amountMeasure !== stockMeasure) return { ok: false, message: "Weight and volume are not converted." };
  const from = toBase(amountUnit, amountMeasure);
  const into = toBase(input.stockUnit, stockMeasure);
  if (!from || !into) return { ok: false, message: "That unit cannot be priced." };
  let gallons = 1;
  if (per === "100gal") {
    if (input.gallonsPerAcre === null || input.gallonsPerAcre === undefined || !(input.gallonsPerAcre > 0)) {
      return { ok: false, message: "Enter gallons per acre for a rate given per 100 gallons." };
    }
    gallons = input.gallonsPerAcre / 100;
  }
  const lowRate = input.rateMin ?? input.rateMax;
  const highRate = input.rateMax ?? input.rateMin;
  if (lowRate === null || highRate === null || lowRate < 0 || highRate < lowRate) {
    return { ok: false, message: "Enter the label rate." };
  }
  const each = (rate: number) => (rate * gallons * from) / into * input.unitCost;
  return {
    ok: true,
    low: Math.round(each(lowRate) * 100) / 100,
    high: Math.round(each(highRate) * 100) / 100,
    stockUnit: canonical(input.stockUnit),
  };
}

export function priceIsOld(asOf: string | null, today: string): boolean {
  if (!asOf || !/^\d{4}-\d{2}-\d{2}$/.test(asOf) || !/^\d{4}-\d{2}-\d{2}$/.test(today)) return false;
  const [year, month, day] = asOf.split("-").map(Number);
  const aged = new Date(Date.UTC(year + 1, month - 1, day));
  const [ty, tm, td] = today.split("-").map(Number);
  const now = new Date(Date.UTC(ty, tm - 1, td));
  return now.getTime() > aged.getTime();
}
