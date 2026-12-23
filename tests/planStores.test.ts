import { afterEach, describe, expect, it, vi } from "vitest";
import type { PlanSheet } from "@/lib/plans";

const sheet = (over: Partial<PlanSheet> = {}) => ({ id: "p1", name: "x", status: "draft", submittedAt: null, marks: [], ...over }) as unknown as PlanSheet;
const link = (headers: Record<string, string>) => ({ headers, text: () => "villa", stale: vi.fn(), gone: vi.fn() });
const mark = { id: "a", planId: "p1", number: 0, kind: "sample", surface: "wall", level: "pending", sampleType: "material", points: [[0.1, 0.1], [0.2, 0.2]], value: null, room: "", note: "" } as never;
const load = async () => (vi.resetModules(), import("@/lib/client/planStores"));
const browser = () => {
  vi.stubGlobal("window", { addEventListener: () => {} });
  vi.stubGlobal("setInterval", () => 0);
};
afterEach(() => vi.unstubAllGlobals());

describe("stores that outlive the page", () => {
  it("are never shared on the server, where the next visitor is someone else", async () => {
    const m = await load();
    expect(m.planStore("owner:1", sheet())).not.toBe(m.planStore("owner:1", sheet()));
  });
  it("know who is asking even when a drawing is first opened later", async () => {
    browser();
    const m = await load();
    const seen: unknown[] = [];
    vi.stubGlobal("fetch", async (_: string, init: RequestInit) => (seen.push(init.headers), Response.json({ ...(mark as object), number: 1 })));
    m.linkStore("owner:1", sheet(), link({ "x-inspection": "1" }));
    const s = m.planStore("owner:1", sheet());
    s.add(mark);
    expect(await s.flush()).toBe(true);
    expect(seen[0]).toMatchObject({ "x-inspection": "1" });
    expect(m.planStore("owner:1", sheet())).toBe(s);
    expect(m.planStore("inspector:1", sheet())).not.toBe(s);
  });
  it("hold an inspection back while a mark is unsaved, but not somebody else's", async () => {
    browser();
    const m = await load();
    vi.stubGlobal("fetch", async () => Promise.reject(new Error("offline")));
    m.planStore("owner:1", sheet()).add(mark);
    expect([await m.flushPlans("owner:1"), await m.flushPlans("owner:2")]).toEqual([false, true]);
  });
  it("don't hold an inspection back for a drawing that was deleted", async () => {
    browser();
    const m = await load();
    vi.stubGlobal("fetch", async () => Response.json({ error: null }, { status: 409 }));
    const old = m.planStore("owner:1", sheet());
    old.add(mark);
    await old.flush();
    m.planStore("owner:1", sheet({ status: "submitted", submittedAt: "t" }));
    expect(m.unsavedPlans("owner:1")).toEqual(["p1"]);
    expect(await m.flushPlans("owner:1")).toBe(false);
    vi.stubGlobal("fetch", async () => Response.json({ error: null }, { status: 410 }));
    expect(await m.flushPlans("owner:1")).toBe(true);
    m.planStore("owner:1", sheet({ id: "p2" })).add(mark);
    expect([m.keepOnly("owner:1", ["p1"]), m.unsavedPlans("owner:1")]).toEqual([true, []]);
  });
  it("tell of an older version's unsaved work too when the inspection closes", async () => {
    browser();
    const m = await load();
    vi.stubGlobal("fetch", async () => Response.json({ error: null }, { status: 409 }));
    const old = m.planStore("owner:1", sheet());
    old.add(mark);
    await old.flush();
    const next = sheet({ status: "submitted", submittedAt: "t" });
    const now = m.planStore("owner:1", next);
    vi.stubGlobal("fetch", async () => Response.json({ error: null }, { status: 423 }));
    const l = link({});
    expect(await m.pullPlan(now, next, l)).toBe("stale");
    expect(l.stale).toHaveBeenCalled();
    expect(m.lostMarks()).toHaveLength(1);
  });
  it("tell what was lost when the inspection closed", async () => {
    browser();
    const m = await load();
    vi.stubGlobal("fetch", async () => Response.json({ error: null }, { status: 423 }));
    const s = m.planStore("owner:1", sheet());
    s.add(mark);
    await s.flush();
    expect(m.lostMarks()).toMatchObject([{ mark: { id: "a" }, deleted: false }]);
    m.dropLost();
    expect(m.lostMarks()).toEqual([]);
  });
});
