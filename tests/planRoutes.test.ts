import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "husryni-routes-"));
Object.assign(process.env, { DATA_DIR: dir, AI_MODE: "mock", HOUSE_MAP: "off", SESSION_SECRET: "test-secret", INSPECTOR_PASSCODE: "test-pass" });
const jar = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (n: string) => (jar.has(n) ? { name: n, value: jar.get(n) } : undefined),
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    set: (n: string, v: string) => void jar.set(n, v),
    delete: (n: string) => void jar.delete(n),
  }),
  headers: async () => new Headers(),
}));

const repo = await import("@/lib/repo");
const plans = await import("@/lib/planRepo");
const codes = await import("@/lib/accessCodes");
const access = await import("@/lib/server/access");
const { checkPasscode, INSPECTOR_COOKIE } = await import("@/lib/server/session");
const { imageSize } = await import("@/lib/imageSize");
const { forSeller } = await import("@/lib/negotiationRepo");
const { planSheets } = await import("@/lib/server/planSheets");
const { readUpload } = await import("@/lib/server/upload");
const { POST: addPlan } = await import("@/app/api/plans/route");
const { POST: addMark, GET: seeMarks } = await import("@/app/api/plans/[planId]/marks/route");
const { PATCH: patchMark, DELETE: dropMark } = await import("@/app/api/plans/[planId]/marks/[markId]/route");
const { PATCH: renamePlan, DELETE: dropPlan } = await import("@/app/api/plans/[planId]/route");
const { POST: sign } = await import("@/app/api/inspector/inspections/[id]/sign/route");
const { POST: send } = await import("@/app/api/plans/[planId]/submit/route");
const { POST: review } = await import("@/app/api/plans/[planId]/review/route");
const { POST: submit } = await import("@/app/api/inspections/[id]/submit/route");
const { DELETE: deletePhoto } = await import("@/app/api/photos/[photoId]/route");
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const order = (tier: "verified" | "basic" = "verified") =>
  repo.createInspection({
    tier, purpose: "buyer", lang: "is", address: "Prufugata 1", postalCode: "101", fastanumer: null, contactName: "Anna Leynd", contactEmail: "a@example.com",
    propertyType: "fjolbyli", buildYear: 1972, sizeM2: 85, construction: "steypa", heating: "hitaveita", hasBasement: false, hasAttic: false, priceIsk: null,
  });
/** A real 60 × 40 PNG header; only the header is read. */
const png = (w = 60, h = 40) => {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b);
  b.writeUInt32BE(13, 8);
  b.write("IHDR", 12);
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b;
};
const drawing = (headers: Record<string, string>, file: Buffer = png()) => {
  const fd = new FormData();
  fd.append("name", "1. hæð");
  fd.append("file", new File([new Uint8Array(file)], "plan"));
  return addPlan(new Request("http://x/api/plans", { method: "POST", body: fd, headers }));
};
const json = (body: unknown, headers: Record<string, string> = {}) => new Request("http://x", { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json", ...headers } });
const plan = (planId: string) => ({ params: Promise.resolve({ planId }) });
let n = 0;
const markBody = (over = {}) => ({ id: `mark-${String(++n).padStart(11, "0")}`, kind: "sample", surface: "wall", points: [[0.1, 0.1], [0.2, 0.2]], ...over });
const inspectorIn = () => jar.set(INSPECTOR_COOKIE, checkPasscode("test-pass")!);
const surveyor = (id: string, person = "Jón") => codes.createGrant({ inspectionId: id, scope: "survey", ref: repo.newId(24), person }).grant;

let id = "";
beforeEach(() => {
  jar.clear();
  id = order();
});

describe("who may touch a drawing", () => {
  it("needs the owner's code, not just the inspection id", async () => {
    const { grant } = codes.createGrant({ inspectionId: id, scope: "owner", person: "Anna" });
    expect((await drawing({ "x-inspection": id })).status).toBe(404);
    expect((await drawing({})).status).toBe(404);
    await access.rememberGrant(grant);
    const res = await drawing({ "x-inspection": id });
    expect(res.status).toBe(201);
    expect(JSON.stringify(await res.json())).not.toContain(id);
  });
  it("lets a surveyor in with their own code, for their own house, until withdrawn", async () => {
    const g = surveyor(id);
    expect((await drawing({ "x-survey": g.ref })).status).toBe(404);
    await access.rememberGrant(g);
    const made = await drawing({ "x-survey": g.ref });
    expect(made.status).toBe(201);
    const { id: planId } = (await made.json()) as { id: string };
    expect(plans.getPlan(planId)!.inspectionId).toBe(id);
    const other = plans.createPlan({ id: repo.newId(12), inspectionId: order(), name: "x", source: "upload", mime: "image/png", sizeBytes: 1, width: 60, height: 40 });
    expect((await addMark(json(markBody(), { "x-survey": g.ref }), plan(other.id))).status).toBe(403);
    expect((await addMark(json(markBody(), { "x-survey": g.ref }), plan(planId))).status).toBe(201);
    codes.revokeGrant(g.id);
    expect((await addMark(json(markBody(), { "x-survey": g.ref }), plan(planId))).status).toBe(403);
  });
  it("never takes an inspector for the owner", async () => {
    const p = plans.createPlan({ id: repo.newId(12), inspectionId: id, name: "x", source: "upload", mime: "image/png", sizeBytes: 1, width: 60, height: 40 });
    codes.createGrant({ inspectionId: id, scope: "owner", person: "Anna Leynd" });
    inspectorIn();
    expect((await addMark(json(markBody(), { "x-inspection": id }), plan(p.id))).status).toBe(400);
    expect((await addMark(json(markBody(), { "x-inspection": id, "x-person": "Sara" }), plan(p.id))).status).toBe(201);
    expect(plans.getPlan(p.id)!.people).toEqual([{ person: "Sara", role: "inspector" }]);
  });
  it("shows the current marks to those who may draw, and says when a drawing is gone", async () => {
    const p = plans.createPlan({ id: repo.newId(12), inspectionId: id, name: "x", source: "upload", mime: "image/png", sizeBytes: 1, width: 60, height: 40 });
    const { grant } = codes.createGrant({ inspectionId: id, scope: "owner", person: "Anna" });
    const see = () => seeMarks(new Request("http://x", { headers: { "x-inspection": id } }), plan(p.id));
    expect((await see()).status).toBe(403);
    await access.rememberGrant(grant);
    expect(await (await see()).json()).toEqual({ status: "draft", submittedAt: null, marks: [] });
    plans.deletePlan(p.id);
    expect((await see()).status).toBe(410);
  });
  it("still hides an owner whose access was withdrawn", () => {
    const p = plans.createPlan({ id: repo.newId(12), inspectionId: id, name: "x", source: "upload", mime: "image/png", sizeBytes: 1, width: 60, height: 40 });
    const { grant } = codes.createGrant({ inspectionId: id, scope: "owner", person: "Björn Hulinn" });
    plans.addMark(p, { ...markBody(), level: "ok", sampleType: null, value: null, room: "", note: "" } as never, { person: "Jón", role: "surveyor" });
    plans.submitPlan(p.id, "Björn Hulinn");
    codes.revokeGrant(grant.id);
    expect(JSON.stringify(planSheets(repo.getInspection(id)!, "is", "surveyor"))).not.toContain("Hulinn");
  });
  it("protects photos the same way", async () => {
    codes.createGrant({ inspectionId: id, scope: "owner", person: "Anna" });
    const photo = repo.addPhoto({ id: repo.newId(12), inspectionId: id, itemKey: "kitchen", source: "upload", mime: "image/png", sizeBytes: 1 });
    expect((await deletePhoto(new Request("http://x"), { params: Promise.resolve({ photoId: photo.id }) })).status).toBe(403);
  });
  it("gives a surveyor neither the inspection id nor the owner's name", async () => {
    const p = plans.createPlan({ id: repo.newId(12), inspectionId: id, name: "x", source: "upload", mime: "image/png", sizeBytes: 1, width: 60, height: 40 });
    plans.addMark(p, { ...markBody(), level: "ok", sampleType: null, value: null, room: "", note: "" } as never, { person: "Anna Leynd", role: "owner" });
    plans.submitPlan(p.id, "Anna Leynd");
    const seen = JSON.stringify(planSheets(repo.getInspection(id)!, "is", "surveyor"));
    expect(seen).not.toContain(id);
    expect(seen).not.toContain("Leynd");
    expect(JSON.stringify(forSeller({ findingId: "f", inspectionId: id } as never))).not.toContain(id);
  });
});

describe("a drawing's way into the report", () => {
  const owned = async () => {
    await access.rememberGrant(codes.createGrant({ inspectionId: id, scope: "owner", person: "Anna Leynd" }).grant);
    return ((await (await drawing({ "x-inspection": id })).json()) as { id: string }).id;
  };
  it("stores a mark once, however often it is sent", async () => {
    const p = await owned();
    const body = markBody();
    const first = await addMark(json(body, { "x-inspection": id }), plan(p));
    const again = await addMark(json({ ...body, note: "seinna" }, { "x-inspection": id }), plan(p));
    expect([first.status, again.status]).toEqual([201, 200]);
    expect(plans.getPlan(p)!.marks).toMatchObject([{ number: 1, note: "seinna" }]);
  });
  it("asks an inspector for a name before drawing, and refuses their own approval", async () => {
    const p = await owned();
    jar.clear();
    inspectorIn();
    expect((await addMark(json(markBody()), plan(p))).status).toBe(400);
    const me = { "x-person": encodeURIComponent("Sara Þórðar") };
    expect((await addMark(json(markBody(), me), plan(p))).status).toBe(201);
    expect((await send(json({}, { "x-person": "Annar" }), plan(p))).status).toBe(200);
    const decide = (name: string, seen = plans.getPlan(p)!.submittedAt) => review(json({ action: "approved", name, seen }), plan(p));
    expect((await decide("sara þórðar")).status).toBe(400);
    expect((await decide("Annar")).status).toBe(400);
    expect((await decide("Björk", "2020-01-01T00:00:00.000Z")).status).toBe(409);
    expect((await decide("Björk")).status).toBe(200);
  });
  it("stops a reading without a value on every way in", async () => {
    const p = await owned();
    await addMark(json(markBody({ kind: "moisture" }), { "x-inspection": id }), plan(p));
    expect((await send(json({}, { "x-inspection": id }), plan(p))).status).toBe(400);
    for (const i of repo.getBundle(id)!.items) repo.updateItem(id, i.itemKey, i.itemKey === "kitchen" ? {} : { notAccessible: true, naReason: "x" });
    const { getDb } = await import("@/lib/db");
    getDb().prepare("UPDATE items SET status = 'analyzed' WHERE inspection_id = ? AND item_key = 'kitchen'").run(id);
    const res = await submit(json({}), { params: Promise.resolve({ id }) });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("R-1");
    expect(repo.getInspection(id)!.status).toBe("capturing");
  });
  it("looks at the drawings again after the summary, and seals where a drawing came from", async () => {
    const p = await owned();
    await addMark(json(markBody(), { "x-inspection": id }), plan(p));
    for (const i of repo.getBundle(id)!.items) repo.updateItem(id, i.itemKey, i.itemKey === "kitchen" ? {} : { notAccessible: true, naReason: "x" });
    const { getDb } = await import("@/lib/db");
    getDb().prepare("UPDATE items SET status = 'analyzed' WHERE inspection_id = ? AND item_key = 'kitchen'").run(id);
    const ai = await import("@/lib/ai");
    const slow = vi.spyOn(ai, "generateSummary").mockImplementation(async () => {
      await addMark(json(markBody({ kind: "moisture" }), { "x-inspection": id }), plan(p));
      return undefined as never;
    });
    expect((await submit(json({}), { params: Promise.resolve({ id }) })).status).toBe(400);
    slow.mockRestore();
    expect(repo.getInspection(id)!.status).toBe("capturing");
    const { computeSeal } = await import("@/lib/seal");
    const seal = () => computeSeal(repo.getBundle(id)!, {} as never);
    const before = await seal();
    getDb().prepare("UPDATE plans SET source = 'outline' WHERE id = ?").run(p);
    expect(await seal()).not.toBe(before);
  });
  it("keeps a drawing locked while it is reviewed, and everything locked once the report is closed", async () => {
    const p = await owned();
    const body = markBody();
    const as = { "x-inspection": id };
    await addMark(json(body, as), plan(p));
    const mark = { params: Promise.resolve({ planId: p, markId: body.id }) };
    const tries = async () => [
      (await addMark(json(markBody(), as), plan(p))).status,
      (await patchMark(json({ note: "x" }, as), mark)).status,
      (await dropMark(json({}, as), mark)).status,
      (await renamePlan(json({ name: "x" }, as), plan(p))).status,
      (await dropPlan(json({}, as), plan(p))).status,
    ];
    await send(json({}, as), plan(p));
    expect(await tries()).toEqual([409, 409, 409, 409, 409]);
    const { getDb } = await import("@/lib/db");
    getDb().prepare("UPDATE plans SET status = 'draft' WHERE id = ?").run(p);
    for (const status of ["ai_report", "verified"] as const) {
      repo.setStatus(id, status);
      expect(await tries()).toEqual([423, 423, 423, 423, 423]);
    }
    expect(plans.getPlan(p)!.marks).toHaveLength(1);
  });
  it("lets only an inspector review, and no report be signed around a waiting drawing", async () => {
    const p = await owned();
    await addMark(json(markBody(), { "x-inspection": id }), plan(p));
    await send(json({}, { "x-inspection": id }), plan(p));
    const decide = (as: Record<string, string> = {}) => review(json({ action: "approved", name: "Björk", seen: plans.getPlan(p)!.submittedAt }, as), plan(p));
    expect((await decide({ "x-inspection": id })).status).toBe(401);
    repo.setStatus(id, "in_review");
    inspectorIn();
    const signing = () => sign(json({ name: "Björk", license: "1", statement: "Farið yfir allt hér.", declaration: true }), { params: Promise.resolve({ id }) });
    const refused = await signing();
    expect([refused.status, (await refused.text()).includes("not approved")]).toEqual([400, true]);
    expect((await decide()).status).toBe(200);
    expect((await signing()).status).toBe(200);
  });
  it("sends nothing to review from a basic report", async () => {
    id = order("basic");
    const p = await owned();
    await addMark(json(markBody(), { "x-inspection": id }), plan(p));
    expect((await send(json({}, { "x-inspection": id }), plan(p))).status).toBe(409);
  });
});

describe("uploads", () => {
  it("never holds more than one file's worth, whatever length is claimed", async () => {
    let sent = 0;
    const endless = new ReadableStream({
      pull(c) {
        sent += 1;
        c.enqueue(new Uint8Array(1_000_000));
      },
    });
    const r = await readUpload(new Request("http://x", { method: "POST", body: endless, headers: { "content-type": "multipart/form-data; boundary=x" }, duplex: "half" } as RequestInit));
    expect("error" in r && r.error.status).toBe(413);
    expect(sent).toBeLessThan(15);
  });
  it("takes a drawing's size from the file and says what is wrong with a sliver", async () => {
    codes.createGrant({ inspectionId: id, scope: "owner", person: "Anna" });
    await access.rememberGrant(codes.activeGrants(id, "owner")[0]);
    const { id: planId } = (await (await drawing({ "x-inspection": id }, png(900, 300))).json()) as { id: string };
    expect(plans.getPlan(planId)).toMatchObject({ width: 900, height: 300 });
    const sliver = await drawing({ "x-inspection": id }, png(3000, 30));
    expect([sliver.status, (await sliver.text()).includes("too narrow")]).toEqual([400, true]);
    expect((await drawing({ "x-inspection": id }, Buffer.from([0xff, 0xd8, 0xff, 0x3c, 0x68]))).status).toBe(415);
  });
  it("reads JPEG and WebP sizes", () => {
    expect(imageSize(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc2, 0, 11, 8, 0x01, 0x2c, 0x03, 0x84, 0, 0]))).toEqual({ width: 900, height: 300 });
    const vp8x = Buffer.alloc(30);
    vp8x.write("RIFF", 0);
    vp8x.write("WEBPVP8X", 8);
    vp8x.writeUIntLE(899, 24, 3);
    vp8x.writeUIntLE(299, 27, 3);
    expect(imageSize(vp8x)).toEqual({ width: 900, height: 300 });
    expect(imageSize(Buffer.from("nonsense"))).toBeNull();
  });
});

describe("the server's own limits", () => {
  it("keeps the newest doors when a browser has opened many", async () => {
    for (let i = 0; i < 60; i++) await access.rememberGrant(codes.createGrant({ inspectionId: id, scope: "read", ref: `r${String(i).padStart(23, "0")}`, person: "x" }).grant);
    const held = [...jar.keys()].filter((k) => k.startsWith("hr_"));
    expect(held).toHaveLength(40);
    expect(held.at(-1)).toContain("59");
  });
});
