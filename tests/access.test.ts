import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "husryni-access-"));
process.env.DATA_DIR = dir;
process.env.AI_MODE = "mock";
const codes = await import("@/lib/accessCodes");
const repo = await import("@/lib/repo");
const { getDb } = await import("@/lib/db");
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const order = () =>
  repo.createInspection({
    tier: "verified", purpose: "buyer", lang: "is", address: "Prufugata 1", postalCode: "101", fastanumer: null, contactName: "Anna", contactEmail: "a@example.com",
    propertyType: "fjolbyli", buildYear: 1972, sizeM2: 85, construction: "steypa", heating: "hitaveita", hasBasement: false, hasAttic: false, priceIsk: null,
  });
let id = "";
beforeEach(() => {
  id = order();
});

describe("personal access codes", () => {
  it("opens for the right code, however it is typed, and only for its own door", () => {
    const { code, grant } = codes.createGrant({ inspectionId: id, scope: "owner", person: "Anna" });
    expect(code).toMatch(/^[2-9A-HJKMNP-TV-Z]{4}-[2-9A-HJKMNP-TV-Z]{4}$/);
    expect(codes.tryCode(id, "owner", "", ` ${code.toLowerCase().replace("-", " ")} `)).toMatchObject({ ok: true, grant: { id: grant.id, person: "Anna" } });
    expect(codes.tryCode(order(), "owner", "", code).ok).toBe(false);
    expect(codes.tryCode(id, "read", "x".repeat(32), code).ok).toBe(false);
    expect(codes.tryCode(id, "owner", "", "").ok).toBe(false);
  });

  it("never stores the code itself", () => {
    const { code } = codes.createGrant({ inspectionId: id, scope: "owner", person: "Anna" });
    const row = JSON.stringify(getDb().prepare("SELECT * FROM access_grants WHERE inspection_id = ?").get(id));
    expect(row).not.toContain(code);
    expect(row).not.toContain(code.replace("-", ""));
  });

  it("tells people apart and withdraws one without touching the other", () => {
    const a = codes.createGrant({ inspectionId: id, scope: "owner", person: "Anna" });
    const b = codes.createGrant({ inspectionId: id, scope: "owner", person: "Björn" });
    expect(codes.tryCode(id, "owner", "", b.code)).toMatchObject({ grant: { person: "Björn" } });
    codes.revokeGrant(b.grant.id);
    expect(codes.tryCode(id, "owner", "", b.code).ok).toBe(false);
    expect(codes.tryCode(id, "owner", "", a.code).ok).toBe(true);
  });

  it("stays locked when every code has been withdrawn", () => {
    expect(codes.doorHasLock(id, "owner")).toBe(false);
    const a = codes.createGrant({ inspectionId: id, scope: "owner", person: "Anna" });
    codes.revokeGrant(a.grant.id);
    expect(codes.doorHasLock(id, "owner")).toBe(true);
  });

  it("locks after repeated wrong codes, even for the right one, and opens again later", () => {
    const { code } = codes.createGrant({ inspectionId: id, scope: "owner", person: "Anna" });
    const t0 = 1_800_000_000_000;
    for (let i = 0; i < codes.MAX_FAILURES; i++) expect(codes.tryCode(id, "owner", "", "AAAA-AAAA", t0 + i)).toMatchObject({ reason: "wrong" });
    expect(codes.tryCode(id, "owner", "", code, t0 + 1000)).toMatchObject({ ok: false, reason: "locked", retryMinutes: 15 });
    expect(codes.tryCode(id, "owner", "", code, t0 + codes.FAILURE_WINDOW_MS + 1).ok).toBe(true);
  });

  it("remembers a browser until the code is renewed or withdrawn", () => {
    const { grant, code } = codes.createGrant({ inspectionId: id, scope: "owner", person: "Anna" });
    const cookie = () => `${grant.id}.${codes.grantSeal(grant.id, "secret")}`;
    const first = cookie();
    expect(codes.grantFromCookie(first, "secret", id, "owner")?.person).toBe("Anna");
    expect(codes.grantFromCookie(first, "other", id, "owner")).toBeNull();
    expect(codes.grantFromCookie(first, "secret", order(), "owner")).toBeNull();
    expect(codes.grantFromCookie(`${grant.id}.x`, "secret", id, "owner")).toBeNull();
    const next = codes.renewCode(grant.id)!;
    expect(codes.grantFromCookie(first, "secret", id, "owner")).toBeNull();
    expect(codes.tryCode(id, "owner", "", code).ok).toBe(false);
    expect(codes.tryCode(id, "owner", "", next).ok).toBe(true);
    const second = cookie();
    codes.revokeGrant(grant.id);
    expect(codes.grantFromCookie(second, "secret", id, "owner")).toBeNull();
    expect(codes.renewCode(grant.id)).toBeNull();
  });
});

/** A new route or page that forgets the door check would quietly open every locked inspection. */
describe("every owner route and page checks the door", () => {
  const files = (root: string, name: string): string[] =>
    fs.readdirSync(root, { recursive: true, encoding: "utf8" }).filter((f) => path.basename(f) === name).map((f) => path.join(root, f));

  it.each(files("src/app/api/inspections/[id]", "route.ts"))("%s", (f) => {
    const s = fs.readFileSync(f, "utf8");
    const handlers = s.match(/export async function (GET|POST|PUT|PATCH|DELETE)/g)?.length ?? 0;
    expect(handlers).toBeGreaterThan(0);
    expect(s.match(/await ownerDenied\(id\)/g)?.length).toBe(handlers);
  });
  it.each(files("src/app/inspections/[id]", "page.tsx"))("%s", (f) => {
    const s = fs.readFileSync(f, "utf8");
    const gate = s.indexOf("if (await ownerLocked(id)) return");
    expect(gate).toBeGreaterThan(0);
    // Nothing about the inspection is read before the check.
    expect(s.slice(s.indexOf("export default"), gate)).not.toMatch(/getBundle|getInspection|getItem/);
  });
});
