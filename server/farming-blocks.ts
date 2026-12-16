import { asc, eq } from "drizzle-orm";
import { db } from "./db";
import { farmBlocks, farmPlantings, farmRows } from "@shared/schema";
import {
  inspectLine,
  inspectPolygon,
  isBlockCrop,
  lineFromGeoJson,
  polygonFromGeoJson,
  type LineGeometry,
  type PolygonGeometry,
} from "@shared/farm-block-geometry";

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
  rows: BlockRowRecord[];
  plantings: BlockPlantingRecord[];
};

type ParsedRow = { rowLabel: string; line: LineGeometry | null };
type ParsedPlanting = { variety: string; plantCount: number | null; rowLabel: string | null };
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
  rows: ParsedRow[];
  plantings: ParsedPlanting[];
};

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
  if (typeof input.openToPyo !== "boolean") return fail("Pick-your-own must be yes or no.");

  if (!Array.isArray(input.rows)) return fail("Rows could not be read.");
  if (input.rows.length > 400) return fail("A block can have at most 400 rows.");
  const rows: ParsedRow[] = [];
  const seenRows = new Set<string>();
  for (const rowValue of input.rows) {
    if (typeof rowValue !== "object" || rowValue === null) return fail("A row could not be read.");
    const row = rowValue as Record<string, unknown>;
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
    rows.push({ rowLabel: label.value, line });
  }

  if (!Array.isArray(input.plantings)) return fail("Plantings could not be read.");
  if (input.plantings.length > 500) return fail("A block can have at most 500 plantings.");
  const plantings: ParsedPlanting[] = [];
  for (const plantingValue of input.plantings) {
    if (typeof plantingValue !== "object" || plantingValue === null) return fail("A planting could not be read.");
    const planting = plantingValue as Record<string, unknown>;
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

  return blocks.map((block) => {
    const blockRows = rowsByBlock.get(block.id) ?? [];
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
      rows: blockRows.map((row) => ({
        id: row.id,
        rowLabel: row.rowLabel,
        sortOrder: row.sortOrder,
        line: asLine(row.line),
        lengthFt: row.lengthFt,
      })),
      plantings: (plantingsByBlock.get(block.id) ?? []).map((planting) => ({
        id: planting.id,
        rowId: planting.rowId,
        rowLabel: planting.rowId ? labels.get(planting.rowId) ?? null : null,
        variety: planting.variety,
        plantCount: planting.plantCount,
      })),
    };
  });
}

async function writeBlock(id: string | null, parsed: ParsedBlock): Promise<BlockRecord> {
  return db.transaction(async (tx) => {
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
      updatedAt: new Date(),
    };

    const [saved] = id
      ? await tx.update(farmBlocks).set(values).where(eq(farmBlocks.id, id)).returning()
      : await tx.insert(farmBlocks).values(values).returning();
    if (!saved) throw new Error("Block not found.");

    await tx.delete(farmPlantings).where(eq(farmPlantings.blockId, saved.id));
    await tx.delete(farmRows).where(eq(farmRows.blockId, saved.id));

    const savedRows: BlockRowRecord[] = [];
    for (let index = 0; index < parsed.rows.length; index += 1) {
      const row = parsed.rows[index];
      const [inserted] = await tx.insert(farmRows).values({
        blockId: saved.id,
        rowLabel: row.rowLabel,
        sortOrder: index,
        line: row.line,
        lengthFt: null,
      }).returning();
      savedRows.push({
        id: inserted.id,
        rowLabel: inserted.rowLabel,
        sortOrder: inserted.sortOrder,
        line: row.line,
        lengthFt: null,
      });
    }

    const rowIds = new Map(savedRows.map((row) => [row.rowLabel, row.id]));
    const savedPlantings: BlockPlantingRecord[] = [];
    for (const planting of parsed.plantings) {
      const rowId = planting.rowLabel ? rowIds.get(planting.rowLabel) ?? null : null;
      const [inserted] = await tx.insert(farmPlantings).values({
        blockId: saved.id,
        rowId,
        variety: planting.variety,
        plantCount: planting.plantCount,
      }).returning();
      savedPlantings.push({
        id: inserted.id,
        rowId: inserted.rowId,
        rowLabel: planting.rowLabel,
        variety: inserted.variety,
        plantCount: inserted.plantCount,
      });
    }

    return {
      id: saved.id,
      code: saved.code,
      name: saved.name,
      crop: saved.crop,
      boundary: parsed.boundary,
      mappedAcres: saved.mappedAcres,
      acres: saved.acres,
      rowSpacingFt: saved.rowSpacingFt,
      plantSpacingFt: saved.plantSpacingFt,
      plantedYear: saved.plantedYear,
      openToPyo: saved.openToPyo,
      active: saved.active,
      notes: saved.notes,
      rows: savedRows,
      plantings: savedPlantings,
    };
  });
}

export async function createBlock(body: unknown): Promise<{ ok: true; block: BlockRecord } | { ok: false; status: number; message: string }> {
  const parsed = parseBlock(body);
  if (!parsed.ok) return { ok: false, status: 400, message: parsed.message };
  const [existing] = await db.select({ id: farmBlocks.id }).from(farmBlocks).where(eq(farmBlocks.code, parsed.value.code));
  if (existing) return { ok: false, status: 400, message: "A block with this code already exists." };
  try {
    return { ok: true, block: await writeBlock(null, parsed.value) };
  } catch (error) {
    if (pgCode(error) === "23505") return { ok: false, status: 400, message: "A block with this code already exists." };
    throw error;
  }
}

export async function updateBlock(id: string, body: unknown): Promise<{ ok: true; block: BlockRecord } | { ok: false; status: number; message: string }> {
  const [current] = await db.select({ id: farmBlocks.id }).from(farmBlocks).where(eq(farmBlocks.id, id));
  if (!current) return { ok: false, status: 404, message: "Block not found." };
  const parsed = parseBlock(body);
  if (!parsed.ok) return { ok: false, status: 400, message: parsed.message };
  const [existing] = await db.select({ id: farmBlocks.id }).from(farmBlocks).where(eq(farmBlocks.code, parsed.value.code));
  if (existing && existing.id !== id) return { ok: false, status: 400, message: "A block with this code already exists." };
  try {
    return { ok: true, block: await writeBlock(id, parsed.value) };
  } catch (error) {
    if (pgCode(error) === "23505") return { ok: false, status: 400, message: "A block with this code already exists." };
    throw error;
  }
}

export async function retireBlock(id: string): Promise<{ ok: true; block: BlockRecord } | { ok: false; status: number; message: string }> {
  const [updated] = await db.update(farmBlocks).set({
    active: false,
    updatedAt: new Date(),
  }).where(eq(farmBlocks.id, id)).returning({ id: farmBlocks.id });
  if (!updated) return { ok: false, status: 404, message: "Block not found." };
  const blocks = await listBlocks();
  const block = blocks.find((item) => item.id === id);
  if (!block) return { ok: false, status: 404, message: "Block not found." };
  return { ok: true, block };
}

function pgCode(error: unknown): string | undefined {
  const value = error as { code?: string; cause?: { code?: string } };
  return value?.code || value?.cause?.code;
}
