import { describe, expect, it, vi } from "vitest";
import { MarkStore, newMarkId, type MarkSend } from "@/lib/client/markStore";
import { labelBox, labelText, placeSign, R, VIEW_W } from "@/lib/planLayout";
import type { PlanMark, PlanPoint } from "@/lib/plans";

const mark = (id: string, over: Partial<PlanMark> = {}): PlanMark => ({
  id, planId: "p", number: 0, kind: "sample", surface: "wall", level: "pending", sampleType: "material", points: [[0.1, 0.1], [0.2, 0.2]], value: null, room: "", note: "", ...over,
});
/** A server that numbers marks and can be told to fail. */
function server() {
  const rows = new Map<string, PlanMark>();
  const calls: string[] = [];
  const next: number[] = [];
  const send: MarkSend = async (path, method, body) => {
    calls.push(`${method} ${path}`);
    const status = next.shift();
    if (status !== undefined) return { status, error: "nope" };
    const id = method === "POST" ? (body as PlanMark).id : path.slice(1);
    if (method !== "POST" && !rows.has(id)) return { status: 404 };
    if (method === "DELETE") return rows.delete(id), { status: 204 };
    rows.set(id, { ...mark(id), number: rows.get(id)?.number || rows.size + 1, ...rows.get(id), ...(body as object) });
    if (!rows.get(id)!.number) rows.get(id)!.number = rows.size;
    return { status: 200, data: rows.get(id) };
  };
  return { rows, calls, next, send };
}

describe("saving marks", () => {
  it("shows a mark at once and numbers it when saved", async () => {
    const s = server();
    const st = new MarkStore([], s.send);
    st.add(mark("a"));
    expect(st.getSnapshot()).toMatchObject({ saving: true, unsaved: true, marks: [{ id: "a", number: 0 }] });
    expect(await st.flush()).toBe(true);
    expect(st.getSnapshot()).toMatchObject({ saving: false, unsaved: false, marks: [{ id: "a", number: 1 }] });
  });
  it("keeps a failed mark visible while later ones succeed, and saves it on retry", async () => {
    const s = server();
    s.next.push(0);
    const st = new MarkStore([], s.send);
    st.add(mark("a"));
    st.add(mark("b"));
    await vi.waitFor(() => expect(st.getSnapshot().saving).toBe(false));
    expect(st.getSnapshot().marks.map((m) => m.id)).toEqual(["a", "b"]);
    expect(Object.keys(st.getSnapshot().failed)).toEqual(["a"]);
    expect(st.getSnapshot().unsaved).toBe(true);
    st.retry();
    expect(await st.flush()).toBe(true);
    expect([...s.rows.keys()].sort()).toEqual(["a", "b"]);
  });
  it("gathers typing into one save, and flush doesn't wait for the pause", async () => {
    const s = server();
    s.rows.set("a", mark("a", { number: 1 }));
    const st = new MarkStore([mark("a", { number: 1 })], s.send);
    for (const note of ["l", "le", "lek", "leki"]) st.patch("a", { note }, 60_000);
    expect(st.getSnapshot().unsaved).toBe(true);
    expect(await st.flush()).toBe(true);
    expect(s.calls).toEqual(["PATCH /a"]);
    expect(s.rows.get("a")!.note).toBe("leki");
  });
  it("keeps what was typed while the last save was on its way", async () => {
    const s = server();
    const st = new MarkStore([], s.send);
    st.add(mark("a"));
    await Promise.resolve();
    st.patch("a", { room: "Bað" });
    expect(await st.flush()).toBe(true);
    expect(st.getSnapshot().marks[0].room).toBe("Bað");
    expect(s.rows.get("a")!.room).toBe("Bað");
  });
  it("puts a mark back when it could not be deleted, and drops one somebody else deleted", async () => {
    const s = server();
    s.rows.set("a", mark("a", { number: 1 }));
    const st = new MarkStore([mark("a", { number: 1 }), mark("b", { number: 2 })], s.send);
    s.next.push(500);
    st.remove("a");
    expect(st.getSnapshot().marks.map((m) => m.id)).toEqual(["b"]);
    await vi.waitFor(() => expect(st.getSnapshot().marks.map((m) => m.id)).toEqual(["a", "b"]));
    st.patch("b", { note: "x" });
    expect(await st.flush()).toBe(true);
    // The delete was still wanted, so saving everything deleted it.
    expect(st.getSnapshot()).toMatchObject({ vanished: 1, marks: [], failed: {} });
    expect(s.rows.size).toBe(0);
  });
  it("keeps a mark after all when it is changed instead of deleted again", async () => {
    const s = server();
    s.rows.set("a", mark("a", { number: 1 }));
    const st = new MarkStore([mark("a", { number: 1 })], s.send);
    s.next.push(0);
    st.remove("a");
    await vi.waitFor(() => expect(st.getSnapshot().failed).toHaveProperty("a"));
    st.patch("a", { note: "geymd" });
    expect(await st.flush()).toBe(true);
    expect(s.rows.get("a")!.note).toBe("geymd");
  });
  it("tries lost saves again by itself, but not refused ones", async () => {
    const s = server();
    s.next.push(0, 400);
    const st = new MarkStore([], s.send);
    st.add(mark("a"));
    st.add(mark("b"));
    await vi.waitFor(() => expect(Object.keys(st.getSnapshot().failed)).toEqual(["a", "b"]));
    st.retryLost();
    expect(Object.keys(st.getSnapshot().failed)).toEqual(["a", "b"]);
    await vi.waitFor(() => expect(Object.keys(st.getSnapshot().failed)).toEqual(["b"]));
    expect(s.calls).toHaveLength(3);
  });
  it("takes in other people's marks without touching what is unsaved here", async () => {
    const s = server();
    const st = new MarkStore([mark("a", { number: 1 }), mark("b", { number: 2 }), mark("c", { number: 3 })], s.send);
    st.patch("a", { note: "mitt" }, 60_000);
    const theirs = [mark("a", { number: 1, note: "þeirra" }), mark("b", { number: 2, note: "nýtt" }), mark("d", { number: 4 })];
    expect(await st.reconcile(async () => theirs)).toBe(true);
    expect(st.getSnapshot().marks.map((m) => [m.id, m.note])).toEqual([["a", "mitt"], ["b", "nýtt"], ["d", ""]]);
    expect(await st.reconcile(async () => theirs)).toBe(false);
  });
  it("doesn't take the server's rounding or trimming for someone else's change", async () => {
    const s = server();
    const st = new MarkStore([], async (path, method, body) => {
      const r = await s.send(path, method, body);
      const m = r.data as PlanMark;
      return { ...r, data: { ...m, points: m.points.map(([x, y]) => [Math.round(x * 1e4) / 1e4, y]), note: m.note.trim() } };
    });
    st.add(mark("a", { points: [[0.123456789, 0.1], [0.2, 0.2]], note: "leki " }));
    await st.flush();
    const stored = [mark("a", { number: 1, points: [[0.1235, 0.1], [0.2, 0.2]], note: "leki" })];
    expect(await st.reconcile(async () => stored)).toBe(false);
    expect(st.getSnapshot().marks[0].note).toBe("leki ");
  });
  it("ignores an answer that was overtaken by a change here", async () => {
    const s = server();
    const st = new MarkStore([], s.send);
    const changed = await st.reconcile(async () => {
      st.add(mark("a"));
      await st.flush();
      return [];
    });
    expect(changed).toBe(false);
    expect(st.getSnapshot().marks).toHaveLength(1);
  });
  it("carries unsaved work over to the drawing's next version", async () => {
    const s = server();
    s.rows.set("a", mark("a", { number: 1 }));
    s.next.push(409, 409);
    const old = new MarkStore([mark("a", { number: 1 })], s.send);
    old.patch("a", { note: "seint" });
    old.add(mark("b"));
    await vi.waitFor(() => expect(old.getSnapshot().saving).toBe(false));
    expect(old.unsent().map((u) => u.mark.id)).toEqual(["a", "b"]);
    const now = new MarkStore([mark("a", { number: 1 })], s.send);
    old.moveTo(now);
    expect(await now.flush()).toBe(true);
    expect([s.rows.get("a")!.note, s.rows.has("b")]).toEqual(["seint", true]);
  });
  it("asks for the new state when the drawing has been locked", async () => {
    const s = server();
    const stale = vi.fn();
    s.next.push(409, 409);
    const st = new MarkStore([mark("a", { number: 1 })], s.send, stale);
    st.patch("a", { note: "x" });
    expect(await st.flush()).toBe(false);
    expect(stale).toHaveBeenCalled();
  });
  it("makes ids the server accepts", () => {
    for (let i = 0; i < 200; i++) expect(newMarkId()).toMatch(/^[\w-]{16}$/);
  });
});

describe("carrying work over", () => {
  it("brings an edited mark back as a new one when someone deleted it meanwhile", async () => {
    const s = server();
    s.next.push(409);
    const old = new MarkStore([mark("a", { number: 1 })], s.send);
    old.patch("a", { note: "mikilvægt" });
    await vi.waitFor(() => expect(old.getSnapshot().saving).toBe(false));
    const now = new MarkStore([], s.send);
    old.moveTo(now);
    expect(await now.flush()).toBe(true);
    expect([...s.rows.values()].map((m) => m.note)).toEqual(["mikilvægt"]);
    expect(s.rows.has("a")).toBe(false);
  });
  it("says which changes are deletions, and sends nothing after a stop", async () => {
    const s = server();
    s.next.push(0);
    const st = new MarkStore([mark("a", { number: 1 })], s.send);
    st.remove("a");
    await vi.waitFor(() => expect(st.getSnapshot().failed).toHaveProperty("a"));
    expect(st.unsent()).toMatchObject([{ mark: { id: "a" }, deleted: true }]);
    st.stop();
    st.retry();
    await st.flush();
    expect(s.calls).toHaveLength(1);
  });
});

describe("placing signs", () => {
  const box = (m: PlanMark, h: number, unit: number) => {
    const [x, y] = [m.points[1][0] * VIEW_W, m.points[1][1] * h];
    return [{ x: x - R * unit, y: y - R * unit, w: 2 * R * unit, h: 2 * R * unit }, labelBox(m, h, unit, labelText(m, "is", unit > 1.9))!];
  };
  const hit = (a: { x: number; y: number; w: number; h: number }, b: typeof a) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

  it("keeps every sign and label on the sheet, corners included, at any size", () => {
    for (const unit of [1, 2, 3]) {
      for (const h of [300, 700, 1400]) {
        for (const x of [0, 0.02, 0.5, 0.98, 1]) {
          for (const y of [0, 0.02, 0.14, 0.5, 1]) {
            const m = mark("a", { points: [[x, y], placeSign([x, y], mark("a"), [], h, unit, "is")], number: 12 });
            for (const b of box(m, h, unit)) {
              expect(Math.min(b.x, b.y)).toBeGreaterThanOrEqual(0);
              expect(b.x + b.w).toBeLessThanOrEqual(VIEW_W);
              expect(b.y + b.h).toBeLessThanOrEqual(h);
            }
          }
        }
      }
    }
  });
  it("puts neighbours side by side instead of on top of each other", () => {
    const h = 700;
    const all: PlanMark[] = [];
    const spots: PlanPoint[] = [[0.5, 0.5], [0.51, 0.5], [0.52, 0.51], [0.5, 0.52], [0.49, 0.5]];
    spots.forEach((p, i) => all.push(mark(String(i), { number: i + 1, points: [p, placeSign(p, mark("x"), all, h, 1, "is")] })));
    for (const a of all) for (const b of all) if (a !== b) for (const p of box(a, h, 1)) for (const q of box(b, h, 1)) expect(hit(p, q)).toBe(false);
  });
});
