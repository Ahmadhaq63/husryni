import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { hideOwners, markCode, normalizeMark, planProblem, tookPart, plansInReport, plansWaiting, pointsFit, redMarks, samePerson, type Plan } from "@/lib/plans";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "husryni-plans-"));
process.env.DATA_DIR = dir;
process.env.AI_MODE = "mock";
const repo = await import("@/lib/repo");
const plans = await import("@/lib/planRepo");
const { savePhotoFile } = await import("@/lib/storage");
const { computeSeal, reportSnapshot } = await import("@/lib/seal");
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

let id = "";
const anna = { person: "Anna", role: "owner" } as const;
const jon = { person: "Jón", role: "surveyor" } as const;
const seen = (p: string) => plans.getPlan(p)!.submittedAt;
const addPlan = (name = "1. hæð") => plans.createPlan({ id: repo.newId(12), inspectionId: id, name, source: "upload", mime: "image/png", sizeBytes: 3, width: 1000, height: 700 });
const mark = { kind: "sample", surface: "wall", level: "none", sampleType: null, points: [[0.1, 0.1], [0.2, 0.2]] as [number, number][], value: null, room: "Bað", note: "" } as const;
beforeEach(() => {
  id = repo.createInspection({
    tier: "verified", purpose: "buyer", lang: "is", address: "Prufugata 1", postalCode: "101", fastanumer: null, contactName: "Anna", contactEmail: "a@example.com",
    propertyType: "fjolbyli", buildYear: 1972, sizeM2: 85, construction: "steypa", heating: "hitaveita", hasBasement: false, hasAttic: false, priceIsk: null,
  });
});

describe("marks", () => {
  it("colours a reading by its value and never by what was sent", () => {
    const at = (value: number | null) => normalizeMark({ kind: "moisture", surface: "floor", level: "ok", sampleType: "dna", value });
    expect(at(12)).toMatchObject({ level: "ok", sampleType: null });
    expect(at(18).level).toBe("watch");
    expect(at(28).level).toBe("bad");
    expect(at(null).level).toBe("none");
  });
  it("keeps each kind to what it can say", () => {
    expect(normalizeMark({ kind: "sample", surface: "wall", level: "none", sampleType: null, value: 9 })).toMatchObject({ level: "pending", sampleType: "material", value: null });
    expect(normalizeMark({ kind: "strip", surface: "floor", level: "bad", sampleType: null, value: null })).toMatchObject({ surface: "wall", level: "none" });
    expect(normalizeMark({ kind: "area", surface: "wall", level: "bad", sampleType: null, value: null })).toMatchObject({ surface: "floor", level: "none" });
    expect(normalizeMark({ kind: "visible", surface: "wall", level: "pending", sampleType: null, value: null }).level).toBe("watch");
    expect([pointsFit("sample", 2), pointsFit("sample", 3), pointsFit("area", 2), pointsFit("area", 3), pointsFit("strip", 2)]).toEqual([true, false, false, true, true]);
  });
  it("numbers each series across all drawings of the inspection", () => {
    const [a, b] = [addPlan(), addPlan("2. hæð")];
    const s1 = plans.addMark(a, mark, anna);
    const s2 = plans.addMark(b, mark, anna);
    const r1 = plans.addMark(b, { ...mark, kind: "moisture", value: 22 }, anna);
    const d1 = plans.addMark(a, { ...mark, sampleType: "dna" }, anna);
    expect([s1, s2, r1, d1].map(markCode)).toEqual(["S-1", "S-2", "R-1", "DNA-1"]);
    // Changing the sample type moves it to the other series; other edits keep the number.
    expect(markCode(plans.updateMark(a, s1, { sampleType: "dna" }, jon))).toBe("DNA-2");
    expect(markCode(plans.updateMark(b, s2, { note: "x", level: "bad" }, jon))).toBe("S-2");
  });
});

describe("review", () => {
  it("goes draft → submitted → returned → submitted → approved, each step once", () => {
    const p = addPlan();
    plans.addMark(p, mark, jon);
    expect(plans.reviewPlan(p.id, "approved", "Sara", "", seen(p.id))).toBe(false); // nothing to review yet
    expect(plans.submitPlan(p.id, "Jón")).toBe(true);
    expect(plans.submitPlan(p.id, "Jón")).toBe(false);
    expect(plans.reviewPlan(p.id, "returned", "Sara", "Vantar mælingu í eldhúsi", seen(p.id))).toBe(true);
    expect(plans.getPlan(p.id)).toMatchObject({ status: "returned", reviewNote: "Vantar mælingu í eldhúsi" });
    expect(plans.submitPlan(p.id, "Jón")).toBe(true);
    expect(plans.reviewPlan(p.id, "approved", "Sara", "", seen(p.id))).toBe(true);
    expect(plans.reviewPlan(p.id, "returned", "Sara", "of seint", seen(p.id))).toBe(false);
    const done = plans.getPlan(p.id)!;
    expect(done).toMatchObject({ status: "approved", submittedBy: "Jón", reviewedBy: "Sara", reviewNote: "" });
    expect(done.events.map((e) => e.action)).toEqual(["submitted", "returned", "submitted", "approved"]);
    expect(plans.reopenPlan(p.id, "Sara", "Laga")).toBe(true);
    expect(plans.getPlan(p.id)!.status).toBe("returned");
  });
  it("holds up signing only for drawings that need a decision", () => {
    const p = (status: Plan["status"], marks: number) => ({ status, marks: Array(marks).fill({ level: "bad" }) }) as unknown as Plan;
    expect(plansWaiting([p("draft", 0), p("approved", 2)])).toHaveLength(0);
    expect(plansWaiting([p("draft", 1), p("submitted", 1), p("returned", 0)])).toHaveLength(3);
    expect(redMarks([p("approved", 2), p("draft", 1)])).toBe(3);
  });
  it("lets nobody approve what they worked on, and needs every reading's value", () => {
    const p = addPlan();
    const m = plans.addMark(p, { ...mark, kind: "moisture" }, jon);
    const now = plans.getPlan(p.id)!;
    expect(planProblem(now)?.en).toContain("R-1");
    expect([tookPart(now, " jón"), tookPart(now, "Sara")]).toEqual([true, false]);
    plans.deleteMark(p, m.id, { person: "Páll", role: "inspector" });
    expect(tookPart(plans.getPlan(p.id)!, "Páll")).toBe(true);
    expect(planProblem(plans.getPlan(p.id)!)).not.toBeNull();
  });
  it("refuses a decision about a version that has been replaced", () => {
    const p = addPlan();
    plans.addMark(p, mark, anna);
    plans.submitPlan(p.id, "Anna");
    const old = "2020-01-01T00:00:00.000Z";
    expect(plans.reviewPlan(p.id, "approved", "Sara", "", old)).toBe(false);
    expect(plans.reviewPlan(p.id, "approved", "Sara", "", seen(p.id))).toBe(true);
  });
  it("leaves a surveyor's unfinished drawing to the surveyor", () => {
    const [mine, theirs] = [addPlan(), addPlan("2. hæð")];
    plans.addMark(mine, mark, anna);
    plans.addMark(theirs, mark, anna);
    plans.addMark(theirs, mark, jon);
    plans.submitOpenPlans(id, "Anna");
    expect([plans.getPlan(mine.id)!.status, plans.getPlan(theirs.id)!.status]).toEqual(["submitted", "draft"]);
  });
  it("names the owner's side by role for outside readers", () => {
    const p = addPlan();
    plans.addMark(p, mark, anna);
    plans.addMark(p, mark, jon);
    plans.submitPlan(p.id, "Anna");
    const text = JSON.stringify(hideOwners([plans.getPlan(p.id)!], ["anna"], "eigandi"));
    expect(text).not.toContain("Anna");
    expect(text).toContain("Jón");
  });
  it("knows the same person however the name is written", () => {
    expect(samePerson("Jón  Jónsson", " jón jónsson ")).toBe(true);
    expect(samePerson("Jón", "Jóna")).toBe(false);
    expect(samePerson(null, null)).toBe(false);
  });
  it("sends the owner's marked drafts along with the inspection, but not empty ones", () => {
    const [a, b] = [addPlan(), addPlan("tóm")];
    plans.addMark(a, mark, anna);
    plans.submitOpenPlans(id, "Anna");
    expect(plans.getPlan(a.id)!.status).toBe("submitted");
    expect(plans.getPlan(b.id)!.status).toBe("draft");
  });
  it("shows only approved drawings in a verified report, and marked ones in a basic report", () => {
    const p = (status: Plan["status"], marks: number) => ({ status, marks: Array(marks).fill({}) }) as unknown as Plan;
    const all = [p("approved", 1), p("submitted", 1), p("draft", 0)];
    expect(plansInReport(all, "verified", "verified")).toHaveLength(1);
    expect(plansInReport(all, "verified", "in_review")).toHaveLength(3);
    expect(plansInReport(all, "basic", "ai_report")).toHaveLength(2);
  });
});

describe("seal", () => {
  const sig = { name: "Sara", license: "1", statement: "Yfirfarið.", signedAt: "x", declaredAt: "x", feeIsk: 1, standardVersion: "1.0", overallGrade: "TG0" as const };
  it("covers drawings and marks, and leaves reports without drawings as they were", async () => {
    expect(await reportSnapshot(repo.getBundle(id)!, sig)).not.toHaveProperty("drawings");
    const p = addPlan();
    expect(await reportSnapshot(repo.getBundle(id)!, sig)).not.toHaveProperty("drawings"); // an unmarked drawing isn't in the report
    await savePhotoFile(id, p.id, "image/png", Buffer.from("abc"));
    const m = plans.addMark(p, mark, jon);
    const seal = await computeSeal(repo.getBundle(id)!, sig);
    plans.updateMark(p, m, { points: [[0.1, 0.1], [0.2, 0.21]] }, jon);
    expect(await computeSeal(repo.getBundle(id)!, sig)).not.toBe(seal);
    plans.updateMark(p, m, { points: mark.points as unknown as [number, number][] }, jon);
    expect(await computeSeal(repo.getBundle(id)!, sig)).toBe(seal);
    await savePhotoFile(id, p.id, "image/png", Buffer.from("abcd"));
    expect(await computeSeal(repo.getBundle(id)!, sig)).not.toBe(seal);
  });
});
