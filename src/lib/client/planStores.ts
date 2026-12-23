import type { PlanMark, PlanSheet, PlanStatus } from "../plans";
import { MarkStore, type MarkSend } from "./markStore";

/** What a store needs from the page that shows it; the last page to show it answers. */
export interface StoreLink {
  headers: Record<string, string>;
  /** The error text in the reader's language, or null for "no connection". */
  text: (error: { is: string; en: string } | null | undefined, offline: boolean) => string;
  /** The drawing was sent, reviewed or signed elsewhere. */
  stale: () => void;
  /** The drawing was deleted elsewhere. */
  gone: () => void;
}
interface Held {
  planId: string;
  key: string;
  store: MarkStore;
  scope: string;
  /** A newer version of the drawing has replaced this one: what it still holds can't be saved as it is. */
  retired: boolean;
  /** The whole inspection has closed: nothing more can be saved. */
  closed: boolean;
}

/**
 * Stores outlive the page: a change that couldn't be saved is still there, and still tried again, after a visit
 * to another page of the app. Browser only; on the server one visitor's marks must never reach another.
 */
const held = new Map<string, Held>();
/** By scope and drawing, not by store: a drawing's store may be made after the page has said how to reach the server. */
const links = new Map<string, StoreLink>();
const RETRY_MS = 15_000;

const versionKey = (scope: string, p: Pick<PlanSheet, "id" | "status" | "submittedAt">) => `${scope}|${p.id}|${p.status}|${p.submittedAt ?? ""}`;

export function planStore(scope: string, p: PlanSheet): MarkStore {
  const key = versionKey(scope, p);
  const known = held.get(key);
  if (known) return known.store;
  const h: Held = { planId: p.id, scope, key, retired: false, closed: false, store: null! };
  h.store = new MarkStore(p.marks, sender(h), () => linkOf(h)?.stale());
  if (typeof window === "undefined") return h.store;
  watch();
  for (const o of held.values()) {
    if (o.planId !== p.id || !o.key.startsWith(`${scope}|`)) continue;
    o.retired = true;
    if (!o.store.getSnapshot().unsaved) held.delete(o.key);
  }
  held.set(key, h);
  return h.store;
}

export function linkStore(scope: string, p: PlanSheet, link: StoreLink) {
  links.set(`${scope}|${p.id}`, link);
}
const linkOf = (h: Held) => links.get(`${h.scope}|${h.planId}`);

/** Before an inspection is sent: is every mark on its drawings saved? */
export async function flushPlans(scope: string): Promise<boolean> {
  // An older version is never sent again, so it wouldn't notice that its drawing has been deleted: ask.
  for (const h of [...held.values()]) {
    if (h.scope !== scope || !h.retired || !h.store.getSnapshot().unsaved) continue;
    const res = await fetch(`/api/plans/${h.planId}/marks`, { headers: linkOf(h)?.headers, cache: "no-store" }).catch(() => null);
    if (res?.status === 410) forgetPlan(h.planId);
  }
  const mine = [...held.values()].filter((h) => h.scope === scope);
  const saved = await Promise.all(mine.map((h) => (h.retired ? !h.store.getSnapshot().unsaved : h.store.flush())));
  return saved.every(Boolean);
}

/** Drawings with something unsaved, so the page can point at them. */
export const unsavedPlans = (scope: string): string[] => [...new Set([...held.values()].filter((h) => h.scope === scope && !h.closed && h.store.getSnapshot().unsaved).map((h) => h.planId))];

/** Lets go of drawings that no longer exist; true when unsaved work went with one. */
export function keepOnly(scope: string, planIds: string[]): boolean {
  const gone = [...held.values()].filter((h) => h.scope === scope && !planIds.includes(h.planId));
  const unsaved = gone.some((h) => h.store.getSnapshot().unsaved);
  for (const h of gone) forgetPlan(h.planId);
  return unsaved;
}

/** The inspection has closed: tell about everything still unsaved on any of its drawings. */
function closeScope(scope: string) {
  for (const h of held.values()) {
    if (h.scope !== scope || h.closed) continue;
    h.closed = true;
    h.store.subscribe(tellLost);
  }
  tellLost();
}

type Unsent = ReturnType<MarkStore["unsent"]>;
export const NONE_LOST: Unsent = [];
let lost = NONE_LOST;
const lostListeners = new Set<() => void>();
export const lostMarks = () => lost;
export function onLostMarks(f: () => void) {
  lostListeners.add(f);
  return () => void lostListeners.delete(f);
}
function tellLost() {
  const now = [...held.values()].filter((h) => h.closed).flatMap((h) => h.store.unsent());
  lost = now.length ? now : NONE_LOST;
  for (const f of lostListeners) f();
}
export function dropLost() {
  for (const h of [...held.values()]) if (h.closed) held.delete(h.key);
  tellLost();
}

/** Changes made to an earlier version of this drawing that never reached the server. */
export const leftovers = (scope: string, p: PlanSheet): MarkStore[] =>
  [...held.values()].filter((h) => h.planId === p.id && h.retired && h.key.startsWith(`${scope}|`) && h.key !== versionKey(scope, p) && h.store.getSnapshot().unsaved).map((h) => h.store);

export function dropStores(stores: MarkStore[]) {
  for (const h of [...held.values()]) if (stores.includes(h.store)) held.delete(h.key);
}

export function forgetPlan(planId: string) {
  for (const h of [...held.values()]) {
    if (h.planId !== planId) continue;
    h.store.stop();
    held.delete(h.key);
  }
}

export type PullResult = "same" | "changed" | "stale" | "failed";

/** Brings in what others have done to the drawing since. */
export async function pullPlan(store: MarkStore, p: PlanSheet, link: StoreLink): Promise<PullResult> {
  let result: PullResult = "failed";
  const changed = await store.reconcile(async () => {
    const res = await fetch(`/api/plans/${p.id}/marks`, { headers: link.headers, cache: "no-store" }).catch(() => null);
    if (res?.status === 410) {
      link.gone();
      result = "stale";
    }
    if (res?.status === 423) {
      const h = [...held.values()].find((x) => x.store === store);
      if (h) closeScope(h.scope);
      link.stale();
      result = "stale";
    }
    if (!res?.ok) return null;
    const now = (await res.json()) as { status: PlanStatus; submittedAt: string | null; marks: PlanMark[] };
    if (now.status !== p.status || now.submittedAt !== p.submittedAt) {
      link.stale();
      result = "stale";
      return null;
    }
    result = "same";
    return now.marks;
  });
  return changed ? "changed" : result;
}

const sender =
  (h: Held): MarkSend =>
  async (path, method, body) => {
    const link = linkOf(h);
    try {
      const res = await fetch(`/api/plans/${h.planId}/marks${path}`, {
        method,
        headers: { ...link?.headers, ...(body ? { "Content-Type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      const data = res.status === 204 ? null : await res.json().catch(() => null);
      if (res.status === 410) link?.gone();
      if (res.status === 423) closeScope(h.scope);
      return { status: res.status, data, error: res.ok ? undefined : link?.text(data?.error, false) };
    } catch {
      return { status: 0, error: link?.text(null, true) };
    }
  };

let watching = false;
function watch() {
  if (watching) return;
  watching = true;
  const live = () => [...held.values()].filter((h) => !h.retired).map((h) => h.store);
  window.addEventListener("beforeunload", (e) => {
    if ([...held.values()].some((h) => !h.closed && h.store.getSnapshot().unsaved)) e.preventDefault();
  });
  window.addEventListener("online", () => live().forEach((s) => s.retryLost()));
  setInterval(() => live().forEach((s) => s.retryLost()), RETRY_MS);
}
