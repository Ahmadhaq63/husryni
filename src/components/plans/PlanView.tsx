/**
 * A drawing with its marks, its legend and the list of marks. No hooks: used by the report (server) and the editor.
 * Styles: src/styles/plans.css. The signs are explained in src/lib/plans.ts.
 */
import type { ReactNode } from "react";
import { getDict } from "@/lib/i18n";
import {
  BLOCKED_COLOR,
  GEOMETRY,
  KIND_LABEL,
  LEVEL_FILL,
  LEVEL_TEXT,
  levelLabel,
  markCode,
  markPrefix,
  PREFIX_LABEL,
  SAMPLE_LABEL,
  SURFACE_COLOR,
  SURFACE_LABEL,
  SURFACES,
  type MarkLevel,
  type Plan,
  type PlanMark,
  type PlanPoint,
  type Surface,
} from "@/lib/plans";
import { labelBox, labelText, R, VIEW_W } from "@/lib/planLayout";
import { formatReading } from "@/lib/standard";
import type { Lang } from "@/lib/types";

export const viewHeight = (p: Pick<Plan, "width" | "height">) => (VIEW_W * p.height) / p.width;

const GLYPH: Partial<Record<MarkLevel, string>> = { ok: "M-4.6 0.4L-1.4 3.7L4.7 -3.5", watch: "M0 -5.3V1M0 4.7V4.8", bad: "M-3.9 -3.9L3.9 3.9M3.9 -3.9L-3.9 3.9" };
/** The surface's shape around (0, 0), its colour, and the result as a glyph for anyone who can't tell the colours apart. */
function Shape({ surface, level, unit = 1, missing = false }: { surface: Surface; level: MarkLevel; unit?: number; missing?: boolean }) {
  const style = { fill: LEVEL_FILL[level], stroke: "#0d2621", strokeWidth: 2, strokeDasharray: level === "pending" ? "3 2" : undefined };
  const glyph = GLYPH[level];
  const inTriangle = surface === "ceiling" ? "translate(0 2.6) scale(0.82)" : undefined;
  return (
    <g transform={unit === 1 ? undefined : `scale(${unit.toFixed(3)})`}>
      {surface === "wall" ? (
        <rect x={-R * 0.92} y={-R * 0.92} width={R * 1.84} height={R * 1.84} {...style} />
      ) : surface === "ceiling" ? (
        <path d={`M0 ${-R * 1.2} L${R * 1.2} ${R * 0.9} L${-R * 1.2} ${R * 0.9} Z`} strokeLinejoin="round" {...style} />
      ) : (
        <circle r={R} {...style} />
      )}
      {glyph && <path d={glyph} transform={inTriangle} fill="none" stroke={LEVEL_TEXT[level]} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />}
      {missing && (
        <text y="4.6" textAnchor="middle" fontSize="13" fontWeight="700" fill="#0d2621" transform={inTriangle}>
          ?
        </text>
      )}
    </g>
  );
}
const noValue = (m: PlanMark) => m.kind === "moisture" && m.value == null;

export function PlanDefs({ id }: { id: string }) {
  return (
    <defs>
      <pattern id={`${id}-floor`} width="12" height="12" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width="12" height="12" fill={SURFACE_COLOR.floor} fillOpacity="0.2" />
        <rect width="3.5" height="12" fill={SURFACE_COLOR.floor} fillOpacity="0.75" />
      </pattern>
      <pattern id={`${id}-ceiling`} width="12" height="12" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width="12" height="12" fill={SURFACE_COLOR.ceiling} fillOpacity="0.16" />
        <path d="M0 1.2H12M1.2 0V12" stroke={SURFACE_COLOR.ceiling} strokeWidth="2" strokeOpacity="0.75" />
      </pattern>
      <pattern id={`${id}-blocked`} width="10" height="10" patternUnits="userSpaceOnUse">
        <rect width="10" height="10" fill={BLOCKED_COLOR} fillOpacity="0.28" />
        <circle cx="5" cy="5" r="1.5" fill={BLOCKED_COLOR} />
      </pattern>
    </defs>
  );
}

const pathOf = (pts: [number, number][]) => pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");

/** One mark without its label. `unit` keeps signs the same size on screen while the drawing is zoomed. */
export function MarkSign({ mark, h, defs, unit = 1, selected = false }: { mark: PlanMark; h: number; defs: string; unit?: number; selected?: boolean }) {
  const pts = mark.points.map(([x, y]: PlanPoint): [number, number] => [x * VIEW_W, y * h]);
  const geometry = GEOMETRY[mark.kind];
  const halo = selected ? { stroke: "#2fb5a0", strokeOpacity: 0.55, fill: "none" } : null;
  if (geometry === "point") {
    const [spot, badge] = pts;
    return (
      <>
        <path d={pathOf([spot, badge])} stroke="#0d2621" strokeWidth={1.6 * unit} fill="none" />
        <circle cx={spot[0]} cy={spot[1]} r={3.6 * unit} fill="#0d2621" stroke="#fff" strokeWidth={unit} />
        {halo && <circle cx={badge[0]} cy={badge[1]} r={(R + 7) * unit} {...halo} strokeWidth={5 * unit} />}
        <g transform={`translate(${badge[0].toFixed(1)} ${badge[1].toFixed(1)})`}>
          <Shape surface={mark.surface} level={mark.level} unit={unit} missing={noValue(mark)} />
        </g>
      </>
    );
  }
  if (geometry === "line") {
    const d = pathOf(pts);
    return (
      <>
        {halo && <path d={d} {...halo} strokeWidth={22 * unit} strokeLinecap="round" strokeLinejoin="round" />}
        {mark.kind === "strip" ? (
          <>
            <path d={d} stroke={SURFACE_COLOR.wall} strokeWidth={11 * unit} strokeOpacity="0.88" fill="none" strokeLinejoin="round" />
            <path d={d} stroke="#fff" strokeWidth={2.4 * unit} strokeDasharray={`${3 * unit} ${6 * unit}`} fill="none" />
          </>
        ) : (
          <>
            <path d={d} stroke="#fff" strokeWidth={6 * unit} fill="none" strokeLinejoin="round" />
            <path d={d} stroke={LEVEL_FILL[mark.level]} strokeWidth={3.4 * unit} strokeDasharray={`${9 * unit} ${4 * unit}`} fill="none" strokeLinejoin="round" />
          </>
        )}
      </>
    );
  }
  const color = mark.kind === "blocked" ? BLOCKED_COLOR : SURFACE_COLOR[mark.surface];
  return (
    <>
      {halo && <path d={`${pathOf(pts)} Z`} {...halo} strokeWidth={9 * unit} strokeLinejoin="round" />}
      <path d={`${pathOf(pts)} Z`} fill={`url(#${defs}-${mark.kind === "blocked" ? "blocked" : mark.surface})`} stroke={color} strokeWidth={2 * unit} strokeLinejoin="round" />
    </>
  );
}

/** The mark's number. Drawn after every sign, so no sign ever covers one. */
export function MarkLabel({ mark, h, lang, unit = 1, compact = false }: { mark: PlanMark; h: number; lang: Lang; unit?: number; compact?: boolean }) {
  const text = labelText(mark, lang, compact);
  const b = labelBox(mark, h, unit, text);
  if (!b) return null;
  return (
    <g className="pl-label">
      <rect x={b.x} y={b.y} width={b.w} height={b.h} rx={4 * unit} fill="#fff" fillOpacity="0.94" stroke="#0d2621" strokeWidth={unit} />
      <text x={b.x + b.w / 2} y={b.y + 13.3 * unit} textAnchor="middle" fontSize={12 * unit} fontWeight="650" fill="#0d2621">
        {text}
      </text>
    </g>
  );
}

const ORDER = { area: 0, line: 1, point: 2 } as const;
/** Areas below lines below points, so small signs are never hidden. */
export const drawOrder = (marks: PlanMark[]) => [...marks].sort((a, b) => ORDER[GEOMETRY[a.kind]] - ORDER[GEOMETRY[b.kind]]);

/** The result's colour and glyph beside its words. */
function LevelDot({ level }: { level: MarkLevel }) {
  return (
    <svg className="pl-dot" viewBox="-12 -12 24 24" aria-hidden>
      <Shape surface="wall" level={level} />
    </svg>
  );
}

function Sign({ children, title }: { children: ReactNode; title: string }) {
  return (
    <li>
      <svg viewBox="-16 -16 32 32" width="22" height="22" aria-hidden>
        {children}
      </svg>
      {title}
    </li>
  );
}

/** What the signs mean. In the report only the ones on the drawing; in the editor all of them. */
export function PlanLegend({ marks, lang, id }: { marks: PlanMark[] | null; lang: Lang; id: string }) {
  const t = getDict(lang);
  const has = (f: (m: PlanMark) => boolean) => !marks || marks.some(f);
  const point = (m: PlanMark) => GEOMETRY[m.kind] === "point";
  const defs = `lg-${id}`;
  const levels = (["ok", "watch", "bad", "pending"] as const).filter((l) => has((m) => m.level === l));
  const used = new Set(marks?.map(markPrefix));
  const codes = Object.keys(PREFIX_LABEL).filter((k) => !marks || used.has(k));
  return (
    <div className="pl-legend">
      <h4 className="rp-label">{t.plLegend}</h4>
      <ul>
        {SURFACES.filter((s) => has((m) => point(m) && m.surface === s)).map((s) => (
          <Sign key={s} title={SURFACE_LABEL[s][lang]}>
            <Shape surface={s} level="none" />
          </Sign>
        ))}
        {levels.map((l) => (
          <li key={l}>
            <LevelDot level={l} />
            {{ ok: t.plLevelOk, watch: t.plLevelWatch, bad: t.plLevelBad, pending: t.plLevelPending }[l]}
          </li>
        ))}
        {has(noValue) && (
          <Sign title={levelLabel("moisture", "none")[lang]}>
            <Shape surface="floor" level="none" missing />
          </Sign>
        )}
        {has((m) => m.kind === "strip") && (
          <Sign title={KIND_LABEL.strip[lang]}>
            <path d="M-14 0H14" stroke={SURFACE_COLOR.wall} strokeWidth="11" />
            <path d="M-14 0H14" stroke="#fff" strokeWidth="2.4" strokeDasharray="3 6" />
          </Sign>
        )}
        {(["floor", "ceiling"] as const)
          .filter((s) => has((m) => m.kind === "area" && m.surface === s))
          .map((s) => (
            <Sign key={`a-${s}`} title={`${KIND_LABEL.area[lang]}: ${SURFACE_LABEL[s][lang].toLowerCase()}`}>
              <PlanDefs id={`${defs}-${s}`} />
              <rect x="-14" y="-10" width="28" height="20" fill={`url(#${defs}-${s}-${s})`} stroke={SURFACE_COLOR[s]} strokeWidth="2" />
            </Sign>
          ))}
        {has((m) => m.kind === "blocked") && (
          <Sign title={KIND_LABEL.blocked[lang]}>
            <PlanDefs id={`${defs}-b`} />
            <rect x="-14" y="-10" width="28" height="20" fill={`url(#${defs}-b-blocked)`} stroke={BLOCKED_COLOR} strokeWidth="2" />
          </Sign>
        )}
        {has((m) => m.kind === "crack") && (
          <Sign title={t.plCrackLegend}>
            <path d="M-14 4L-5 -4" stroke={LEVEL_FILL.ok} strokeWidth="3.4" />
            <path d="M-4.5 -4L4.5 4" stroke={LEVEL_FILL.watch} strokeWidth="3.4" />
            <path d="M5 4L14 -4" stroke={LEVEL_FILL.bad} strokeWidth="3.4" />
          </Sign>
        )}
      </ul>
      <p className="pl-legend__codes">{codes.map((k) => `${k} ${PREFIX_LABEL[k][lang]}`).join(" · ")}</p>
    </div>
  );
}

/** Result in words, so the drawing never relies on colour alone. */
export function markResult(m: PlanMark, lang: Lang): string {
  if (m.kind === "moisture") return m.value == null ? levelLabel(m.kind, "none")[lang] : `${formatReading(m.value, lang)} % WME · ${levelLabel(m.kind, m.level)[lang]}`;
  return m.level === "none" ? "" : levelLabel(m.kind, m.level)[lang];
}
export const markTitle = (m: PlanMark, lang: Lang) => (m.kind === "sample" && m.sampleType ? SAMPLE_LABEL[m.sampleType][lang] : KIND_LABEL[m.kind][lang]);

export function PlanMarkTable({ marks, lang }: { marks: PlanMark[]; lang: Lang }) {
  const t = getDict(lang);
  return (
    <div className="table-responsive">
      <table className="rp-table pl-table">
        <thead>
          <tr>
            <th scope="col">{t.plNo}</th>
            <th scope="col">{t.plWhat}</th>
            <th scope="col">{t.plWhere}</th>
            <th scope="col">{t.plResult}</th>
          </tr>
        </thead>
        <tbody>
          {marks.map((m) => (
            <tr key={m.id}>
              <td className="pl-table__code">{markCode(m) || "—"}</td>
              <td>
                <div className="rp-table__title">{markTitle(m, lang)}</div>
                {m.note && <div className="rp-table__sub">{m.note}</div>}
              </td>
              <td className="pl-table__where">
                {m.room || "—"}
                {m.kind !== "blocked" && <div className="rp-table__sub">{SURFACE_LABEL[m.surface][lang]}</div>}
              </td>
              <td className="pl-table__result">
                {m.level !== "none" && <LevelDot level={m.level} />}
                {markResult(m, lang) || "—"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
