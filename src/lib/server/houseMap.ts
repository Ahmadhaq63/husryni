import "server-only";
import { getDb } from "../db";
import { buildingsFromGeoJson, buildingsFromOverpass, pickBuilding, toLocal, type Building, type HouseMap } from "../houseMap";
import type { Inspection } from "../types";
import { placeOf } from "./place";

/**
 * Asks open map services about one house, once; the answer is kept in the database. Only the building's public
 * coordinates and land number are sent, never who asked or why. A slow or missing service never blocks a page
 * for long: the map is then left out and tried again later. HOUSE_MAP=off turns the lookups off.
 */
/** For the whole lookup, whatever it asks. */
const DEADLINE_MS = 5000;
const TIMEOUT_MS = 3500;
const RETRY_MS = 10 * 60_000;
const RADIUS = 70;

const HMS = "https://gis.fasteignaskra.is/geoserver/wfs";
const LUKR = "https://lukrgatt.reykjavik.is/server/rest/services/OpinGognHus/Husflakar/MapServer/0/query";
const OVERPASS = "https://overpass-api.de/api/interpreter";

export const CREDIT = {
  hms: "Lóðamörk: HMS, Landeignaskrá",
  lukr: "Húsflákar: ©Reykjavíkurborg - LUKR",
  osm: "© OpenStreetMap contributors (ODbL)",
};

async function getJson(url: string, until: number, init?: RequestInit): Promise<unknown> {
  const res = await fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(Math.max(1, Math.min(TIMEOUT_MS, until - Date.now()))), headers: { Accept: "application/json", "User-Agent": "husryni-house-map/1.0", ...init?.headers } });
  if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`);
  const text = await res.text();
  if (text.length > 3_000_000) throw new Error(`${new URL(url).host} sent too much`);
  const data = JSON.parse(text) as { error?: unknown; remark?: unknown; features?: unknown; elements?: unknown } | null;
  // Both kinds of service also report their own failures with status 200: that is no answer, not an empty map.
  const failed = !data || data.error || (typeof data.remark === "string" && /error/i.test(data.remark)) || !(Array.isArray(data.features) || Array.isArray(data.elements));
  if (failed) throw new Error(`${new URL(url).host} answered with an error`);
  return data;
}

type Project = ReturnType<typeof toLocal>;

async function parcel(landnr: number, project: Project, until: number): Promise<Building[]> {
  const q = new URLSearchParams({
    service: "WFS",
    version: "2.0.0",
    request: "GetFeature",
    typeNames: "public:Landeignaskra",
    outputFormat: "application/json",
    srsName: "EPSG:4326",
    count: "2",
    cql_filter: `LANDEIGN_NR=${Math.trunc(landnr)}`,
  });
  return buildingsFromGeoJson(await getJson(`${HMS}?${q}`, until), project);
}

/** Reykjavík's own footprints: the most detailed, but only inside the city. */
async function cityBuildings(lat: number, lon: number, project: Project, until: number): Promise<Building[]> {
  const q = new URLSearchParams({
    geometry: `${lon},${lat}`,
    geometryType: "esriGeometryPoint",
    inSR: "4326",
    spatialRel: "esriSpatialRelIntersects",
    distance: String(RADIUS),
    units: "esriSRUnit_Meter",
    outFields: "LANDNR",
    outSR: "4326",
    f: "geojson",
  });
  return buildingsFromGeoJson(await getJson(`${LUKR}?${q}`, until), project);
}

/** Everywhere else. A shared volunteer service: asked once per house and only when the city has nothing. */
async function osmBuildings(lat: number, lon: number, project: Project, until: number): Promise<Building[]> {
  const body = new URLSearchParams({ data: `[out:json][timeout:4];way(around:${RADIUS},${lat},${lon})[building];out geom ${100};` });
  return buildingsFromOverpass(await getJson(OVERPASS, until, { method: "POST", body }), project);
}

async function lookUp(lat: number, lon: number, landnr: number | null, city: boolean): Promise<{ map: HouseMap; complete: boolean }> {
  const project = toLocal(lat, lon);
  const until = Date.now() + DEADLINE_MS;
  let complete = true;
  const safe = async (what: string, p: Promise<Building[]>) => {
    try {
      return await p;
    } catch (e) {
      complete = false;
      console.warn(`[house map] ${what} failed: ${e instanceof Error ? e.message : e}`);
      return [];
    }
  };
  const [plot, own] = await Promise.all([landnr ? safe("parcel", parcel(landnr, project, until)) : [], city ? safe("city buildings", cityBuildings(lat, lon, project, until)) : []]);
  let buildings = own;
  let credit = CREDIT.lukr;
  if (pickBuilding(own) < 0) {
    const osm = await safe("OpenStreetMap", osmBuildings(lat, lon, project, until));
    if (osm.length) {
      buildings = osm;
      credit = CREDIT.osm;
    }
  }
  const i = pickBuilding(buildings);
  return {
    complete,
    map: {
      lat,
      lon,
      outline: i >= 0 ? { rings: buildings[i].rings, credit } : null,
      others: buildings.filter((_, k) => k !== i).map((b) => b.rings[0]),
      parcel: plot.map((p) => p.rings[0]),
      credits: [...(plot.length ? [CREDIT.hms] : []), ...(buildings.length ? [credit] : [])],
    },
  };
}

const shared = globalThis as unknown as { __husryniMaps?: { running: Map<string, Promise<HouseMap | null>>; failed: Map<string, number> } };
const state = (shared.__husryniMaps ??= { running: new Map(), failed: new Map() });

/** The house's map, from the database or looked up now; null when the address isn't in the register or nothing was found. */
export async function houseMap(i: Pick<Inspection, "heinum" | "address" | "postalCode">): Promise<HouseMap | null> {
  if (process.env.HOUSE_MAP === "off") return null;
  const place = placeOf(i);
  if (!place) return null;
  const key = `${place.lat.toFixed(6)},${place.lon.toFixed(6)}`;
  const row = getDb().prepare("SELECT json, complete FROM house_maps WHERE place = ?").get(key) as { json: string; complete: number } | undefined;
  const kept = row ? useful(JSON.parse(row.json) as HouseMap) : null;
  if (row?.complete) return kept;
  if (kept) {
    // Part of it is known: show that, and ask again in the background.
    if (Date.now() - (state.failed.get(key) ?? 0) >= RETRY_MS && !state.running.has(key)) void ask(key, place, i.postalCode);
    return kept;
  }
  if (Date.now() - (state.failed.get(key) ?? 0) < RETRY_MS) return null;
  return state.running.get(key) ?? ask(key, place, i.postalCode);
}

function ask(key: string, place: { lat: number; lon: number; landnr: number | null }, postalCode: string): Promise<HouseMap | null> {
  const pc = Number(postalCode);
  const p = lookUp(place.lat, place.lon, place.landnr, pc >= 101 && pc <= 162)
    .then(({ map, complete }) => {
      if (complete || useful(map)) getDb().prepare("INSERT OR REPLACE INTO house_maps (place, json, complete, fetched_at) VALUES (?, ?, ?, ?)").run(key, JSON.stringify(map), complete ? 1 : 0, new Date().toISOString());
      if (!complete) {
        if (state.failed.size > 1000) state.failed.clear();
        state.failed.set(key, Date.now());
      }
      return useful(map);
    })
    .catch((e) => {
      console.error("[house map]", e);
      return null;
    })
    .finally(() => state.running.delete(key));
  state.running.set(key, p);
  return p;
}

/** For a page that can do without: what is known within a moment. The lookup carries on for the next visit. */
export const houseMapSoon = (i: Parameters<typeof houseMap>[0], ms = 1500): Promise<HouseMap | null> =>
  Promise.race([houseMap(i), new Promise<null>((done) => setTimeout(() => done(null), ms))]);

const useful = (m: HouseMap) => (m.outline || m.parcel.length ? m : null);
