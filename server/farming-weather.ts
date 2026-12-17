const AGENT = "NashobaExperience/farming (contact: support@nashobawinery.com)";
const HOURS_URL = "https://hrly.nrcc.cornell.edu/stnHrly";
const OK_MS = 60 * 60 * 1000;
const FAIL_MS = 10 * 60 * 1000;

export const NICEWICZ_STATION = {
  id: "mbo newa",
  name: "Bolton",
  place: "Nicewicz Family Farm, Bolton, Massachusetts",
  network: "NEWA",
} as const;

export type WeatherSource = { name: string; role: string; url: string };
export type WeatherModel = { name: string; fruit: string; url: string; source: string };
export type WeatherHour = {
  time: string;
  tempF: string | null;
  relativeHumidity: string | null;
  precipIn: string | null;
  leafWetnessMinutes: string | null;
  mark: string;
};
export type WeatherReport = {
  station: typeof NICEWICZ_STATION;
  sources: WeatherSource[];
  disclaimer: string;
  fetchedAt: string | null;
  latest: WeatherHour | null;
  hours: WeatherHour[];
  lastDay: { leafWetnessMinutes: number | null; precipIn: string | null };
  models: WeatherModel[];
  modelNote: string;
  unavailable: string | null;
};

type HourlyPayload = { hrlyFields?: unknown; hrlyData?: unknown };

const SOURCES: WeatherSource[] = [
  {
    name: "Nicewicz Family Farm station, Bolton",
    role: "The weather station on NEWA. Nashoba uses it with the owner's permission.",
    url: "https://ambientweather.net/dashboard/7b8cce266023d39984bedf733bd046a7",
  },
  {
    name: "NEWA, Cornell University",
    role: "Cornell Integrated Pest Management and the Northeast Regional Climate Center publish the disease models for this station.",
    url: "https://newa.cornell.edu/",
  },
  {
    name: "UMass Extension fruit weather",
    role: "Lists this Nicewicz Farm station and points growers to NEWA.",
    url: "https://www.umass.edu/agriculture-food-environment/fruit/weather-pest-monitoring-forecasting",
  },
];

const MODELS: WeatherModel[] = [
  {
    name: "Apple scab",
    fruit: "Apples",
    url: "https://newa.cornell.edu/apple-scab/",
    source: "NEWA, Cornell University. Ascospore maturity, discharge, and infection events for the Bolton station.",
  },
  {
    name: "Fire blight",
    fruit: "Apples and pears",
    url: "https://newa.cornell.edu/fire-blight/",
    source: "NEWA, Cornell University. Cougarblight and EIP results for the Bolton station.",
  },
  {
    name: "Sooty blotch and flyspeck",
    fruit: "Apples",
    url: "https://newa.cornell.edu/sooty-blotch-flyspeck/",
    source: "NEWA, Cornell University. Wetness-hour model for the Bolton station.",
  },
  {
    name: "Grape diseases",
    fruit: "Grapes",
    url: "https://newa.cornell.edu/grape-diseases/",
    source: "NEWA, Cornell University. Grape disease models for the Bolton station.",
  },
];

const MODEL_NOTE =
  "Cornell runs these models on the Nicewicz Family Farm station in Bolton. Open the model to read Cornell's infection result. The hours on this screen are that station's readings. This app does not invent an infection period, and a reading here is not a spray record.";

const DISCLAIMER =
  "Instrument accuracy is the station owner's responsibility. NEWA and Cornell University are not responsible for the accuracy of the weather data or for decisions made from it.";

export function newYorkHourStamp(date: Date): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      hourCycle: "h23",
    }).formatToParts(date).map((part) => [part.type, part.value]),
  );
  const hour = parts.hour === "24" ? "00" : parts.hour;
  return `${parts.year}${parts.month}${parts.day}${hour}`;
}

function shortTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

function reading(value: string | undefined): string | null {
  if (value == null) return null;
  const text = value.trim();
  if (!text || text === "M") return null;
  return text;
}

function markFrom(flags: string | undefined): string {
  const text = (flags ?? "").trim();
  if (!text) return "observed";
  if (text.includes("F")) return "forecast";
  if (text.includes("I")) return "interpolated by NEWA";
  if (text.includes("C")) return "calculated by NEWA";
  if (text.includes("U")) return "filled from URMA";
  return "marked by NEWA";
}

function asRows(payload: HourlyPayload | null): Record<string, string>[] {
  if (!payload || !Array.isArray(payload.hrlyFields) || !Array.isArray(payload.hrlyData)) return [];
  const fields = payload.hrlyFields.map((field) => String(field));
  const rows: Record<string, string>[] = [];
  for (const row of payload.hrlyData) {
    if (!Array.isArray(row)) continue;
    const record: Record<string, string> = {};
    fields.forEach((name, index) => {
      const value = row[index];
      record[name] = value == null ? "" : String(value);
    });
    if (record.date) rows.push(record);
  }
  return rows;
}

function toHour(record: Record<string, string>): WeatherHour {
  return {
    time: shortTime(record.date),
    tempF: reading(record.temp),
    relativeHumidity: reading(record.rhum),
    precipIn: reading(record.prcp),
    leafWetnessMinutes: reading(record.lwet),
    mark: markFrom(record.flags),
  };
}

export function summarizeHours(payload: HourlyPayload | null, now = new Date()): WeatherReport {
  const records = asRows(payload);
  const hours = records.map(toHour);
  const observed = records.filter((record) => markFrom(record.flags) !== "forecast");
  const latestRecord = observed[observed.length - 1] ?? records[records.length - 1] ?? null;
  const latest = latestRecord ? toHour(latestRecord) : null;
  const end = latestRecord ? new Date(latestRecord.date).getTime() : now.getTime();
  const dayRecords = observed.filter((record) => {
    const time = new Date(record.date).getTime();
    return Number.isFinite(time) && end - time <= 24 * 60 * 60 * 1000 && end - time >= 0;
  });
  let wet = 0;
  let wetSeen = false;
  let rain = 0;
  let rainSeen = false;
  for (const record of dayRecords) {
    const leaf = reading(record.lwet);
    const precip = reading(record.prcp);
    if (leaf != null && Number.isFinite(Number(leaf))) {
      wet += Number(leaf);
      wetSeen = true;
    }
    if (precip != null && Number.isFinite(Number(precip))) {
      rain += Number(precip);
      rainSeen = true;
    }
  }
  const chart = hours.slice(-12);
  return {
    station: NICEWICZ_STATION,
    sources: SOURCES,
    disclaimer: DISCLAIMER,
    fetchedAt: payload ? now.toISOString() : null,
    latest,
    hours: chart,
    lastDay: {
      leafWetnessMinutes: wetSeen ? Math.round(wet) : null,
      precipIn: rainSeen ? rain.toFixed(2) : null,
    },
    models: MODELS,
    modelNote: MODEL_NOTE,
    unavailable: hours.length
      ? null
      : "The Cornell hourly service did not return readings for the Nicewicz Family Farm station. The model links below still open Cornell's result for the Bolton station.",
  };
}

let cache: { at: number; failed: boolean; report: WeatherReport } | null = null;

async function fetchHours(now: Date): Promise<HourlyPayload> {
  const start = new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000);
  const response = await fetch(HOURS_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json",
      "user-agent": AGENT,
    },
    body: JSON.stringify({
      sid: NICEWICZ_STATION.id,
      sdate: newYorkHourStamp(start),
      edate: "now",
      extraelems: "",
    }),
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error("hourly status");
  const data = (await response.json()) as HourlyPayload;
  if (!data || !Array.isArray(data.hrlyData)) throw new Error("hourly shape");
  return data;
}

export async function stationWeather(now = new Date()): Promise<WeatherReport> {
  const age = cache ? now.getTime() - cache.at : Infinity;
  if (cache && age < (cache.failed ? FAIL_MS : OK_MS)) return cache.report;
  try {
    const report = summarizeHours(await fetchHours(now), now);
    cache = { at: now.getTime(), failed: report.unavailable != null, report };
    return report;
  } catch {
    const report = summarizeHours(null, now);
    cache = { at: now.getTime(), failed: true, report };
    return report;
  }
}
