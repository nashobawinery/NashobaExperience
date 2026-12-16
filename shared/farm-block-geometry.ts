import { area } from "@turf/area";
import booleanContains from "@turf/boolean-contains";
import { intersect } from "@turf/intersect";
import { kinks } from "@turf/kinks";

export const BLOCK_CROPS = ["apple", "grape", "peach", "pear", "plum", "cherry", "blueberry", "strawberry", "raspberry", "blackberry", "nectarine", "apricot", "currant", "gooseberry", "elderberry", "quince", "other"] as const;
export type BlockCrop = (typeof BLOCK_CROPS)[number];

const SQUARE_METERS_PER_ACRE = 4046.8564224;
const MAX_ACRES = 100;
export const FARM_OUTLINE_ACRES = 1000;
export const FAR_OUTLINE_MILES = 5;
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

export function inspectPolygon(value: unknown, maxAcres = MAX_ACRES): PolygonCheck {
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
  if (mappedAcres >= maxAcres) {
    const kind = maxAcres === MAX_ACRES ? "A block must be under 100 acres." : "A farm outline must be under 1,000 acres.";
    return { ok: false, message: `The outline is ${mappedAcres.toFixed(3)} acres. ${kind}` };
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

function toRadians(value: number): number {
  return (value * Math.PI) / 180;
}

export function milesBetween(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const start = toRadians(lat1);
  const end = toRadians(lat2);
  const chord = Math.sin(dLat / 2) ** 2 + Math.cos(start) * Math.cos(end) * Math.sin(dLng / 2) ** 2;
  return 3958.7613 * 2 * Math.asin(Math.min(1, Math.sqrt(chord)));
}

export function outlineMilesFrom(polygon: PolygonGeometry, lat: number, lng: number): number {
  let farthest = 0;
  for (const [pointLng, pointLat] of polygon.coordinates[0] ?? []) {
    farthest = Math.max(farthest, milesBetween(lat, lng, pointLat, pointLng));
  }
  return farthest;
}

export function squareOutline(lat: number, lng: number, acres = 40): PolygonGeometry {
  const halfLat = 0.001807 * Math.sqrt(acres / 40);
  const halfLng = halfLat / Math.cos(toRadians(lat));
  const round = (value: number) => Math.round(value * 1e6) / 1e6;
  const ring: LngLat[] = [
    [round(lng - halfLng), round(lat - halfLat)],
    [round(lng + halfLng), round(lat - halfLat)],
    [round(lng + halfLng), round(lat + halfLat)],
    [round(lng - halfLng), round(lat + halfLat)],
    [round(lng - halfLng), round(lat - halfLat)],
  ];
  return { type: "Polygon", coordinates: [ring] };
}

export function outsideLocationOutline(block: PolygonGeometry, location: PolygonGeometry): boolean {
  try {
    return !booleanContains(location, block);
  } catch {
    return true;
  }
}

const MIN_OVERLAP_ACRES = 0.01;

export function overlapsPolygon(left: PolygonGeometry, right: PolygonGeometry): boolean {
  try {
    const shared = intersect({
      type: "FeatureCollection",
      features: [
        { type: "Feature", properties: {}, geometry: left },
        { type: "Feature", properties: {}, geometry: right },
      ],
    });
    if (!shared) return false;
    return area(shared) / SQUARE_METERS_PER_ACRE > MIN_OVERLAP_ACRES;
  } catch {
    return false;
  }
}

export function suggestLocationId(
  polygon: PolygonGeometry,
  locations: { id: string; centerLat: number; centerLng: number }[],
): string | null {
  const ring = polygon.coordinates[0] ?? [];
  if (ring.length === 0 || locations.length === 0) return null;
  let lat = 0;
  let lng = 0;
  const points = ring.length > 1 ? ring.slice(0, -1) : ring;
  for (const [pointLng, pointLat] of points) {
    lng += pointLng;
    lat += pointLat;
  }
  lat /= points.length;
  lng /= points.length;
  const ranked = locations
    .map((location) => ({ id: location.id, miles: milesBetween(lat, lng, location.centerLat, location.centerLng) }))
    .sort((a, b) => a.miles - b.miles);
  if (ranked.length === 1) return ranked[0].id;
  if (ranked[1].miles - ranked[0].miles >= 1) return ranked[0].id;
  return null;
}
