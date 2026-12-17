import { readFileSync } from "fs";
import { rm } from "fs/promises";
import { join } from "path";
import { sql } from "drizzle-orm";
import { BLOCK_CROPS } from "@shared/farm-block-geometry";
import { farmCatalogImports, farmCatalogProducts } from "@shared/schema";
import { pool, db } from "./db";
import {
  CATALOG_TYPES,
  INCOMPLETE_GROUP,
  buildCatalogFromDirectory,
  catalogLooksComplete,
  dataDirectory,
  downloadEpaFiles,
  epaNumberQuery,
  loadProblems,
  packTypes,
  parseCsv,
  pestsListedForProblem,
  unpackTypes,
  type CatalogProblem,
  type CatalogRow,
} from "./farming-catalog-epa";

const MASSACHUSETTS_LOOKUP = "https://www.kellysolutions.com/ma/pesticideindex.htm";
const PAGE_SIZE = 50;

export type CatalogSearch = {
  fruit: string;
  problem: string;
  type: string;
  group: string;
  q: string;
  offset: number;
};

type GroupChoice = { system: string; code: string; label: string };

let problemsCache: CatalogProblem[] | null = null;
let groupsCache: GroupChoice[] | null = null;
let job: Promise<void> | null = null;
let weeklyArmed = false;

export function catalogProblemChoices() {
  return problems().map((item) => ({ key: item.key, problem: item.problem, crops: item.crops }));
}

function problems(): CatalogProblem[] {
  if (!problemsCache) {
    problemsCache = loadProblems(readFileSync(join(dataDirectory(), "farming-problems.csv"), "utf8"));
  }
  return problemsCache;
}

function groupChoices(): GroupChoice[] {
  if (!groupsCache) {
    const seen = new Set<string>();
    const choices: GroupChoice[] = [];
    const rows = parseCsv(readFileSync(join(dataDirectory(), "farming-resistance-groups.csv"), "utf8"));
    for (const row of rows.slice(1)) {
      const code = (row[1] || "").trim();
      const system = (row[2] || "").trim();
      if (!code || !system) continue;
      const label = `${system} ${code}`;
      if (seen.has(label)) continue;
      seen.add(label);
      choices.push({ system, code, label });
    }
    const order = ["FRAC", "IRAC", "WSSA"];
    choices.sort((a, b) => order.indexOf(a.system) - order.indexOf(b.system) || a.label.localeCompare(b.label));
    groupsCache = choices;
  }
  return groupsCache;
}

export function readCatalogSearch(query: Record<string, unknown>): { ok: true; value: CatalogSearch } | { ok: false; message: string } {
  const fruit = textQuery(query.fruit);
  const problem = textQuery(query.problem);
  const type = textQuery(query.type);
  const group = textQuery(query.group);
  const q = textQuery(query.q).replace(/[%_\\]/g, "").slice(0, 80);
  const offsetRaw = textQuery(query.offset);
  const offset = offsetRaw ? Number(offsetRaw) : 0;
  if (fruit && (!BLOCK_CROPS.includes(fruit as (typeof BLOCK_CROPS)[number]) || fruit === "other")) {
    return { ok: false, message: "That fruit is not in the catalog." };
  }
  if (problem && !problems().some((item) => item.key === problem)) {
    return { ok: false, message: "That problem is not in the list." };
  }
  if (type && !CATALOG_TYPES.includes(type as (typeof CATALOG_TYPES)[number])) {
    return { ok: false, message: "That type is not in the catalog." };
  }
  if (group && !groupChoices().some((item) => item.label === group)) {
    return { ok: false, message: "That resistance group is not in the list." };
  }
  if (!Number.isInteger(offset) || offset < 0 || offset > 100000) {
    return { ok: false, message: "The page is not valid." };
  }
  return { ok: true, value: { fruit, problem, type, group, q, offset } };
}

function textQuery(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function whereSql(search: CatalogSearch, omit: "fruit" | "type" | "group" | "none") {
  const parts = [sql`TRUE`];
  if (search.fruit && omit !== "fruit") parts.push(sql`${search.fruit} = ANY(crops)`);
  if (search.problem) parts.push(sql`${search.problem} = ANY(problems)`);
  if (search.type && omit !== "type") {
    const letter = packTypes([search.type]);
    parts.push(sql`(
      product_type = ${letter}
      OR product_type LIKE ${`${letter},%`}
      OR product_type LIKE ${`%,${letter}`}
      OR product_type LIKE ${`%,${letter},%`}
    )`);
  }
  if (search.group && omit !== "group") parts.push(sql`${search.group} = ANY(resistance_groups)`);
  if (search.q) {
    const like = `%${search.q.toLowerCase()}%`;
    const epaDigits = epaNumberQuery(search.q);
    parts.push(sql`(
      lower(name) LIKE ${like}
      OR EXISTS (SELECT 1 FROM unnest(other_names) AS alt WHERE lower(alt) LIKE ${like})
      OR lower(active_ingredients::text) LIKE ${like}
      ${epaDigits ? sql`OR lower(epa_reg_no) LIKE ${like} OR regexp_replace(epa_reg_no, '[^0-9]', '', 'g') LIKE ${`%${epaDigits}%`}` : sql``}
    )`);
  }
  return sql.join(parts, sql` AND `);
}

function labelUrl(regNo: string): string {
  return `https://ordspub.epa.gov/ords/pesticides/f?p=PPLS:102:::NO::P102_REG_NUM:${encodeURIComponent(regNo)}`;
}

type ProductSqlRow = {
  epa_reg_no: string;
  name: string;
  other_names: string[] | null;
  product_type: string;
  active_ingredients: { name?: string; percent?: number | null }[] | null;
  signal_word: string | null;
  restricted_use: boolean | null;
  crops: string[] | null;
  common_in_guides: string[] | null;
  resistance_groups: string[] | null;
  epa_pests: string[] | null;
};

export async function searchCatalog(search: CatalogSearch) {
  const where = whereSql(search, "none");
  const totalResult = await db.execute<{ total: number }>(sql`SELECT count(*)::int AS total FROM farm_catalog_products WHERE ${where}`);
  const rows = await db.execute<ProductSqlRow>(sql`
    SELECT epa_reg_no, name, other_names, product_type, active_ingredients, signal_word, restricted_use, crops, common_in_guides, resistance_groups, epa_pests
    FROM farm_catalog_products
    WHERE ${where}
    ORDER BY (cardinality(common_in_guides) > 0) DESC, lower(name), epa_reg_no
    LIMIT ${PAGE_SIZE} OFFSET ${search.offset}
  `);
  const total = numberFrom(rowsOf<{ total: number }>(totalResult)[0]?.total);
  return {
    total,
    offset: search.offset,
    pageSize: PAGE_SIZE,
    checkLabel: Boolean(search.fruit && search.problem),
    massachusettsUrl: MASSACHUSETTS_LOOKUP,
    products: rowsOf<ProductSqlRow>(rows).map((row) => presentProduct(row, search.problem)),
  };
}

function presentProduct(row: ProductSqlRow, problemKey: string) {
  const groups = row.resistance_groups ?? [];
  const ingredients = Array.isArray(row.active_ingredients) ? row.active_ingredients : [];
  return {
    epaRegNo: row.epa_reg_no,
    name: row.name,
    otherNames: row.other_names ?? [],
    types: unpackTypes(row.product_type),
    activeIngredients: ingredients
      .filter((item) => item && typeof item.name === "string")
      .map((item) => ({ name: item.name as string, percent: typeof item.percent === "number" ? item.percent : null })),
    signalWord: row.signal_word,
    restrictedUse: row.restricted_use,
    crops: row.crops ?? [],
    resistanceGroups: groups.filter((group) => group !== INCOMPLETE_GROUP),
    groupIncomplete: groups.includes(INCOMPLETE_GROUP),
    commonInGuides: row.common_in_guides ?? [],
    labelUrl: labelUrl(row.epa_reg_no),
    matchedPests: problemKey ? pestsListedForProblem(row.epa_pests ?? [], problemKey, problems()) : [],
  };
}

export async function catalogMeta(search: CatalogSearch) {
  const [status, fruitCounts, typeCounts, groupCounts] = await Promise.all([
    catalogStatus(),
    countColumn("crops", search, "fruit"),
    countTypes(search),
    countColumn("resistance_groups", search, "group"),
  ]);
  const fruits = BLOCK_CROPS.filter((crop) => crop !== "other").map((crop) => ({
    crop,
    count: fruitCounts.get(crop) ?? 0,
  }));
  const types = CATALOG_TYPES.map((type) => ({
    type,
    count: typeCounts.get(type) ?? 0,
  }));
  const groups = groupChoices().map((choice) => ({
    ...choice,
    count: groupCounts.get(choice.label) ?? 0,
  }));
  return {
    ...status,
    fruits,
    types,
    groups,
    problems: problems().map((problem) => ({
      key: problem.key,
      problem: problem.problem,
      kind: problem.kind,
      crops: problem.crops,
    })),
    massachusettsUrl: MASSACHUSETTS_LOOKUP,
  };
}

async function countColumn(column: "crops" | "resistance_groups", search: CatalogSearch, omit: "fruit" | "group") {
  const where = whereSql(search, omit);
  const result = await db.execute<{ value: string; count: number }>(sql`
    SELECT value, count(*)::int AS count
    FROM farm_catalog_products
    CROSS JOIN LATERAL unnest(${sql.raw(column)}) AS value
    WHERE ${where} AND value <> ${INCOMPLETE_GROUP}
    GROUP BY value
  `);
  return new Map(rowsOf<{ value: string; count: number }>(result).map((row) => [row.value, numberFrom(row.count)]));
}

async function countTypes(search: CatalogSearch) {
  const where = whereSql(search, "type");
  const result = await db.execute<{ value: string; count: number }>(sql`
    SELECT value, count(*)::int AS count
    FROM farm_catalog_products
    CROSS JOIN LATERAL unnest(string_to_array(product_type, ',')) AS value
    WHERE ${where}
    GROUP BY value
  `);
  const counts = new Map<string, number>();
  for (const row of rowsOf<{ value: string; count: number }>(result)) {
    const [type] = unpackTypes(row.value);
    if (type) counts.set(type, numberFrom(row.count));
  }
  return counts;
}

export async function catalogStatus() {
  const latest = await pool.query<{
    status: string;
    started_at: Date;
    finished_at: Date | null;
    product_count: number | null;
    message: string | null;
  }>("SELECT status, started_at, finished_at, product_count, message FROM farm_catalog_imports ORDER BY started_at DESC LIMIT 1");
  const saved = await pool.query<{ finished_at: Date; product_count: number | null }>(
    "SELECT finished_at, product_count FROM farm_catalog_imports WHERE status = 'completed' ORDER BY finished_at DESC LIMIT 1",
  );
  const current = latest.rows[0];
  const completed = saved.rows[0];
  return {
    state: !current ? "empty" : current.status,
    message: current?.message ?? null,
    startedAt: current?.started_at ?? null,
    finishedAt: completed?.finished_at ?? null,
    productCount: completed?.product_count ?? 0,
    running: current?.status === "running",
  };
}

export function startCatalogImport(startedBy: string | null): { ok: true } | { ok: false; message: string } {
  if (job) return { ok: false, message: "An import is already running." };
  job = runImport(startedBy).finally(() => {
    job = null;
  });
  return { ok: true };
}

async function runImport(startedBy: string | null) {
  const busy = await pool.query("SELECT id FROM farm_catalog_imports WHERE status = 'running' AND started_at > now() - interval '2 hours' LIMIT 1");
  if (busy.rows.length > 0) return;
  const inserted = await db.insert(farmCatalogImports).values({
    status: "running",
    message: "Downloading EPA files",
    startedBy,
  }).returning({ id: farmCatalogImports.id });
  const importId = inserted[0]?.id;
  if (!importId) return;
  let dir: string | null = null;
  try {
    dir = await downloadEpaFiles((message) => {
      void mark(importId, message);
    });
    await mark(importId, "Reading the EPA files");
    const build = await buildCatalogFromDirectory(dir, dataDirectory());
    const previous = await pool.query<{ count: number }>("SELECT count(*)::int AS count FROM farm_catalog_products");
    const decision = catalogLooksComplete(build, numberFrom(previous.rows[0]?.count));
    if (!decision.ok) {
      await fail(importId, decision.reason);
      return;
    }
    await mark(importId, `Saving ${build.products.length} products`);
    await replaceCatalog(importId, build.products);
  } catch (error) {
    const message = error instanceof Error ? error.message : "The import failed.";
    console.error("[Farming] catalog import failed:", error);
    await fail(importId, message);
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true });
  }
}

async function replaceCatalog(importId: string, products: CatalogRow[]) {
  await db.transaction(async (tx) => {
    await tx.delete(farmCatalogProducts);
    for (let start = 0; start < products.length; start += 40) {
      const chunk = products.slice(start, start + 40).map((product) => ({
        epaRegNo: product.epaRegNo,
        name: product.name,
        otherNames: product.otherNames,
        productType: product.productType,
        activeIngredients: product.activeIngredients,
        signalWord: product.signalWord,
        restrictedUse: product.restrictedUse,
        epaStatus: product.epaStatus,
        crops: product.crops,
        commonInGuides: product.commonInGuides,
        importId,
        problems: product.problems,
        epaPests: product.epaPests,
        resistanceGroups: product.resistanceGroups,
      }));
      await tx.insert(farmCatalogProducts).values(chunk);
    }
    await tx.update(farmCatalogImports).set({
      status: "completed",
      finishedAt: new Date(),
      productCount: products.length,
      message: `Loaded ${products.length} products from EPA.`,
    }).where(sql`${farmCatalogImports.id} = ${importId}`);
  });
}

async function mark(id: string, message: string) {
  try {
    await pool.query("UPDATE farm_catalog_imports SET message = $1 WHERE id = $2 AND status = 'running'", [message, id]);
  } catch (error) {
    console.error("[Farming] catalog progress was not saved:", error);
  }
}

async function fail(id: string, message: string) {
  await pool.query(
    "UPDATE farm_catalog_imports SET status = 'failed', finished_at = now(), message = $1 WHERE id = $2 AND status = 'running'",
    [message, id],
  );
}

export async function clearAbandonedCatalogImports() {
  await pool.query(
    "UPDATE farm_catalog_imports SET status = 'failed', finished_at = now(), message = 'The import stopped before it finished.' WHERE status = 'running'",
  );
}

export function scheduleWeeklyCatalogImport() {
  if (weeklyArmed) return;
  weeklyArmed = true;
  const arm = () => {
    const when = nextTuesdaySixEastern();
    const wait = Math.max(when.getTime() - Date.now(), 60_000);
    console.log(`[Farming] Next EPA catalog import is ${when.toISOString()}`);
    setTimeout(() => {
      const started = startCatalogImport(null);
      if (!started.ok) console.error("[Farming] Weekly catalog import did not start:", started.message);
      arm();
    }, wait);
  };
  arm();
}

function nextTuesdaySixEastern(): Date {
  const now = nyParts(new Date());
  const week = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const today = week.indexOf(now.weekday);
  let addDays = (2 - today + 7) % 7;
  if (addDays === 0 && now.hour >= 6) addDays = 7;
  const calendar = new Date(Date.UTC(now.year, now.month - 1, now.day + addDays));
  const year = calendar.getUTCFullYear();
  const month = calendar.getUTCMonth() + 1;
  const day = calendar.getUTCDate();
  let utc = Date.UTC(year, month - 1, day, 6, 0, 0);
  for (let pass = 0; pass < 3; pass++) {
    utc = Date.UTC(year, month - 1, day, 6, 0, 0) - nyOffsetMinutes(new Date(utc)) * 60_000;
  }
  return new Date(utc);
}

function nyParts(instant: Date) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(instant);
  const read = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  let hour = Number(read("hour"));
  if (hour === 24) hour = 0;
  return {
    weekday: read("weekday"),
    year: Number(read("year")),
    month: Number(read("month")),
    day: Number(read("day")),
    hour,
    minute: Number(read("minute")),
  };
}

function nyOffsetMinutes(instant: Date): number {
  const parts = nyParts(instant);
  const wall = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
  return Math.round((wall - instant.getTime()) / 60_000);
}

function rowsOf<T>(result: unknown): T[] {
  if (Array.isArray(result)) return result as T[];
  if (result && typeof result === "object" && "rows" in result && Array.isArray((result as { rows: unknown }).rows)) {
    return (result as { rows: T[] }).rows;
  }
  return [];
}

function numberFrom(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export { MASSACHUSETTS_LOOKUP };
