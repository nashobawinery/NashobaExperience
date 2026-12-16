import { eq, sql } from "drizzle-orm";
import { db } from "./db";
import {
  farmBlocks,
  farmLocations,
  farmSprays,
  platformAuditLog,
  platformModules,
  platformUsers,
} from "@shared/schema";
import {
  FARM_OUTLINE_ACRES,
  inspectPolygon,
  polygonFromGeoJson,
  type PolygonGeometry,
} from "@shared/farm-block-geometry";

const CONFLICT = "Someone else changed this location. Reload it before saving.";
const REPLACE_MAIN = "Replace the main farm instead of retiring it.";

type FarmDb = Pick<typeof db, "select" | "insert" | "update" | "delete" | "execute">;

export type LocationActor = {
  userId: string | null;
  ipAddress: string | null;
  userAgent: string | null;
};

export type LocationRecord = {
  id: string;
  name: string;
  address: string | null;
  town: string | null;
  state: string | null;
  zip: string | null;
  centerLat: string | null;
  centerLng: string | null;
  mapZoom: number | null;
  postingLocation: string | null;
  sortOrder: number;
  boundary: PolygonGeometry | null;
  mappedAcres: string | null;
  isSample: boolean;
  isBase: boolean;
  replacedById: string | null;
  active: boolean;
  notes: string | null;
  updatedAt: string;
  blockCount: number;
  activeBlockCount: number;
  activeBlockAcres: string;
};

export type LocationList = {
  locations: LocationRecord[];
  practiceSprayCount: number;
};

type LocationResult = { ok: true; location: LocationRecord; list: LocationList } | { ok: false; status: number; message: string };
type ListResult = { ok: true; list: LocationList } | { ok: false; status: number; message: string };

class LocationError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function fail(status: number, message: string): { ok: false; status: number; message: string } {
  return { ok: false, status, message };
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
  if (typeof value === "number" && Number.isFinite(value)) return Math.trunc(value);
  return null;
}

function isoTime(value: unknown): string {
  const ms = epochMillis(value);
  if (ms === null) throw new LocationError(500, "Location timestamp is missing.");
  return new Date(ms).toISOString();
}

function textValue(value: unknown, label: string, max: number, required: boolean): string | null {
  if (value === null || value === undefined || value === "") {
    if (required) throw new LocationError(400, `${label} is required.`);
    return null;
  }
  if (typeof value !== "string") throw new LocationError(400, `${label} must be text.`);
  const trimmed = value.trim();
  if (!trimmed) {
    if (required) throw new LocationError(400, `${label} is required.`);
    return null;
  }
  if (trimmed.length > max) throw new LocationError(400, `${label} is too long.`);
  return trimmed;
}

function stateValue(value: unknown): string | null {
  const text = textValue(value, "State", 2, false);
  if (!text) return null;
  if (!/^[A-Za-z]{2}$/.test(text)) throw new LocationError(400, "State must be two letters.");
  return text.toUpperCase();
}

function coordinate(value: unknown, label: string, min: number, max: number): string | null {
  if (value === null || value === undefined || value === "") return null;
  const raw = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  if (!Number.isFinite(raw) || raw < min || raw > max) {
    throw new LocationError(400, `${label} must be between ${min} and ${max}.`);
  }
  return raw.toFixed(6);
}

function zoomValue(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const raw = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  if (!Number.isInteger(raw) || raw < 1 || raw > 22) throw new LocationError(400, "Zoom must be a whole number from 1 to 22.");
  return raw;
}

function boundaryValue(value: unknown): { boundary: PolygonGeometry | null; mappedAcres: string | null } {
  if (value === null || value === undefined) return { boundary: null, mappedAcres: null };
  const checked = inspectPolygon(polygonFromGeoJson(value), FARM_OUTLINE_ACRES);
  if (!checked.ok) throw new LocationError(400, checked.message);
  return { boundary: checked.polygon, mappedAcres: checked.mappedAcres.toFixed(3) };
}

function asPolygon(value: unknown): PolygonGeometry | null {
  const checked = inspectPolygon(value, FARM_OUTLINE_ACRES);
  return checked.ok ? checked.polygon : null;
}

function present(body: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(body, key);
}

export function locationAddressLine(location: {
  address: string | null;
  town: string | null;
  state: string | null;
  zip: string | null;
}): string {
  return [location.address, location.town, location.state, location.zip]
    .map((part) => part?.trim() ?? "")
    .filter((part) => part.length > 0)
    .join(", ");
}

export function censusPoint(body: unknown): { lat: number; lng: number } | null {
  if (!body || typeof body !== "object" || !("result" in body)) return null;
  const matches = (body as { result?: { addressMatches?: unknown } }).result?.addressMatches;
  const first = Array.isArray(matches) ? matches[0] : null;
  if (!first || typeof first !== "object" || !("coordinates" in first)) return null;
  const coordinates = (first as { coordinates?: { x?: unknown; y?: unknown } }).coordinates;
  const lng = Number(coordinates?.x);
  const lat = Number(coordinates?.y);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return { lat, lng };
}

export async function addressPointForLocation(id: string): Promise<{ ok: true; lat: number; lng: number } | { ok: false; status: number; message: string }> {
  const [location] = await db.select({
    address: farmLocations.address,
    town: farmLocations.town,
    state: farmLocations.state,
    zip: farmLocations.zip,
  }).from(farmLocations).where(eq(farmLocations.id, id));
  if (!location) return { ok: false, status: 404, message: "That location was not found." };
  const line = locationAddressLine(location);
  if (!line) return { ok: false, status: 400, message: "This location has no address to open." };
  try {
    const url = `https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?address=${encodeURIComponent(line)}&benchmark=Public_AR_Current&format=json`;
    const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!response.ok) return { ok: false, status: 502, message: "This address could not be placed." };
    const point = censusPoint(await response.json());
    if (!point) return { ok: false, status: 404, message: "This address could not be placed." };
    return { ok: true, lat: point.lat, lng: point.lng };
  } catch (error) {
    const name = error instanceof Error ? error.name : "Error";
    console.error(`[Farming] address lookup failed: ${name}`);
    return { ok: false, status: 502, message: "This address could not be placed." };
  }
}

async function practiceCount(tx: FarmDb): Promise<number> {
  const [row] = await tx.select({ count: sql<number>`count(*)::int` }).from(farmSprays).where(eq(farmSprays.isPractice, true));
  return row?.count ?? 0;
}

async function readList(tx: FarmDb): Promise<LocationList> {
  const locations = await tx.select().from(farmLocations).orderBy(farmLocations.sortOrder, farmLocations.name);
  const blocks = await tx.select({
    locationId: farmBlocks.locationId,
    active: farmBlocks.active,
    acres: farmBlocks.acres,
  }).from(farmBlocks);
  const practiceSprayCount = await practiceCount(tx);
  return {
    practiceSprayCount,
    locations: locations.map((location) => {
      const owned = blocks.filter((block) => block.locationId === location.id);
      const active = owned.filter((block) => block.active);
      const acres = active.reduce((sum, block) => sum + Number(block.acres), 0);
      return {
        id: location.id,
        name: location.name,
        address: location.address,
        town: location.town,
        state: location.state,
        zip: location.zip,
        centerLat: location.centerLat,
        centerLng: location.centerLng,
        mapZoom: location.mapZoom,
        postingLocation: location.postingLocation,
        sortOrder: location.sortOrder,
        boundary: asPolygon(location.boundary),
        mappedAcres: location.mappedAcres,
        isSample: location.isSample,
        isBase: location.isBase,
        replacedById: location.replacedById,
        active: location.active,
        notes: location.notes,
        updatedAt: isoTime(location.updatedAt),
        blockCount: owned.length,
        activeBlockCount: active.length,
        activeBlockAcres: acres.toFixed(3),
      };
    }),
  };
}

function one(list: LocationList, id: string): LocationRecord {
  const location = list.locations.find((item) => item.id === id);
  if (!location) throw new LocationError(404, "Location not found.");
  return location;
}

function mapWriteError(error: unknown): { ok: false; status: number; message: string } | null {
  if (error instanceof LocationError) return fail(error.status, error.message);
  const value = error as { code?: string; constraint?: string; cause?: { code?: string; constraint?: string } };
  const code = value?.code || value?.cause?.code;
  const constraint = value?.constraint || value?.cause?.constraint;
  if (code === "23505" && constraint === "uq_farm_location_name") {
    return fail(400, "A location with this name already exists.");
  }
  if (code === "23505" && constraint === "uq_farm_location_one_base") {
    return fail(400, "Another location is already the main farm. Nothing was changed.");
  }
  return null;
}

async function finish(tx: FarmDb, id: string): Promise<{ location: LocationRecord; list: LocationList }> {
  const list = await readList(tx);
  return { location: one(list, id), list };
}

export async function listLocations(): Promise<ListResult> {
  try {
    return { ok: true, list: await readList(db) };
  } catch (error) {
    const mapped = mapWriteError(error);
    if (mapped) return mapped;
    throw error;
  }
}

type LocationFields = {
  name: string;
  address: string | null;
  town: string | null;
  state: string | null;
  zip: string | null;
  postingLocation: string | null;
  notes: string | null;
  centerLat: string | null;
  centerLng: string | null;
  mapZoom: number | null;
  boundary: PolygonGeometry | null;
  mappedAcres: string | null;
};

function readFields(body: Record<string, unknown>, fallback?: typeof farmLocations.$inferSelect): LocationFields {
  const name = present(body, "name") || !fallback
    ? textValue(body.name, "Name", 120, true)!
    : fallback.name;
  const address = present(body, "address") ? textValue(body.address, "Address", 200, false) : fallback?.address ?? null;
  const town = present(body, "town") ? textValue(body.town, "Town", 100, false) : fallback?.town ?? null;
  const state = present(body, "state") ? stateValue(body.state) : fallback?.state ?? null;
  const zip = present(body, "zip") ? textValue(body.zip, "ZIP", 10, false) : fallback?.zip ?? null;
  const postingLocation = present(body, "postingLocation")
    ? textValue(body.postingLocation, "Posting location", 500, false)
    : fallback?.postingLocation ?? null;
  const notes = present(body, "notes") ? textValue(body.notes, "Notes", 4000, false) : fallback?.notes ?? null;
  const centerLat = present(body, "centerLat") ? coordinate(body.centerLat, "Latitude", -90, 90) : fallback?.centerLat ?? null;
  const centerLng = present(body, "centerLng") ? coordinate(body.centerLng, "Longitude", -180, 180) : fallback?.centerLng ?? null;
  if ((centerLat === null) !== (centerLng === null)) {
    throw new LocationError(400, "Enter both the latitude and the longitude.");
  }
  const mapZoom = present(body, "mapZoom") ? zoomValue(body.mapZoom) : fallback?.mapZoom ?? null;
  const outline = present(body, "boundary")
    ? boundaryValue(body.boundary)
    : { boundary: (fallback?.boundary as PolygonGeometry | null) ?? null, mappedAcres: fallback?.mappedAcres ?? null };
  return { name, address, town, state, zip, postingLocation, notes, centerLat, centerLng, mapZoom, ...outline };
}

function expectedStamp(body: Record<string, unknown>): number {
  const ms = epochMillis(body.updatedAt);
  if (ms === null) throw new LocationError(400, "Reload this location before saving.");
  return ms;
}

async function lockLocation(tx: FarmDb, id: string) {
  const [locked] = await tx.select().from(farmLocations).where(eq(farmLocations.id, id)).for("update");
  if (!locked) throw new LocationError(404, "Location not found.");
  return locked;
}

function sameStamp(locked: { updatedAt: Date }, expected: number) {
  const stored = epochMillis(locked.updatedAt);
  if (stored === null || stored !== expected) throw new LocationError(409, CONFLICT);
}

export async function createLocation(body: unknown): Promise<LocationResult> {
  if (typeof body !== "object" || body === null) return fail(400, "The location could not be read.");
  try {
    return await db.transaction(async (tx) => {
      const input = body as Record<string, unknown>;
      if (input.isSample === true) throw new LocationError(400, "A second sample farm cannot be created.");
      const fields = readFields(input);
      const [created] = await tx.insert(farmLocations).values({
        ...fields,
        isSample: false,
        isBase: false,
        active: true,
      }).returning({ id: farmLocations.id });
      const saved = await finish(tx, created.id);
      return { ok: true as const, ...saved };
    });
  } catch (error) {
    const mapped = mapWriteError(error);
    if (mapped) return mapped;
    throw error;
  }
}

export async function updateLocation(id: string, body: unknown): Promise<LocationResult> {
  if (typeof body !== "object" || body === null) return fail(400, "The location could not be read.");
  try {
    return await db.transaction(async (tx) => {
      const input = body as Record<string, unknown>;
      if (input.isSample === true) throw new LocationError(400, "A real farm cannot be turned into a sample.");
      const locked = await lockLocation(tx, id);
      sameStamp(locked, expectedStamp(input));
      const fields = readFields(input, locked);
      await tx.update(farmLocations).set({ ...fields, updatedAt: new Date() }).where(eq(farmLocations.id, id));
      const saved = await finish(tx, id);
      return { ok: true as const, ...saved };
    });
  } catch (error) {
    const mapped = mapWriteError(error);
    if (mapped) return mapped;
    throw error;
  }
}

export async function retireLocation(id: string, body: unknown): Promise<LocationResult> {
  if (typeof body !== "object" || body === null) return fail(400, "The location could not be read.");
  try {
    return await db.transaction(async (tx) => {
      const locked = await lockLocation(tx, id);
      sameStamp(locked, expectedStamp(body as Record<string, unknown>));
      if (locked.isBase) throw new LocationError(400, REPLACE_MAIN);
      if (!locked.active) throw new LocationError(400, "This location is already retired.");
      const [activeBlock] = await tx.select({ id: farmBlocks.id }).from(farmBlocks)
        .where(sql`${farmBlocks.locationId} = ${id} AND ${farmBlocks.active}`);
      if (activeBlock) throw new LocationError(400, "This location still has active blocks. Retire those blocks first.");
      await tx.update(farmLocations).set({ active: false, updatedAt: new Date() }).where(eq(farmLocations.id, id));
      const saved = await finish(tx, id);
      return { ok: true as const, ...saved };
    });
  } catch (error) {
    const mapped = mapWriteError(error);
    if (mapped) return mapped;
    throw error;
  }
}

export function refuseLocationDelete(id: string, locations: { id: string; isBase: boolean }[]): { ok: false; status: number; message: string } {
  const location = locations.find((item) => item.id === id);
  if (location?.isBase) return fail(400, REPLACE_MAIN);
  return fail(400, "Locations are retired, not deleted.");
}

export async function makeBaseLocation(id: string, body: unknown): Promise<LocationResult> {
  if (typeof body !== "object" || body === null) return fail(400, "The location could not be read.");
  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM farm_locations FOR UPDATE`);
      const locked = await lockLocation(tx, id);
      sameStamp(locked, expectedStamp(body as Record<string, unknown>));
      if (locked.isSample) throw new LocationError(400, "Replace the sample farm instead of making it the main farm.");
      if (!locked.active) throw new LocationError(400, "A retired location cannot be the main farm.");
      if (locked.isBase) throw new LocationError(400, "This location is already the main farm.");
      const now = new Date();
      await tx.update(farmLocations).set({ isBase: false, updatedAt: now }).where(eq(farmLocations.isBase, true));
      await tx.update(farmLocations).set({ isBase: true, updatedAt: now }).where(eq(farmLocations.id, id));
      const saved = await finish(tx, id);
      return { ok: true as const, ...saved };
    });
  } catch (error) {
    const mapped = mapWriteError(error);
    if (mapped) return mapped;
    throw error;
  }
}

export async function replaceSampleFarm(id: string, body: unknown, actor: LocationActor): Promise<LocationResult> {
  if (typeof body !== "object" || body === null) return fail(400, "The location could not be read.");
  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM farm_locations FOR UPDATE`);
      const locked = await lockLocation(tx, id);
      const input = body as Record<string, unknown>;
      sameStamp(locked, expectedStamp(input));
      if (!locked.isSample || !locked.isBase) {
        throw new LocationError(400, "Only the sample farm can be replaced this way.");
      }
      const mode = input.mode === "keep" || input.mode === "fresh" ? input.mode : null;
      if (!mode) throw new LocationError(400, "Choose whether to keep the sample blocks or start fresh.");
      const fields = readFields({ ...input, name: input.name, boundary: input.boundary });
      if (!fields.boundary) throw new LocationError(400, "Draw or import an outline for the real farm.");
      if (!fields.centerLat || !fields.centerLng) {
        const [lng, lat] = fields.boundary.coordinates[0][0];
        fields.centerLat = lat.toFixed(6);
        fields.centerLng = lng.toFixed(6);
      }
      if (fields.mapZoom === null) fields.mapZoom = 16;
      const sprays = await practiceCount(tx);
      if (sprays > 0 && input.confirmPractice !== true) {
        const noun = sprays === 1 ? "practice spray" : "practice sprays";
        throw new LocationError(400, `There are ${sprays} ${noun}. They stay practice forever and never count. Confirm that none of them was a real spray.`);
      }
      const now = new Date();
      let savedId = locked.id;
      if (mode === "keep") {
        await tx.update(farmLocations).set({
          ...fields,
          isSample: false,
          isBase: true,
          active: true,
          updatedAt: now,
        }).where(eq(farmLocations.id, locked.id));
      } else {
        if (fields.name.toLowerCase() === locked.name.toLowerCase()) {
          throw new LocationError(400, "Choose a name that is different from the sample farm.");
        }
        await tx.update(farmLocations).set({ isBase: false, updatedAt: now }).where(eq(farmLocations.id, locked.id));
        const [created] = await tx.insert(farmLocations).values({
          ...fields,
          isSample: false,
          isBase: true,
          active: true,
        }).returning({ id: farmLocations.id });
        savedId = created.id;
        await tx.update(farmLocations).set({
          active: false,
          replacedById: created.id,
          updatedAt: now,
        }).where(eq(farmLocations.id, locked.id));
        const blocks = await tx.select({ id: farmBlocks.id, code: farmBlocks.code }).from(farmBlocks)
          .where(eq(farmBlocks.locationId, locked.id));
        for (const block of blocks) {
          const code = `SAMPLE-${block.id.slice(0, 8)}`;
          const key = code.toLowerCase();
          await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`farm-block-code:${key}`}))`);
          const [clash] = await tx.select({ id: farmBlocks.id }).from(farmBlocks)
            .where(sql`lower(${farmBlocks.code}) = ${key} AND ${farmBlocks.id} <> ${block.id}`);
          if (clash) {
            throw new LocationError(400, `Could not retire sample block ${block.code} because ${code} is already used. Nothing was changed.`);
          }
          await tx.update(farmBlocks).set({ active: false, code, updatedAt: now }).where(eq(farmBlocks.id, block.id));
        }
      }
      const [moduleRow] = await tx.select({ id: platformModules.id }).from(platformModules)
        .where(eq(platformModules.moduleKey, "farming"));
      let userId = actor.userId;
      if (userId) {
        const [person] = await tx.select({ id: platformUsers.id }).from(platformUsers).where(eq(platformUsers.id, userId));
        if (!person) userId = null;
      }
      await tx.insert(platformAuditLog).values({
        userId,
        moduleId: moduleRow?.id ?? null,
        action: "replace_sample_farm",
        entityType: "farm_locations",
        entityId: savedId,
        changes: {
          mode,
          sampleLocationId: locked.id,
          locationId: savedId,
          name: fields.name,
          practiceSprayCount: sprays,
        },
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
      });
      const saved = await finish(tx, savedId);
      return { ok: true as const, ...saved };
    });
  } catch (error) {
    const mapped = mapWriteError(error);
    if (mapped) return mapped;
    const value = error as { code?: string; constraint?: string; cause?: { code?: string; constraint?: string } };
    const code = value?.code || value?.cause?.code;
    if (code === "23505") return fail(400, "The sample farm was not changed because a name or block code is already used.");
    throw error;
  }
}
