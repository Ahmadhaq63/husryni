import type { PlanMark } from "../plans";

export type MarkSend = (path: string, method: "POST" | "PATCH" | "DELETE", body?: unknown) => Promise<{ status: number; data?: unknown; error?: string }>;

export interface MarkSnap {
  marks: PlanMark[];
  /** Marks whose last change is not on the server, with the reason. */
  failed: Readonly<Record<string, string>>;
  saving: boolean;
  /** Any change, failed or on its way, that a reload would lose. */
  unsaved: boolean;
  /** Counts marks that turned out to be deleted by someone else. */
  vanished: number;
}

type Fields = Partial<Pick<PlanMark, "surface" | "level" | "sampleType" | "points" | "value" | "room" | "note">>;
interface Entry {
  mark: PlanMark;
  created: boolean;
  gone: boolean;
  dirty: Fields;
  busy: boolean;
  error: string | null;
  /** The failure was the connection's or the server's, not the mark's: worth trying again unasked. */
  lost: boolean;
  /** Under the finger right now: news from others waits. */
  held: boolean;
  timer: ReturnType<typeof setTimeout> | null;
}

/**
 * One drawing's marks in this browser. Every change shows at once and is saved in turn; a failed save stays visible
 * and is tried again, so nothing disappears on a bad connection. Lives outside the editor, so switching between
 * drawings loses nothing. Ids are made here: sending the same mark twice can't create two.
 */
export class MarkStore {
  private items = new Map<string, Entry>();
  private listeners = new Set<() => void>();
  private queue: Promise<void> = Promise.resolve();
  private vanished = 0;
  /** Counts everything that happens here, to notice when an answer from the server is already out of date. */
  private changes = 0;
  private snap!: MarkSnap;

  constructor(
    marks: PlanMark[],
    private send: MarkSend,
    /** The drawing is no longer ours to change: load its new state. */
    private onStale: () => void = () => {},
  ) {
    for (const mark of marks) this.items.set(mark.id, entry(mark, true));
    this.emit();
  }

  subscribe = (f: () => void) => {
    this.listeners.add(f);
    return () => void this.listeners.delete(f);
  };
  getSnapshot = () => this.snap;

  add(mark: PlanMark) {
    this.items.set(mark.id, entry(mark, false));
    this.enqueue(mark.id);
  }

  /** Text arrives letter by letter: `delay` gathers it into one save. */
  patch(id: string, change: Fields, delay = 0) {
    const e = this.items.get(id);
    if (!e) return;
    e.gone = false; // changing a mark that could not be deleted keeps it
    e.held = false;
    this.changes++;
    e.mark = { ...e.mark, ...change };
    e.dirty = { ...e.dirty, ...change };
    if (e.timer) clearTimeout(e.timer);
    e.timer = delay ? setTimeout(() => this.enqueue(id), delay) : null;
    if (delay) this.emit();
    else this.enqueue(id);
  }

  /** Only on screen, while something is being dragged. */
  show(id: string, points: PlanMark["points"], held = true) {
    const e = this.items.get(id);
    if (!e) return;
    e.mark = { ...e.mark, points };
    e.held = held;
    this.changes++;
    this.emit();
  }

  remove(id: string) {
    const e = this.items.get(id);
    if (!e) return;
    e.gone = true;
    this.enqueue(id);
  }

  retry() {
    for (const [id, e] of this.items) if (this.pending(e)) this.enqueue(id);
  }

  /** Tries again what the connection lost, leaving the message up until it works. */
  retryLost() {
    for (const [id, e] of this.items) if (e.error !== null && e.lost && this.pending(e)) this.enqueue(id, true);
  }

  /** What never reached the server, for a drawing that has moved on. */
  unsent(): { mark: PlanMark; deleted: boolean }[] {
    return [...this.items.values()].filter(this.pending).map((e) => ({ mark: e.mark, deleted: e.gone }));
  }

  /** The drawing is being deleted: nothing more goes out. */
  stop() {
    for (const e of this.items.values()) if (e.timer) clearTimeout(e.timer);
    this.items.clear();
  }

  /** Repeats those changes on the drawing's current version. */
  moveTo(next: MarkStore) {
    for (const [id, e] of this.items) {
      if (!this.pending(e)) continue;
      if (e.gone) next.remove(id);
      else if (!e.created) next.add(e.mark);
      else if (next.items.has(id)) next.patch(id, e.dirty);
      // Deleted by someone else since: this person asked for it back, so it returns as a new mark.
      else next.add({ ...e.mark, id: newMarkId(), number: 0 });
    }
  }

  /** Takes in the server's marks, except where something here is newer. True when that changed anything. */
  async reconcile(load: () => Promise<PlanMark[] | null>): Promise<boolean> {
    const before = this.changes;
    const marks = await load();
    if (!marks || this.changes !== before) return false;
    let changed = false;
    const theirs = new Map(marks.map((m) => [m.id, m]));
    for (const [id, e] of this.items) {
      if (this.pending(e) || e.held) continue;
      const m = theirs.get(id);
      if (!m) this.items.delete(id);
      else if (!sameMark(m, e.mark)) e.mark = m;
      else continue;
      changed = true;
    }
    for (const m of marks) {
      if (this.items.has(m.id)) continue;
      this.items.set(m.id, entry(m, true));
      changed = true;
    }
    if (changed) this.emit();
    return changed;
  }

  /** Saves everything still waiting; false when something could not be saved. */
  async flush(): Promise<boolean> {
    this.retry();
    let last;
    do {
      last = this.queue;
      await last;
    } while (last !== this.queue);
    return !this.snap.unsaved;
  }

  private pending = (e: Entry) => !e.created || e.gone || e.busy || Object.keys(e.dirty).length > 0;

  private enqueue(id: string, quiet = false) {
    this.changes++;
    const e = this.items.get(id);
    if (e?.timer) clearTimeout(e.timer);
    if (e) {
      e.timer = null;
      if (!quiet) e.error = null;
    }
    this.queue = this.queue.then(() => this.sync(id));
    this.emit();
  }

  private async sync(id: string) {
    const e = this.items.get(id);
    if (!e || !this.pending(e)) return;
    if (e.timer) clearTimeout(e.timer);
    e.timer = null;
    const sent = e.dirty;
    const wasGone = e.gone;
    e.dirty = {};
    e.busy = true;
    const { planId: _p, number: _n, ...whole } = e.mark;
    let r: Awaited<ReturnType<MarkSend>>;
    try {
      r = wasGone ? await this.send(`/${id}`, "DELETE") : e.created ? await this.send(`/${id}`, "PATCH", sent) : await this.send("", "POST", whole);
    } catch {
      r = { status: 0 };
    }
    e.busy = false;
    this.changes++;
    const ok = r.status >= 200 && r.status < 300;
    if (wasGone && (ok || r.status === 404)) this.items.delete(id);
    else if (ok) {
      e.created = true;
      e.error = null;
      const s = r.data as PlanMark;
      // As the server stored it (number, colour, rounded position), under anything changed here since. Text stays
      // as typed: trimming a space at the end would fight with someone still writing.
      const { room, note, points } = e.mark;
      e.mark = { ...s, room, note, ...(e.held ? { points } : {}), ...e.dirty };
    } else if (r.status === 404 && e.created) {
      this.items.delete(id);
      this.vanished++;
    } else {
      // A failed delete shows the mark again but is still wanted: trying again deletes it.
      e.lost = r.status === 0 || r.status >= 500;
      e.dirty = { ...sent, ...e.dirty };
      e.error = r.error ?? "";
      if (r.status === 409 || r.status === 423) this.onStale();
    }
    this.emit();
  }

  private emit() {
    const all = [...this.items.entries()];
    const waiting = all.filter(([, e]) => this.pending(e));
    this.snap = {
      marks: all.filter(([, e]) => !e.gone || e.error !== null).map(([, e]) => e.mark),
      failed: Object.fromEntries(all.filter(([, e]) => e.error !== null).map(([id, e]) => [id, e.error!])),
      saving: waiting.some(([, e]) => e.error === null),
      unsaved: waiting.length > 0,
      vanished: this.vanished,
    };
    for (const f of this.listeners) f();
  }
}

const entry = (mark: PlanMark, created: boolean): Entry => ({ mark, created, gone: false, dirty: {}, busy: false, error: null, lost: false, held: false, timer: null });
const FIELDS = ["number", "surface", "level", "sampleType", "value"] as const;
const sameMark = (a: PlanMark, b: PlanMark) => FIELDS.every((k) => a[k] === b[k]) && a.room.trim() === b.room.trim() && a.note.trim() === b.note.trim() && JSON.stringify(a.points) === JSON.stringify(b.points);

/** Same shape as the server's ids: 16 URL-safe characters. */
export function newMarkId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_");
}
