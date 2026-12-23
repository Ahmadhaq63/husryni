import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { buildAddressIndex, findPlace } from "@/lib/addressIndex";
import { buildingsFromGeoJson, buildingsFromOverpass, footprintArea, pickBuilding, toLocal, type Building } from "@/lib/houseMap";
import { floorPlanLink } from "@/lib/municipal";

const box = (x: number, y: number, s = 10): Building => ({ rings: [[[x, y], [x + s, y], [x + s, y + s], [x, y + s], [x, y]]] });

describe("house map", () => {
  it("turns degrees into metres", () => {
    const p = toLocal(64.1, -21.8);
    const [x, y] = p(-21.8 + 0.001, 64.1 + 0.001);
    expect(x).toBeGreaterThan(48);
    expect(x).toBeLessThan(49.5);
    expect(y).toBeGreaterThan(111);
    expect(y).toBeLessThan(112);
  });
  it("picks the building around the address, else a near one, never a distant neighbour", () => {
    expect(pickBuilding([box(30, 30), box(-5, -5)])).toBe(1);
    expect(pickBuilding([box(30, 30), box(8, 0)])).toBe(1);
    expect(pickBuilding([box(30, 30)])).toBe(-1);
    expect(pickBuilding([])).toBe(-1);
    expect(footprintArea(box(0, 0).rings)).toBe(100);
    expect(footprintArea([box(0, 0).rings[0], box(2, 2, 2).rings[0]])).toBe(96);
  });
  it("reads both services and survives nonsense", () => {
    const id = (a: number, b: number): [number, number] => [a, b];
    const sq = [[0, 0], [1, 0], [1, 1], [0, 0]];
    expect(buildingsFromGeoJson({ features: [{ geometry: { type: "Polygon", coordinates: [sq] } }, { geometry: { type: "MultiPolygon", coordinates: [[sq], [sq]] } }] }, id)).toHaveLength(3);
    expect(buildingsFromOverpass({ elements: [{ geometry: sq.map(([lon, lat]) => ({ lon, lat })) }] }, id)).toHaveLength(1);
    for (const bad of [null, {}, { features: "x" }, { features: [null, { geometry: null }, { geometry: { type: "Polygon", coordinates: [[["a", 1], [1, 2], [2, 3], [1, 1]]] } }] }]) {
      expect(buildingsFromGeoJson(bad, id)).toEqual([]);
    }
    expect(buildingsFromOverpass({ elements: [null, {}] }, id)).toEqual([]);
  });
});

describe("finding the house in the register", () => {
  const db = new Database(":memory:");
  const row = (HUSNR: string, HEINUM: string, LANDNR: string, N: string) => ({ HEITI_NF: "Prufusel", HUSNR, BOKST: "", VIDSK: "", POSTNR: "109", LANDNR, HEINUM, N_HNIT_WGS84: N, E_HNIT_WGS84: "-21.8" });
  buildAddressIndex(db, [row("41", "111", "221", "64.1"), row("4", "112", "222", "64.102")], () => "Reykjavík");
  it("by id, else by the exact address, never by a similar one", () => {
    expect(findPlace(db, { heinum: 111, address: "x", postcode: "101" })?.landnr).toBe(221);
    expect(findPlace(db, { heinum: null, address: "prufusel 41, 109 Reykjavík", postcode: "109" })?.landnr).toBe(221);
    expect(findPlace(db, { heinum: null, address: "Prufusel 4", postcode: "109" })?.landnr).toBe(222);
    expect(findPlace(db, { heinum: null, address: "Prufusel 43", postcode: "109" })).toBeNull();
    expect(findPlace(db, { heinum: null, address: "Prufusel 41", postcode: "101" })).toBeNull();
  });
});

describe("floor plan links", () => {
  it("go straight to the house in Reykjavík and to the archive elsewhere", () => {
    expect(floorPlanLink({ address: "Prufusel 41", postalCode: "109" }, 221)).toMatchObject({ direct: true, url: expect.stringContaining("?202=221&214=Grunnmynd") });
    expect(floorPlanLink({ address: "Prufusel 41, 109", postalCode: "109" }, null)!.url).toMatch(/\?q=%22Prufusel%2041%22$/);
    expect(floorPlanLink({ address: "Strandgata 6", postalCode: "220" }, 1)).toMatchObject({ direct: false });
    expect(floorPlanLink({ address: "Höfn 1", postalCode: "780" }, 1)).toBeNull();
  });
});
