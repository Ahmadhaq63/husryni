/**
 * The house on a map, drawn from open vector data: its plot, its footprint and the buildings around it.
 * Pure module: geometry and parsing, shared by the server lookup (src/lib/server/houseMap.ts), the card and tests.
 */

/** Metres from the house's address point: x to the east, y to the north. */
export type XY = [number, number];
export type Ring = XY[];

/** The building's footprint in metres, with the credit line its licence asks for. */
export interface HouseOutline {
  rings: Ring[];
  credit: string;
}

export interface HouseMap {
  lat: number;
  lon: number;
  outline: HouseOutline | null;
  /** Buildings around it. */
  others: Ring[];
  /** The plot's boundary. */
  parcel: Ring[];
  credits: string[];
}

export interface Building {
  rings: Ring[];
}

const rad = (d: number) => (d * Math.PI) / 180;

/** Degrees → local metres. Over a few hundred metres the error is millimetres. */
export function toLocal(lat0: number, lon0: number) {
  const f = rad(lat0);
  const perLat = 111132.92 - 559.82 * Math.cos(2 * f) + 1.175 * Math.cos(4 * f);
  const perLon = 111412.84 * Math.cos(f) - 93.5 * Math.cos(3 * f) + 0.118 * Math.cos(5 * f);
  return (lon: number, lat: number): XY => [Math.round((lon - lon0) * perLon * 100) / 100, Math.round((lat - lat0) * perLat * 100) / 100];
}

const MAX_FEATURES = 120;
const MAX_VERTICES = 2000;

/** Polygons and multipolygons of a GeoJSON answer as rings in local metres. Anything malformed is skipped. */
export function buildingsFromGeoJson(data: unknown, project: (lon: number, lat: number) => XY): Building[] {
  const features = (data as { features?: unknown })?.features;
  if (!Array.isArray(features)) return [];
  const out: Building[] = [];
  for (const f of features.slice(0, MAX_FEATURES)) {
    const g = (f as { geometry?: { type?: string; coordinates?: unknown } } | null)?.geometry;
    const polygons = g?.type === "Polygon" ? [g.coordinates] : g?.type === "MultiPolygon" ? g.coordinates : null;
    if (!Array.isArray(polygons)) continue;
    for (const p of polygons) {
      if (!Array.isArray(p)) continue;
      const rings = p.map((r) => ring(r, project)).filter((r): r is Ring => !!r);
      if (rings.length) out.push({ rings });
    }
  }
  return out;
}

function ring(coords: unknown, project: (lon: number, lat: number) => XY): Ring | null {
  if (!Array.isArray(coords) || coords.length < 4 || coords.length > MAX_VERTICES) return null;
  const pts: Ring = [];
  for (const c of coords) {
    if (!Array.isArray(c) || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) return null;
    pts.push(project(c[0], c[1]));
  }
  return pts;
}

/** Overpass `out geom` ways as buildings. */
export function buildingsFromOverpass(data: unknown, project: (lon: number, lat: number) => XY): Building[] {
  const elements = (data as { elements?: unknown })?.elements;
  if (!Array.isArray(elements)) return [];
  return elements.slice(0, MAX_FEATURES).flatMap((e: { geometry?: { lat: number; lon: number }[] } | null) => {
    const r = Array.isArray(e?.geometry) ? ring(e.geometry.map((g) => [g?.lon, g?.lat]), project) : null;
    return r ? [{ rings: [r] }] : [];
  });
}

export function inside([x, y]: XY, r: Ring): boolean {
  let hit = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i];
    const [xj, yj] = r[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

export function distance([x, y]: XY, r: Ring): number {
  let best = Infinity;
  for (let i = 0; i < r.length - 1; i++) {
    const [ax, ay] = r[i];
    const dx = r[i + 1][0] - ax;
    const dy = r[i + 1][1] - ay;
    const len = dx * dx + dy * dy;
    const k = len ? Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / len)) : 0;
    best = Math.min(best, Math.hypot(x - ax - k * dx, y - ay - k * dy));
  }
  return best;
}

/**
 * The building the address point is in, or the nearest within 15 m. Farther away it could be a neighbour's
 * house, so there is no answer then. (Several houses can share a land number, so that alone can't decide.)
 */
export function pickBuilding(buildings: Building[], at: XY = [0, 0], reach = 15): number {
  const within = buildings.findIndex((b) => inside(at, b.rings[0]));
  if (within >= 0) return within;
  let best = -1;
  let bestDistance = reach;
  buildings.forEach((b, i) => {
    const d = distance(at, b.rings[0]);
    if (d <= bestDistance) {
      best = i;
      bestDistance = d;
    }
  });
  return best;
}

/** Footprint area in m², holes taken out. */
export function footprintArea(rings: Ring[]): number {
  const area = (r: Ring) => Math.abs(r.reduce((n, [x, y], i) => n + x * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * y, 0)) / 2;
  return rings.length ? Math.max(0, area(rings[0]) - rings.slice(1).reduce((n, r) => n + area(r), 0)) : 0;
}
