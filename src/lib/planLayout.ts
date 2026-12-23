import { GEOMETRY, LEVEL_GLYPH, markCode, type PlanMark, type PlanPoint } from "./plans";
import { formatReading } from "./standard";
import type { Lang } from "./types";

/** Where signs and labels go on a drawing. Drawings are laid out 1000 units wide, whatever their pixel size. */
export const VIEW_W = 1000;
export const R = 11;
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
type XY = [number, number];

/** `compact`: the code only, for drawings shown small. */
export function labelText(m: PlanMark, lang: Lang, compact = false): string {
  const code = markCode(m);
  if (m.kind === "crack") return `${code} ${LEVEL_GLYPH[m.level]}`;
  return m.kind === "moisture" && m.value != null && !compact ? `${code} · ${formatReading(m.value, lang)}%` : code;
}

const labelWidth = (chars: number, unit: number) => (chars * 7.2 + 10) * unit;

export function labelBox(m: PlanMark, h: number, unit: number, text: string): Box | null {
  if (!text) return null;
  const pts = m.points.map(([x, y]): XY => [x * VIEW_W, y * h]);
  const g = GEOMETRY[m.kind];
  let x: number;
  let y: number;
  if (g === "point") [x, y] = [pts[1][0] + (R + 4) * unit, pts[1][1]];
  else if (g === "line") {
    const i = Math.floor((pts.length - 1) / 2);
    [x, y] = [(pts[i][0] + pts[i + 1][0]) / 2 + 9 * unit, (pts[i][1] + pts[i + 1][1]) / 2 - 15 * unit];
  } else [x, y] = [pts.reduce((n, p) => n + p[0], 0) / pts.length - 16 * unit, pts.reduce((n, p) => n + p[1], 0) / pts.length];
  const w = labelWidth(text.length, unit);
  // Keep the label on the sheet: to the left of the sign when there is no room on the right.
  const left = x + w > VIEW_W ? x - w - (g === "point" ? (R * 2 + 8) * unit : 0) : x;
  const half = 9 * unit;
  return { x: Math.max(0, left), y: Math.min(h - half * 2, Math.max(0, y - half)), w, h: half * 2 };
}

const around = ([x, y]: XY, r: number): Box => ({ x: x - r, y: y - r, w: r * 2, h: r * 2 });
const overlap = (a: Box, b: Box) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

/** Keeps a sign whole on the sheet. */
export function clampSign([x, y]: PlanPoint, h: number, unit: number): PlanPoint {
  const r = (R + 3) * unit;
  return [Math.min(1 - r / VIEW_W, Math.max(r / VIEW_W, x)), Math.min(1 - r / h, Math.max(r / h, y))];
}

const DIRECTIONS: XY[] = [[1, -1], [-1, -1], [1, 1], [-1, 1], [1, 0], [-1, 0], [0, -1], [0, 1]];

/** A free place beside the spot for a new sign and its label: the nearest that covers no other, else the least crowded. */
export function placeSign(spot: PlanPoint, mark: Pick<PlanMark, "kind" | "sampleType">, others: PlanMark[], h: number, unit: number, lang: Lang): PlanPoint {
  const compact = unit > COMPACT_FROM;
  const taken: Box[] = [around([spot[0] * VIEW_W, spot[1] * h], 5 * unit)];
  for (const m of others) {
    const b = labelBox(m, h, unit, labelText(m, lang, compact));
    if (b) taken.push(b);
    if (GEOMETRY[m.kind] === "point") taken.push(around([m.points[0][0] * VIEW_W, m.points[0][1] * h], 4 * unit), around([m.points[1][0] * VIEW_W, m.points[1][1] * h], (R + 2) * unit));
  }
  // A reading's value comes later: leave room for it.
  const sample = "R-12 · 12,5".slice(0, mark.kind === "moisture" && !compact ? undefined : 5);
  let best: { p: PlanPoint; cost: number } | null = null;
  for (const d of [34, 56, 82, 112]) {
    for (const [dx, dy] of DIRECTIONS) {
      const len = Math.hypot(dx, dy) / Math.SQRT2;
      const raw: PlanPoint = [spot[0] + ((dx / len) * d * unit) / VIEW_W, spot[1] + ((dy / len) * d * unit) / h];
      const p = clampSign(raw, h, unit);
      if (Math.hypot((p[0] - raw[0]) * VIEW_W, (p[1] - raw[1]) * h) > unit) continue; // would fall off the sheet
      const at: XY = [p[0] * VIEW_W, p[1] * h];
      const label = labelBox({ kind: mark.kind, points: [spot, p] } as PlanMark, h, unit, sample)!;
      const mine = [around(at, (R + 2) * unit), label];
      const cost = mine.reduce((n, a) => n + taken.reduce((k, b) => k + overlap(a, b), 0), 0);
      if (cost === 0) return p;
      if (!best || cost < best.cost) best = { p, cost };
    }
  }
  return best?.p ?? clampSign([spot[0] + (34 * unit) / VIEW_W, spot[1]], h, unit);
}

/** Drawing units per screen pixel from which labels show the code only. */
export const COMPACT_FROM = 1.9;
