import { eq } from "drizzle-orm";
import { DOMParser } from "@xmldom/xmldom";
import { kml } from "@tmcw/togeojson";
import { unzipSync } from "fflate";
import type { Feature, FeatureCollection, Geometry, Position } from "geojson";
import { db } from "./db";
import { farmBlocks, farmLocations } from "@shared/schema";
import { saveNewBlock } from "./farming-blocks";
import {
  FARM_OUTLINE_ACRES,
  inspectPolygon,
  isBlockCrop,
  outsideLocationOutline,
  overlapsPolygon,
  polygonFromGeoJson,
  suggestLocationId,
  type PolygonGeometry,
} from "@shared/farm-block-geometry";

const MAX_SHAPES = 200;
const MAX_UNZIPPED = 20 * 1024 * 1024;

export type OutlineShape = {
  name: string;
  boundary: PolygonGeometry;
  acres: string;
  blockAcresOk: boolean;
  suggestedLocationId: string | null;
  overlaps: string[];
};

export type OutlinePreview = {
  shapes: OutlineShape[];
  skipped: { name: string; reason: string }[];
};

export type ImportedOutline = {
  kind: "block" | "location";
  name: string;
  boundary: unknown;
  locationId: string;
  code?: unknown;
  crop?: unknown;
};

class ImportError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function pair(position: Position): [number, number] | null {
  if (!Array.isArray(position) || position.length < 2) return null;
  const lng = position[0];
  const lat = position[1];
  if (typeof lng !== "number" || typeof lat !== "number") return null;
  return [lng, lat];
}

function ringWithoutHeight(ring: Position[]): [number, number][] | null {
  const points: [number, number][] = [];
  for (const position of ring) {
    const point = pair(position);
    if (!point) return null;
    points.push(point);
  }
  return points;
}

function polygonsOf(geometry: Geometry, name: string, shapes: { name: string; boundary: unknown }[], skipped: OutlinePreview["skipped"]) {
  if (geometry.type === "Polygon") {
    const rings = geometry.coordinates.map(ringWithoutHeight);
    if (rings.some((ring) => ring === null)) {
      skipped.push({ name, reason: "A point could not be read." });
      return;
    }
    shapes.push({ name, boundary: { type: "Polygon", coordinates: rings } });
    return;
  }
  if (geometry.type === "MultiPolygon") {
    geometry.coordinates.forEach((part, index) => {
      const label = geometry.coordinates.length > 1 ? `${name} (part ${index + 1})` : name;
      polygonsOf({ type: "Polygon", coordinates: part }, label, shapes, skipped);
    });
    return;
  }
  if (geometry.type === "GeometryCollection") {
    geometry.geometries.forEach((child) => polygonsOf(child, name, shapes, skipped));
    return;
  }
  skipped.push({ name, reason: "Only polygons are imported." });
}

function featureName(feature: Feature, index: number): string {
  const raw = feature.properties && typeof feature.properties === "object" ? (feature.properties as { name?: unknown }).name : null;
  if (typeof raw === "string" && raw.trim()) return raw.trim().slice(0, 200);
  return `Shape ${index + 1}`;
}

function shapesFromKml(text: string, skipped: OutlinePreview["skipped"]): { name: string; boundary: unknown }[] {
  if (/DOCTYPE/i.test(text) || /ENTITY/i.test(text)) {
    throw new ImportError(400, "This file was refused because it contains DOCTYPE or ENTITY.");
  }
  const document = new DOMParser({
    onError: () => undefined,
  }).parseFromString(text, "text/xml");
  let collection: FeatureCollection;
  try {
    collection = kml(document);
  } catch {
    throw new ImportError(400, "This file is not a KML file.");
  }
  const shapes: { name: string; boundary: unknown }[] = [];
  collection.features.forEach((feature, index) => {
    const name = featureName(feature, index);
    if (!feature.geometry) {
      skipped.push({ name, reason: "It has no polygon." });
      return;
    }
    polygonsOf(feature.geometry, name, shapes, skipped);
  });
  return shapes;
}

function kmlText(bytes: Uint8Array, skipped: OutlinePreview["skipped"]): { name: string; boundary: unknown }[] {
  return shapesFromKml(new TextDecoder("utf-8", { fatal: false }).decode(bytes), skipped);
}

export function readOutlineFile(filename: string, bytes: Buffer): OutlinePreview {
  const lower = filename.toLowerCase();
  const skipped: OutlinePreview["skipped"] = [];
  let raw: { name: string; boundary: unknown }[] = [];
  if (lower.endsWith(".kml")) {
    raw = kmlText(bytes, skipped);
  } else if (lower.endsWith(".kmz")) {
    let files: Record<string, Uint8Array>;
    let claimed = 0;
    try {
      files = unzipSync(new Uint8Array(bytes), {
        filter(file) {
          claimed += file.originalSize;
          return claimed <= MAX_UNZIPPED;
        },
      });
    } catch {
      throw new ImportError(400, "This KMZ file could not be opened.");
    }
    if (claimed > MAX_UNZIPPED) throw new ImportError(400, "The unzipped file is larger than 20 MB.");
    let unzipped = 0;
    const names = Object.keys(files).filter((name) => name.toLowerCase().endsWith(".kml") && !name.includes("__MACOSX"));
    if (names.length === 0) throw new ImportError(400, "The KMZ file has no KML.");
    for (const name of names) {
      unzipped += files[name].byteLength;
      if (unzipped > MAX_UNZIPPED) throw new ImportError(400, "The unzipped file is larger than 20 MB.");
    }
    for (const name of names) raw.push(...kmlText(files[name], skipped));
  } else {
    throw new ImportError(400, "Choose a .kml or .kmz file.");
  }
  if (raw.length > MAX_SHAPES) throw new ImportError(400, "A file can have at most 200 shapes.");
  return { shapes: raw.map((shape) => ({ name: shape.name, boundary: shape.boundary, acres: "", blockAcresOk: false, suggestedLocationId: null, overlaps: [] })), skipped };
}

export async function previewOutlines(filename: string, bytes: Buffer): Promise<OutlinePreview> {
  const parsed = readOutlineFile(filename, bytes);
  const locations = await db.select({
    id: farmLocations.id,
    active: farmLocations.active,
    centerLat: farmLocations.centerLat,
    centerLng: farmLocations.centerLng,
    boundary: farmLocations.boundary,
  }).from(farmLocations);
  const centers = locations.flatMap((location) => {
    if (!location.active || location.centerLat === null || location.centerLng === null) return [];
    return [{ id: location.id, centerLat: Number(location.centerLat), centerLng: Number(location.centerLng) }];
  });
  const blocks = await db.select({ code: farmBlocks.code, boundary: farmBlocks.boundary, active: farmBlocks.active }).from(farmBlocks);
  const activeOutlines = blocks.flatMap((block) => {
    if (!block.active) return [];
    const checked = inspectPolygon(block.boundary);
    return checked.ok ? [{ code: block.code, polygon: checked.polygon }] : [];
  });
  const shapes: OutlineShape[] = [];
  for (const shape of parsed.shapes) {
    const checked = inspectPolygon(polygonFromGeoJson(shape.boundary), FARM_OUTLINE_ACRES);
    if (!checked.ok) {
      parsed.skipped.push({ name: shape.name, reason: checked.message });
      continue;
    }
    shapes.push({
      name: shape.name,
      boundary: checked.polygon,
      acres: checked.mappedAcres.toFixed(3),
      blockAcresOk: checked.mappedAcres < 100,
      suggestedLocationId: suggestLocationId(checked.polygon, centers),
      overlaps: activeOutlines.filter((block) => overlapsPolygon(checked.polygon, block.polygon)).map((block) => block.code),
    });
  }
  return { shapes, skipped: parsed.skipped };
}

function shapeLabel(shape: ImportedOutline, index: number): string {
  const name = typeof shape.name === "string" && shape.name.trim() ? shape.name.trim() : `Shape ${index + 1}`;
  return name;
}

export async function importOutlines(body: unknown): Promise<{ ok: true; warnings: string[] } | { ok: false; status: number; message: string }> {
  if (typeof body !== "object" || body === null || !Array.isArray((body as { shapes?: unknown }).shapes)) {
    return { ok: false, status: 400, message: "The outlines could not be read." };
  }
  const shapes = (body as { shapes: unknown[] }).shapes;
  if (shapes.length === 0) return { ok: false, status: 400, message: "Choose at least one outline." };
  if (shapes.length > MAX_SHAPES) return { ok: false, status: 400, message: "At most 200 outlines can be imported at once." };
  const warnings: string[] = [];
  try {
    await db.transaction(async (tx) => {
      const locations = await tx.select().from(farmLocations).for("update");
      const locationById = new Map(locations.map((location) => [location.id, location]));
      const existing = await tx.select({ id: farmBlocks.id, code: farmBlocks.code, boundary: farmBlocks.boundary, active: farmBlocks.active }).from(farmBlocks);
      const activePolygons = existing.flatMap((block) => {
        if (!block.active) return [];
        const checked = inspectPolygon(block.boundary);
        return checked.ok ? [{ code: block.code, polygon: checked.polygon }] : [];
      });
      const seenLocation = new Set<string>();
      const prepared: { label: string; kind: "block" | "location"; locationId: string; polygon: PolygonGeometry; acres: number; code?: string; crop?: string; name: string }[] = [];
      shapes.forEach((value, index) => {
        if (typeof value !== "object" || value === null) throw new ImportError(400, `Shape ${index + 1} could not be read.`);
        const shape = value as ImportedOutline;
        const label = shapeLabel(shape, index);
        if (shape.kind !== "block" && shape.kind !== "location") throw new ImportError(400, `${label}: choose a farm outline or a block.`);
        if (typeof shape.locationId !== "string" || !shape.locationId.trim()) throw new ImportError(400, `${label}: choose a location.`);
        const location = locationById.get(shape.locationId);
        if (!location) throw new ImportError(400, `${label}: choose a location.`);
        if (!location.active) throw new ImportError(400, `${label}: that location is retired.`);
        const maxAcres = shape.kind === "location" ? FARM_OUTLINE_ACRES : 100;
        const checked = inspectPolygon(polygonFromGeoJson(shape.boundary), maxAcres);
        if (!checked.ok) throw new ImportError(400, `${label}: ${checked.message}`);
        if (shape.kind === "location") {
          if (seenLocation.has(location.id)) throw new ImportError(400, `${label}: a location can have only one outline.`);
          seenLocation.add(location.id);
        }
        const overlaps = activePolygons.filter((block) => overlapsPolygon(checked.polygon, block.polygon)).map((block) => block.code);
        if (overlaps.length > 0) warnings.push(`${label} overlaps ${overlaps.join(", ")}.`);
        let code: string | undefined;
        let crop: string | undefined;
        if (shape.kind === "block") {
          if (typeof shape.code !== "string" || !shape.code.trim()) throw new ImportError(400, `${label}: enter a block code.`);
          if (typeof shape.crop !== "string" || !isBlockCrop(shape.crop)) throw new ImportError(400, `${label}: choose a crop.`);
          code = shape.code.trim();
          crop = shape.crop;
          const locationOutline = inspectPolygon(location.boundary, FARM_OUTLINE_ACRES);
          if (locationOutline.ok && outsideLocationOutline(checked.polygon, locationOutline.polygon)) {
            warnings.push(`${label} is outside the ${location.name} outline.`);
          }
        }
        prepared.push({
          label,
          kind: shape.kind,
          locationId: location.id,
          polygon: checked.polygon,
          acres: checked.mappedAcres,
          code,
          crop,
          name: typeof shape.name === "string" && shape.name.trim() ? shape.name.trim() : label,
        });
        activePolygons.push({ code: code ?? label, polygon: checked.polygon });
      });
      for (const shape of prepared) {
        if (shape.kind === "location") {
          await tx.update(farmLocations).set({
            boundary: shape.polygon,
            mappedAcres: shape.acres.toFixed(3),
            updatedAt: new Date(),
          }).where(eq(farmLocations.id, shape.locationId));
          continue;
        }
        try {
          const saved = await saveNewBlock(tx, {
            code: shape.code,
            name: shape.name,
            crop: shape.crop,
            locationId: shape.locationId,
            boundary: shape.polygon,
            acres: shape.acres.toFixed(3),
            openToPyo: false,
            rows: [],
            plantings: [],
          });
          if (!saved.ok) throw new ImportError(saved.status, `${shape.label}: ${saved.message}`);
        } catch (error) {
          if (error instanceof ImportError) throw error;
          const value = error as { code?: string; cause?: { code?: string } };
          if ((value.code || value.cause?.code) === "23505") {
            throw new ImportError(400, `${shape.label}: a block with this code already exists. Nothing was saved.`);
          }
          throw error;
        }
      }
    });
    return { ok: true, warnings };
  } catch (error) {
    if (error instanceof ImportError) return { ok: false, status: error.status, message: error.message };
    const value = error as { code?: string; constraint?: string; cause?: { code?: string; constraint?: string } };
    const code = value?.code || value?.cause?.code;
    if (code === "23505") return { ok: false, status: 400, message: "Nothing was saved because a block code is already used." };
    throw error;
  }
}

export function importFailure(error: unknown): { status: number; message: string } | null {
  if (error instanceof ImportError) return { status: error.status, message: error.message };
  return null;
}
