import { area } from "@turf/area";
import { kinks } from "@turf/kinks";

export const BLOCK_CROPS = ["apple", "grape", "peach", "pear", "plum", "cherry", "blueberry", "other"] as const;
export type BlockCrop = (typeof BLOCK_CROPS)[number];

const SQUARE_METERS_PER_ACRE = 4046.8564224;
const MAX_ACRES = 100;
const MAX_POSITIONS = 5000;

export type LngLat = [number, number];

export type PolygonGeometry = {
  type: "Polygon";
  coordinates: LngLat[][];
};

export type LineGeometry = {
  type: "LineString";
  coordinates: LngLat[];
};

export type PolygonCheck =
  | { ok: true; polygon: PolygonGeometry; mappedAcres: number }
  | { ok: false; message: string };

export type LineCheck =
  | { ok: true; line: LineGeometry }
  | { ok: false; message: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function samePoint(a: LngLat, b: LngLat): boolean {
  return Math.abs(a[0] - b[0]) < 1e-10 && Math.abs(a[1] - b[1]) < 1e-10;
}

function readPosition(value: unknown): LngLat | null {
  if (!Array.isArray(value) || value.length < 2) return null;
  const lng = value[0];
  const lat = value[1];
  if (typeof lng !== "number" || typeof lat !== "number") return null;
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
  if (lng < -180 || lng > 180 || lat < -90 || lat > 90) return null;
  return [lng, lat];
}

function cleanRing(points: LngLat[]): LngLat[] {
  const ring: LngLat[] = [];
  for (const point of points) {
    const previous = ring[ring.length - 1];
    if (!previous || !samePoint(previous, point)) ring.push(point);
  }
  return ring;
}

function roundAcres(squareMeters: number): number {
  return Math.round((squareMeters / SQUARE_METERS_PER_ACRE) * 1000) / 1000;
}

export function isBlockCrop(value: string): value is BlockCrop {
  return (BLOCK_CROPS as readonly string[]).includes(value);
}

export function inspectPolygon(value: unknown): PolygonCheck {
  if (!isRecord(value) || value.type !== "Polygon" || !Array.isArray(value.coordinates) || value.coordinates.length === 0) {
    return { ok: false, message: "The outline must be a closed polygon." };
  }

  const rings: LngLat[][] = [];
  let positions = 0;
  for (const ringValue of value.coordinates) {
    if (!Array.isArray(ringValue)) return { ok: false, message: "The outline must be a closed polygon." };
    const points: LngLat[] = [];
    for (const position of ringValue) {
      const point = readPosition(position);
      if (!point) return { ok: false, message: "The outline has a point that is not a longitude and latitude." };
      points.push(point);
    }
    const ring = cleanRing(points);
    if (ring.length < 4 || !samePoint(ring[0], ring[ring.length - 1])) {
      return { ok: false, message: "The outline must be a closed shape." };
    }
    positions += ring.length;
    rings.push(ring);
  }
  if (positions > MAX_POSITIONS) return { ok: false, message: "The outline has too many points." };

  const polygon: PolygonGeometry = { type: "Polygon", coordinates: rings };
  if (kinks(polygon).features.length > 0) {
    return { ok: false, message: "The outline crosses itself. Draw it again without a crossing." };
  }

  const mappedAcres = roundAcres(area(polygon));
  if (!Number.isFinite(mappedAcres) || mappedAcres <= 0) {
    return { ok: false, message: "The outline is too small to map." };
  }
  if (mappedAcres >= MAX_ACRES) {
    return { ok: false, message: `The outline is ${mappedAcres.toFixed(3)} acres. A block must be under 100 acres.` };
  }
  return { ok: true, polygon, mappedAcres };
}

export function inspectLine(value: unknown): LineCheck {
  if (!isRecord(value) || value.type !== "LineString" || !Array.isArray(value.coordinates)) {
    return { ok: false, message: "A row line must be a line." };
  }
  const points: LngLat[] = [];
  for (const position of value.coordinates) {
    const point = readPosition(position);
    if (!point) return { ok: false, message: "A row line has a point that is not a longitude and latitude." };
    const previous = points[points.length - 1];
    if (!previous || !samePoint(previous, point)) points.push(point);
  }
  if (points.length < 2) return { ok: false, message: "A row line needs at least two points." };
  if (points.length > MAX_POSITIONS) return { ok: false, message: "A row line has too many points." };
  return { ok: true, line: { type: "LineString", coordinates: points } };
}

export function polygonFromGeoJson(value: unknown): unknown {
  if (!isRecord(value)) return value;
  if (value.type === "Feature" && isRecord(value.geometry)) return value.geometry;
  return value;
}

export function lineFromGeoJson(value: unknown): unknown {
  return polygonFromGeoJson(value);
}
