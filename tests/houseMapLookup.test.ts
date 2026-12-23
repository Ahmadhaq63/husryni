import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, expect, it, vi } from "vitest";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "husryni-map-"));
Object.assign(process.env, { DATA_DIR: dir, HOUSE_MAP: "on" });
vi.mock("@/lib/server/place", () => ({ placeOf: () => ({ lat: 64.1, lon: -21.8, landnr: 111 }) }));
const { houseMap } = await import("@/lib/server/houseMap");
const { getDb } = await import("@/lib/db");
afterEach(() => vi.unstubAllGlobals());
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
const kept = () => getDb().prepare("SELECT complete FROM house_maps").all() as { complete: number }[];

it("doesn't mistake a service's error message for an empty neighbourhood", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", async (url: string) =>
    Response.json(String(url).includes("overpass") ? { elements: [], remark: "runtime error: Query timed out" } : { error: { code: 504, message: "timeout" } }),
  );
  expect(await houseMap({ address: "Prufugata 1", postalCode: "109" } as never)).toBeNull();
  expect(kept().some((k) => k.complete)).toBe(false);
});
