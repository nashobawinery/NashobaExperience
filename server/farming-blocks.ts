import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db } from "./db";
import { farmBlocks, farmLocations, farmPlantings, farmRows } from "@shared/schema";
import {
  inspectLine,
  inspectPolygon,
  isBlockCrop,
  lineFromGeoJson,
  polygonFromGeoJson,
  type LineGeometry,
  type PolygonGeometry,
} from "@shared/farm-block-geometry";

const CONFLICT = "Someone else changed this block. Reload it before saving.";

export type BlockRowRecord = {
  id: string;
  rowLabel: string;
  sortOrder: number;
  line: LineGeometry | null;
  lengthFt: string | null;
};

export type BlockPlantingRecord = {
  id: string;
  rowId: string | null;
  rowLabel: string | null;
  variety: string;
  plantCount: number | null;
  removedOn: string | null;
};

export type BlockRecord = {
  id: string;
  code: string;
  name: string;
  crop: string;
  boundary: PolygonGeometry | null;
  mappedAcres: string | null;
  acres: string;
  rowSpacingFt: string | null;
  plantSpacingFt: string | null;
  plantedYear: number | null;
  openToPyo: boolean;
  active: boolean;
  notes: string | null;
  locationId: string | null;
  updatedAt: string;
  rows: BlockRowRecord[];
  plantings: BlockPlantingRecord[];
};

type ParsedRow = { id: string | null; rowLabel: string; line: LineGeometry | null };
type ParsedPlanting = { id: string | null; variety: string; plantCount: number | null; rowLabel: string | null };
type ParsedBlock = {
  code: string;
  name: string;
  crop: string;
  boundary: PolygonGeometry | null;
  mappedAcres: number | null;
  acres: number;
  rowSpacingFt: number | null;
  plantSpacingFt: number | null;
  plantedYear: number | null;
  openToPyo: boolean;
  notes: string | null;
  locationId: string;
  rows: ParsedRow[];
  plantings: ParsedPlanting[];
};

type SaveResult = { ok: true; block: BlockRecord } | { ok: false; status: number; message: string };
type FarmDb = Pick<typeof db, "select" | "insert" | "update" | "delete" | "execute">;

function fail(message: string): { ok: false; message: string } {
  return { ok: false, message };
}

function optionalText(value: unknown, label: string, max: number): { ok: true; value: string | null } | { ok: false; message: string } {
  if (value === null || value === undefined || value === "") return { ok: true, value: null };
  if (typeof value !== "string") return fail(`${label} must be text.`);
  const trimmed = value.trim();
  if (!trimmed) return { ok: true, value: null };
  if (trimmed.length > max) return fail(`${label} is too long.`);
  return { ok: true, value: trimmed };
}

function optionalId(value: unknown, label: string): { ok: true; value: string | null } | { ok: false; message: string } {
  if (value === null || value === undefined || value === "") return { ok: true, value: null };
  if (typeof value !== "string" || !value.trim()) return fail(`${label} could not be read.`);
  return { ok: true, value: value.trim() };
}

function optionalNumber(value: unknown, label: string, scale: number, max: number): { ok: true; value: number | null } | { ok: false; message: string } {
  if (value === null || value === undefined || value === "") return { ok: true, value: null };
  const raw = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  if (!Number.isFinite(raw) || raw < 0 || raw > max) return fail(`${label} must be between 0 and ${max}.`);
  return { ok: true, value: Number(raw.toFixed(scale)) };
}

function wholeNumber(value: unknown, label: string, max: number): { ok: true; value: number | null } | { ok: false; message: string } {
  if (value === null || value === undefined || value === "") return { ok: true, value: null };
  const raw = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  if (!Number.isInteger(raw) || raw < 0 || raw > max) return fail(`${label} must be a whole number from 0 to ${max}.`);
  return { ok: true, value: raw };
}

function optionalYear(value: unknown): { ok: true; value: number | null } | { ok: false; message: string } {
  if (value === null || value === undefined || value === "") return { ok: true, value: null };
  const raw = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  if (!Number.isInteger(raw) || raw < 1600 || raw > 2100) return fail("Year planted must be a year from 1600 to 2100.");
  return { ok: true, value: raw };
}

function epochMillis(value: unknown): number | null {
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? Math.trunc(ms) : null;
  }
  if (typeof value === "string" && value.trim()) {
    const ms = new Date(value).getTime();
    return Number.isFinite(ms) ? Math.trunc(ms) : null;
  }
  return null;
}

function isoTime(value: unknown): string {
  const ms = epochMillis(value);
  if (ms === null) throw new Error("Block timestamp is missing.");
  return new Date(ms).toISOString();
}

function dayText(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "string") return value.slice(0, 10);
  return null;
}

function todayInNewYork(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function expectedUpdatedAt(body: unknown): { ok: true; value: number } | { ok: false; message: string } {
  if (typeof body !== "object" || body === null) return fail("The block could not be read.");
  const ms = epochMillis((body as Record<string, unknown>).updatedAt);
  if (ms === null) return fail("Reload this block before saving.");
  return { ok: true, value: ms };
}

function parseBlock(body: unknown): { ok: true; value: ParsedBlock } | { ok: false; message: string } {
  if (typeof body !== "object" || body === null) return fail("The block could not be read.");
  const input = body as Record<string, unknown>;

  const codeText = optionalText(input.code, "Code", 20);
  if (!codeText.ok) return codeText;
  if (!codeText.value) return fail("Code is required.");
  const nameText = optionalText(input.name, "Name", 200);
  if (!nameText.ok) return nameText;
  if (!nameText.value) return fail("Name is required.");
  if (typeof input.crop !== "string" || !isBlockCrop(input.crop)) {
    return fail("Choose a crop.");
  }

  let boundary: PolygonGeometry | null = null;
  let mappedAcres: number | null = null;
  if (input.boundary !== null && input.boundary !== undefined) {
    const polygon = inspectPolygon(polygonFromGeoJson(input.boundary));
    if (!polygon.ok) return polygon;
    boundary = polygon.polygon;
    mappedAcres = polygon.mappedAcres;
  }

  const stated = optionalNumber(input.acres, "Acres", 3, 99.999);
  if (!stated.ok) return stated;
  const acres = stated.value ?? mappedAcres;
  if (acres === null) return fail("Enter the acres, or draw an outline.");
  if (acres <= 0) return fail("Acres must be greater than zero.");
  if (acres >= 100) return fail("Acres must be under 100.");

  const rowSpacingFt = optionalNumber(input.rowSpacingFt, "Row spacing", 2, 9999.99);
  if (!rowSpacingFt.ok) return rowSpacingFt;
  const plantSpacingFt = optionalNumber(input.plantSpacingFt, "Plant spacing", 2, 9999.99);
  if (!plantSpacingFt.ok) return plantSpacingFt;
  const plantedYear = optionalYear(input.plantedYear);
  if (!plantedYear.ok) return plantedYear;
  const notes = optionalText(input.notes, "Notes", 4000);
  if (!notes.ok) return notes;
  const locationId = optionalText(input.locationId, "Location", 80);
  if (!locationId.ok) return locationId;
  if (!locationId.value) return fail("Choose a location.");
  if (typeof input.openToPyo !== "boolean") return fail("Pick-your-own must be yes or no.");

  if (!Array.isArray(input.rows)) return fail("Rows could not be read.");
  if (input.rows.length > 400) return fail("A block can have at most 400 rows.");
  const rows: ParsedRow[] = [];
  const seenRows = new Set<string>();
  const seenRowIds = new Set<string>();
  for (const rowValue of input.rows) {
    if (typeof rowValue !== "object" || rowValue === null) return fail("A row could not be read.");
    const row = rowValue as Record<string, unknown>;
    const rowId = optionalId(row.id, "A row");
    if (!rowId.ok) return rowId;
    if (rowId.value) {
      if (seenRowIds.has(rowId.value)) return fail("A row is listed twice.");
      seenRowIds.add(rowId.value);
    }
    const label = optionalText(row.rowLabel, "Row", 20);
    if (!label.ok) return label;
    if (!label.value) return fail("Each row needs a label.");
    if (seenRows.has(label.value)) return fail(`Row ${label.value} is listed twice.`);
    seenRows.add(label.value);
    let line: LineGeometry | null = null;
    if (row.line !== null && row.line !== undefined) {
      const checked = inspectLine(lineFromGeoJson(row.line));
      if (!checked.ok) return checked;
      line = checked.line;
    }
    rows.push({ id: rowId.value, rowLabel: label.value, line });
  }

  if (!Array.isArray(input.plantings)) return fail("Plantings could not be read.");
  if (input.plantings.length > 500) return fail("A block can have at most 500 plantings.");
  const plantings: ParsedPlanting[] = [];
  const seenPlantingIds = new Set<string>();
  for (const plantingValue of input.plantings) {
    if (typeof plantingValue !== "object" || plantingValue === null) return fail("A planting could not be read.");
    const planting = plantingValue as Record<string, unknown>;
    const plantingId = optionalId(planting.id, "A planting");
    if (!plantingId.ok) return plantingId;
    if (plantingId.value) {
      if (seenPlantingIds.has(plantingId.value)) return fail("A variety is listed twice.");
      seenPlantingIds.add(plantingId.value);
    }
    const variety = optionalText(planting.variety, "Variety", 120);
    if (!variety.ok) return variety;
    if (!variety.value) return fail("Each planting needs a variety.");
    const count = wholeNumber(planting.plantCount, "Plant count", 1000000);
    if (!count.ok) return count;
    const rowLabel = optionalText(planting.rowLabel, "Row", 20);
    if (!rowLabel.ok) return rowLabel;
    if (rowLabel.value && !seenRows.has(rowLabel.value)) {
      return fail(`Variety ${variety.value} is on row ${rowLabel.value}, which is not in this block.`);
    }
    plantings.push({
      id: plantingId.value,
      variety: variety.value,
      plantCount: count.value,
      rowLabel: rowLabel.value,
    });
  }

  return {
    ok: true,
    value: {
      code: codeText.value,
      name: nameText.value,
      crop: input.crop,
      boundary,
      mappedAcres,
      acres,
      rowSpacingFt: rowSpacingFt.value,
      plantSpacingFt: plantSpacingFt.value,
      plantedYear: plantedYear.value,
      openToPyo: input.openToPyo,
      notes: notes.value,
      locationId: locationId.value,
      rows,
      plantings,
    },
  };
}

function acresText(value: number): string {
  return value.toFixed(3);
}

function spacingText(value: number | null): string | null {
  return value === null ? null : value.toFixed(2);
}

function asPolygon(value: unknown): PolygonGeometry | null {
  const checked = inspectPolygon(value);
  return checked.ok ? checked.polygon : null;
}

function asLine(value: unknown): LineGeometry | null {
  const checked = inspectLine(value);
  return checked.ok ? checked.line : null;
}

function toBlockRecord(
  block: typeof farmBlocks.$inferSelect,
  blockRows: (typeof farmRows.$inferSelect)[],
  blockPlantings: (typeof farmPlantings.$inferSelect)[],
): BlockRecord {
  const labels = new Map(blockRows.map((row) => [row.id, row.rowLabel]));
  return {
    id: block.id,
    code: block.code,
    name: block.name,
    crop: block.crop,
    boundary: asPolygon(block.boundary),
    mappedAcres: block.mappedAcres,
    acres: block.acres,
    rowSpacingFt: block.rowSpacingFt,
    plantSpacingFt: block.plantSpacingFt,
    plantedYear: block.plantedYear,
    openToPyo: block.openToPyo,
    active: block.active,
    notes: block.notes,
    locationId: block.locationId,
    updatedAt: isoTime(block.updatedAt),
    rows: blockRows.map((row) => ({
      id: row.id,
      rowLabel: row.rowLabel,
      sortOrder: row.sortOrder,
      line: asLine(row.line),
      lengthFt: row.lengthFt,
    })),
    plantings: blockPlantings.map((planting) => ({
      id: planting.id,
      rowId: planting.rowId,
      rowLabel: planting.rowId ? labels.get(planting.rowId) ?? null : null,
      variety: planting.variety,
      plantCount: planting.plantCount,
      removedOn: dayText(planting.removedOn),
    })),
  };
}

async function readBlock(tx: FarmDb, id: string): Promise<BlockRecord | null> {
  const [block] = await tx.select().from(farmBlocks).where(eq(farmBlocks.id, id));
  if (!block) return null;
  const rows = await tx.select().from(farmRows).where(eq(farmRows.blockId, id)).orderBy(asc(farmRows.sortOrder), asc(farmRows.rowLabel));
  const plantings = await tx.select().from(farmPlantings).where(eq(farmPlantings.blockId, id)).orderBy(asc(farmPlantings.variety));
  return toBlockRecord(block, rows, plantings);
}

export async function listBlocks(): Promise<BlockRecord[]> {
  const blocks = await db.select().from(farmBlocks).orderBy(asc(farmBlocks.code));
  const rows = await db.select().from(farmRows).orderBy(asc(farmRows.sortOrder), asc(farmRows.rowLabel));
  const plantings = await db.select().from(farmPlantings).orderBy(asc(farmPlantings.variety));

  const rowsByBlock = new Map<string, typeof rows>();
  for (const row of rows) {
    const list = rowsByBlock.get(row.blockId) ?? [];
    list.push(row);
    rowsByBlock.set(row.blockId, list);
  }
  const plantingsByBlock = new Map<string, typeof plantings>();
  for (const planting of plantings) {
    const list = plantingsByBlock.get(planting.blockId) ?? [];
    list.push(planting);
    plantingsByBlock.set(planting.blockId, list);
  }

  return blocks.map((block) => toBlockRecord(block, rowsByBlock.get(block.id) ?? [], plantingsByBlock.get(block.id) ?? []));
}

function ownedMessage(kind: "row" | "planting", found: { id: string; blockId: string }[], ids: string[], blockId: string): string | null {
  const owners = new Map(found.map((item) => [item.id, item.blockId]));
  for (const id of ids) {
    const owner = owners.get(id);
    if (!owner) return kind === "row" ? "That row is not on this block." : "That planting is not on this block.";
    if (owner !== blockId) return kind === "row" ? "That row belongs to another block." : "That planting belongs to another block.";
  }
  return null;
}

function rowsKeptMessage(
  dropped: { id: string; rowLabel: string }[],
  plantings: { id: string; rowId: string | null; variety: string; removedOn: unknown; blockId: string }[],
  keptPlantingIds: Set<string>,
  blockId: string,
): string | null {
  const messages: string[] = [];
  for (const row of dropped) {
    const hits = plantings.filter((planting) => planting.rowId === row.id && (planting.blockId !== blockId || !keptPlantingIds.has(planting.id)));
    if (hits.length === 0) continue;
    const names = hits.map((planting) => dayText(planting.removedOn) ? `${planting.variety} (removed)` : planting.variety);
    messages.push(`Row ${row.rowLabel} cannot be deleted because these plantings still point to it: ${names.join(", ")}.`);
  }
  return messages.length ? messages.join(" ") : null;
}

async function syncChildren(
  tx: FarmDb,
  blockId: string,
  parsed: ParsedBlock,
  existingRows: { id: string; rowLabel: string }[],
  existingPlantings: { id: string; removedOn: unknown }[],
): Promise<void> {
  const keptRowIds = new Set(parsed.rows.flatMap((row) => row.id ? [row.id] : []));
  const finalLabels = new Set(parsed.rows.map((row) => row.rowLabel));
  let tempNumber = 0;
  for (const row of existingRows) {
    let temp = "";
    do {
      temp = `~${tempNumber}`;
      tempNumber += 1;
    } while (finalLabels.has(temp));
    await tx.update(farmRows).set({ rowLabel: temp }).where(and(eq(farmRows.id, row.id), eq(farmRows.blockId, blockId)));
  }

  const rowIdByLabel = new Map<string, string>();
  for (let index = 0; index < parsed.rows.length; index += 1) {
    const row = parsed.rows[index];
    if (row.id) {
      await tx.update(farmRows).set({
        rowLabel: row.rowLabel,
        sortOrder: index,
        line: row.line,
      }).where(and(eq(farmRows.id, row.id), eq(farmRows.blockId, blockId)));
      rowIdByLabel.set(row.rowLabel, row.id);
    } else {
      const [inserted] = await tx.insert(farmRows).values({
        blockId,
        rowLabel: row.rowLabel,
        sortOrder: index,
        line: row.line,
      }).returning({ id: farmRows.id });
      rowIdByLabel.set(row.rowLabel, inserted.id);
    }
  }

  const keptPlantingIds = new Set(parsed.plantings.flatMap((planting) => planting.id ? [planting.id] : []));
  for (const planting of parsed.plantings) {
    const rowId = planting.rowLabel ? rowIdByLabel.get(planting.rowLabel) ?? null : null;
    if (planting.id) {
      await tx.update(farmPlantings).set({
        variety: planting.variety,
        plantCount: planting.plantCount,
        rowId,
      }).where(and(eq(farmPlantings.id, planting.id), eq(farmPlantings.blockId, blockId)));
    } else {
      await tx.insert(farmPlantings).values({
        blockId,
        rowId,
        variety: planting.variety,
        plantCount: planting.plantCount,
      });
    }
  }

  const removedOn = todayInNewYork();
  for (const planting of existingPlantings) {
    if (keptPlantingIds.has(planting.id) || dayText(planting.removedOn)) continue;
    await tx.update(farmPlantings).set({ removedOn }).where(and(eq(farmPlantings.id, planting.id), eq(farmPlantings.blockId, blockId)));
  }

  for (const row of existingRows) {
    if (keptRowIds.has(row.id)) continue;
    await tx.delete(farmRows).where(and(eq(farmRows.id, row.id), eq(farmRows.blockId, blockId)));
  }
}

async function applyBlock(tx: FarmDb, id: string | null, parsed: ParsedBlock, expectedMs: number | null): Promise<SaveResult> {
    let currentLocationId: string | null = null;
    if (id) {
      const [locked] = await tx.select().from(farmBlocks).where(eq(farmBlocks.id, id)).for("update");
      if (!locked) return { ok: false, status: 404, message: "Block not found." };
      const storedMs = epochMillis(locked.updatedAt);
      if (expectedMs === null || storedMs === null || storedMs !== expectedMs) {
        return { ok: false, status: 409, message: CONFLICT };
      }
      currentLocationId = locked.locationId;
    }
    if (!id || currentLocationId !== parsed.locationId) {
      const [location] = await tx.select({ id: farmLocations.id, active: farmLocations.active }).from(farmLocations)
        .where(eq(farmLocations.id, parsed.locationId))
        .for("update");
      if (!location) return { ok: false, status: 400, message: "Choose a location." };
      if (!location.active) return { ok: false, status: 400, message: "That location is retired. Choose an active location." };
    }

    const codeKey = parsed.code.toLowerCase();
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`farm-block-code:${codeKey}`}))`);
    const clashes = await tx.select({ id: farmBlocks.id }).from(farmBlocks)
      .where(sql`lower(${farmBlocks.code}) = ${codeKey}`)
      .for("update");
    if (clashes.some((row) => row.id !== id)) {
      return { ok: false, status: 400, message: "A block with this code already exists." };
    }

    const rowIds = parsed.rows.flatMap((row) => row.id ? [row.id] : []);
    const plantingIds = parsed.plantings.flatMap((planting) => planting.id ? [planting.id] : []);
    if (!id && (rowIds.length > 0 || plantingIds.length > 0)) {
      return { ok: false, status: 400, message: "A new block cannot include an existing row or variety." };
    }

    let existingRows: { id: string; rowLabel: string }[] = [];
    let existingPlantings: { id: string; removedOn: unknown }[] = [];
    if (id) {
      existingRows = await tx.select({ id: farmRows.id, rowLabel: farmRows.rowLabel }).from(farmRows).where(eq(farmRows.blockId, id));
      existingPlantings = await tx.select({
        id: farmPlantings.id,
        removedOn: farmPlantings.removedOn,
      }).from(farmPlantings).where(eq(farmPlantings.blockId, id));

      if (rowIds.length > 0) {
        const found = await tx.select({ id: farmRows.id, blockId: farmRows.blockId }).from(farmRows).where(inArray(farmRows.id, rowIds));
        const message = ownedMessage("row", found, rowIds, id);
        if (message) return { ok: false, status: 400, message };
      }
      if (plantingIds.length > 0) {
        const found = await tx.select({ id: farmPlantings.id, blockId: farmPlantings.blockId }).from(farmPlantings).where(inArray(farmPlantings.id, plantingIds));
        const message = ownedMessage("planting", found, plantingIds, id);
        if (message) return { ok: false, status: 400, message };
      }

      const keptRowIds = new Set(rowIds);
      const dropped = existingRows.filter((row) => !keptRowIds.has(row.id));
      if (dropped.length > 0) {
        const droppedIds = dropped.map((row) => row.id);
        const pointing = await tx.select({
          id: farmPlantings.id,
          blockId: farmPlantings.blockId,
          rowId: farmPlantings.rowId,
          variety: farmPlantings.variety,
          removedOn: farmPlantings.removedOn,
        }).from(farmPlantings).where(inArray(farmPlantings.rowId, droppedIds));
        const keptPlantingIds = new Set(plantingIds);
        const message = rowsKeptMessage(dropped, pointing, keptPlantingIds, id);
        if (message) return { ok: false, status: 400, message };
      }
    }

    const values = {
      code: parsed.code,
      name: parsed.name,
      crop: parsed.crop,
      boundary: parsed.boundary,
      mappedAcres: parsed.mappedAcres === null ? null : acresText(parsed.mappedAcres),
      acres: acresText(parsed.acres),
      rowSpacingFt: spacingText(parsed.rowSpacingFt),
      plantSpacingFt: spacingText(parsed.plantSpacingFt),
      plantedYear: parsed.plantedYear,
      openToPyo: parsed.openToPyo,
      notes: parsed.notes,
      locationId: parsed.locationId,
      updatedAt: new Date(),
    };

    const [saved] = id
      ? await tx.update(farmBlocks).set(values).where(eq(farmBlocks.id, id)).returning({ id: farmBlocks.id })
      : await tx.insert(farmBlocks).values(values).returning({ id: farmBlocks.id });
    if (!saved) return { ok: false, status: 404, message: "Block not found." };

    await syncChildren(tx, saved.id, parsed, existingRows, existingPlantings);
    const block = await readBlock(tx, saved.id);
    if (!block) return { ok: false, status: 404, message: "Block not found." };
    return { ok: true, block };
}

export async function createBlock(body: unknown): Promise<SaveResult> {
  const parsed = parseBlock(body);
  if (!parsed.ok) return { ok: false, status: 400, message: parsed.message };
  try {
    return await db.transaction((tx) => applyBlock(tx, null, parsed.value, null));
  } catch (error) {
    return uniqueOrThrow(error);
  }
}

export async function saveNewBlock(tx: FarmDb, body: unknown): Promise<SaveResult> {
  const parsed = parseBlock(body);
  if (!parsed.ok) return { ok: false, status: 400, message: parsed.message };
  return applyBlock(tx, null, parsed.value, null);
}

export async function updateBlock(id: string, body: unknown): Promise<SaveResult> {
  const parsed = parseBlock(body);
  if (!parsed.ok) return { ok: false, status: 400, message: parsed.message };
  const expected = expectedUpdatedAt(body);
  if (!expected.ok) return { ok: false, status: 400, message: expected.message };
  try {
    return await db.transaction((tx) => applyBlock(tx, id, parsed.value, expected.value));
  } catch (error) {
    return uniqueOrThrow(error);
  }
}

export async function retireBlock(id: string, body: unknown): Promise<SaveResult> {
  return setBlockActive(id, false, body);
}

export async function restoreBlock(id: string, body: unknown): Promise<SaveResult> {
  return setBlockActive(id, true, body);
}

async function setBlockActive(id: string, active: boolean, body: unknown): Promise<SaveResult> {
  const expected = expectedUpdatedAt(body);
  if (!expected.ok) return { ok: false, status: 400, message: expected.message };
  return db.transaction(async (tx) => {
    const [locked] = await tx.select().from(farmBlocks).where(eq(farmBlocks.id, id)).for("update");
    if (!locked) return { ok: false, status: 404, message: "Block not found." };
    const storedMs = epochMillis(locked.updatedAt);
    if (storedMs === null || storedMs !== expected.value) {
      return { ok: false, status: 409, message: CONFLICT };
    }
    if (active && locked.locationId) {
      const [location] = await tx.select({ id: farmLocations.id, active: farmLocations.active }).from(farmLocations)
        .where(eq(farmLocations.id, locked.locationId))
        .for("update");
      if (location && !location.active) {
        return { ok: false, status: 400, message: "This block's location is retired. Move on with a new block on an active location." };
      }
    }
    await tx.update(farmBlocks).set({ active, updatedAt: new Date() }).where(eq(farmBlocks.id, id));
    const block = await readBlock(tx, id);
    if (!block) return { ok: false, status: 404, message: "Block not found." };
    return { ok: true, block };
  });
}

function uniqueOrThrow(error: unknown): SaveResult {
  const value = error as { code?: string; constraint?: string; cause?: { code?: string; constraint?: string } };
  const code = value?.code || value?.cause?.code;
  const constraint = value?.constraint || value?.cause?.constraint;
  if (code === "23505" && constraint === "uq_farm_row") {
    return { ok: false, status: 400, message: "A row label is listed twice." };
  }
  if (code === "23505") return { ok: false, status: 400, message: "A block with this code already exists." };
  throw error;
}
