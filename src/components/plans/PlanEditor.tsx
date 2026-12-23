"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { drawOrder, MarkLabel, markResult, MarkSign, markTitle, PlanDefs, PlanLegend, viewHeight } from "./PlanView";
import { newMarkId, type MarkSnap, type MarkStore } from "@/lib/client/markStore";
import { getDict } from "@/lib/i18n";
import { clampSign, COMPACT_FROM, placeSign, VIEW_W } from "@/lib/planLayout";
import {
  GEOMETRY,
  KIND_HINT,
  KIND_LABEL,
  LEVEL_CHOICES,
  levelLabel,
  MARK_KINDS,
  markCode,
  MAX_POINTS,
  normalizeMark,
  SAMPLE_LABEL,
  SAMPLE_TYPES,
  SURFACE_LABEL,
  SURFACES,
  type MarkKind,
  type MarkLevel,
  type PlanMark,
  type PlanPoint,
  type PlanSheet,
  type SampleType,
  type Surface,
} from "@/lib/plans";
import type { Lang } from "@/lib/types";

type Tool = "select" | MarkKind;
const TOOL_ICON: Record<Tool, string> = {
  select: "bi-cursor",
  moisture: "bi-moisture",
  sample: "bi-eyedropper",
  visible: "bi-eye",
  strip: "bi-slash-lg",
  crack: "bi-lightning",
  area: "bi-bounding-box",
  blocked: "bi-slash-circle",
};
const SURFACE_ICON: Record<Surface, string> = { floor: "bi-circle", wall: "bi-square", ceiling: "bi-triangle" };
const ZOOMS = [1, 1.5, 2, 3, 4];
const TYPING_MS = 700;

const clamp = (n: number) => Math.min(1, Math.max(0, n));
const ARROWS: Record<string, PlanPoint> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
type Drag =
  | { type: "vertex"; mark: PlanMark; index: number }
  | { type: "move"; mark: PlanMark; from: PlanPoint; moved: boolean }
  | { type: "line"; points: PlanPoint[] }
  | { type: "box"; from: PlanPoint; to: PlanPoint };

export default function PlanEditor({
  plan,
  lang,
  editable,
  store,
  snap,
  focus,
}: {
  plan: PlanSheet;
  lang: Lang;
  editable: boolean;
  store: MarkStore;
  snap: MarkSnap;
  /** Ask the editor to open this mark; a new object asks again. */
  focus: { id: string } | null;
}) {
  const t = getDict(lang);
  const { marks, failed } = snap;
  const [tool, setTool] = useState<Tool>("select");
  const [surface, setSurface] = useState<Surface>("floor");
  const [selected, setSelected] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [outline, setOutline] = useState<PlanPoint[]>([]);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [unit, setUnit] = useState(1);
  /** The keyboard's place on the sheet while a tool is active. */
  const [cursor, setCursor] = useState<PlanPoint | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const form = useRef<HTMLDivElement>(null);
  const h = viewHeight(plan);
  const defs = `ed-${plan.id}`;
  const current = marks.find((m) => m.id === selected) ?? null;
  const failures = Object.keys(failed).length;

  // Signs keep one size on screen: how many drawing units is a CSS pixel?
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const measure = () => setUnit(Math.min(3, VIEW_W / Math.max(1, el.getBoundingClientRect().width)));
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, []);

  function add(kind: MarkKind, points: PlanPoint[]) {
    const mark = normalizeMark<PlanMark>({
      id: newMarkId(),
      planId: plan.id,
      number: 0,
      kind,
      surface: kind === "area" && surface === "wall" ? "floor" : surface,
      level: kind === "sample" ? "pending" : "watch",
      sampleType: null,
      points,
      value: null,
      room: current?.room ?? "",
      note: "",
    });
    store.add(mark);
    setSelected(mark.id);
  }
  const addPoint = (kind: MarkKind, spot: PlanPoint) => add(kind, [spot, placeSign(spot, { kind, sampleType: null }, marks, h, unit, lang)]);

  function remove(mark: PlanMark) {
    store.remove(mark.id);
    setSelected(null);
  }

  // ---------------------------------------------------------------- pointer

  const at = (e: { clientX: number; clientY: number }): PlanPoint => {
    const b = svg.current!.getBoundingClientRect();
    return [clamp((e.clientX - b.left) / b.width), clamp((e.clientY - b.top) / b.height)];
  };
  const px = (a: PlanPoint, b: PlanPoint) => {
    const r = svg.current!.getBoundingClientRect();
    return Math.hypot((a[0] - b[0]) * r.width, (a[1] - b[1]) * r.height);
  };

  /** Walls run straight: a nearly level or upright line snaps to it. */
  function straight(a: PlanPoint, b: PlanPoint): PlanPoint {
    const dx = Math.abs(b[0] - a[0]) * VIEW_W;
    const dy = Math.abs(b[1] - a[1]) * h;
    if (dy < dx * 0.09) return [b[0], a[1]];
    if (dx < dy * 0.09) return [a[0], b[1]];
    return b;
  }

  function closeOutline() {
    if (outline.length >= 3 && (tool === "area" || tool === "blocked")) add(tool, outline);
    setOutline([]);
  }
  function corner(p: PlanPoint) {
    if (outline.length >= 3 && px(p, outline[0]) < 16) closeOutline();
    else if (outline.length < MAX_POINTS) setOutline([...outline, p]);
  }

  /** A press that began on the sheet. A mark is placed only where the same press ends. */
  const press = useRef<{ id: number; at: PlanPoint } | null>(null);
  const touches = useRef(new Map<number, { x: number; y: number }>());
  /** Two fingers move and zoom the sheet; they never draw, and neither does what is left of them. */
  const pinch = useRef<{ dist: number; zoom: number } | null>(null);
  const twoFingers = () => {
    const [a, b] = [...touches.current.values()];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) };
  };

  function touchDown(e: React.PointerEvent) {
    if (e.pointerType !== "touch") return;
    if (e.isPrimary) {
      touches.current.clear();
      pinch.current = null;
    }
    touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.current.size === 2) {
      cancel();
      pinch.current = { dist: twoFingers().dist, zoom };
    }
    if (pinch.current) e.stopPropagation();
  }
  function touchUp(e: React.PointerEvent) {
    touches.current.delete(e.pointerId);
    if (touches.current.size === 0) pinch.current = null;
  }

  function down(e: React.PointerEvent<SVGSVGElement>) {
    setCursor(null);
    if (!editable || e.button !== 0) return;
    const p = at(e);
    if (tool === "select") {
      setSelected(null);
      return;
    }
    svg.current!.setPointerCapture(e.pointerId);
    press.current = { id: e.pointerId, at: p };
    if (GEOMETRY[tool] === "line") setDrag({ type: "line", points: [p, p] });
    else if (GEOMETRY[tool] === "area" && outline.length === 0) setDrag({ type: "box", from: p, to: p });
  }

  function grab(e: React.PointerEvent, mark: PlanMark) {
    if (tool !== "select") return;
    e.stopPropagation();
    const again = selected === mark.id;
    setSelected(mark.id);
    // By touch the first tap picks a mark, so a swipe that starts on one still scrolls.
    if (!editable || e.button !== 0 || (e.pointerType === "touch" && !again)) return;
    svg.current!.setPointerCapture(e.pointerId);
    setDrag({ type: "move", mark, from: at(e), moved: false });
  }

  function grabVertex(e: React.PointerEvent, mark: PlanMark, index: number) {
    e.stopPropagation();
    if (!editable || e.button !== 0) return;
    svg.current!.setPointerCapture(e.pointerId);
    setDrag({ type: "vertex", mark, index });
  }

  /** Where a mark goes when moved by (dx, dy). A sign moves alone and keeps pointing at its spot; the rest move whole, inside the sheet. */
  function shifted(mark: PlanMark, dx: number, dy: number): PlanPoint[] {
    const own = mark.points;
    if (GEOMETRY[mark.kind] === "point") return [own[0], clampSign([own[1][0] + dx, own[1][1] + dy], h, unit)];
    const lim = (d: number, k: 0 | 1) => Math.min(1 - Math.max(...own.map((q) => q[k])), Math.max(-Math.min(...own.map((q) => q[k])), d));
    return own.map((q) => [q[0] + lim(dx, 0), q[1] + lim(dy, 1)]);
  }

  function move(e: React.PointerEvent) {
    const held = touches.current.get(e.pointerId);
    if (held && pinch.current && touches.current.size === 2) {
      const was = twoFingers();
      touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const now = twoFingers();
      scroller.current?.scrollBy(was.x - now.x, was.y - now.y);
      const next = Math.min(4, Math.max(1, (pinch.current.zoom * now.dist) / pinch.current.dist));
      if (Math.abs(next - zoom) > 0.04) zoomTo(next, at({ clientX: now.x, clientY: now.y }), now);
      return;
    }
    if (held) touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (!drag) return;
    const p = at(e);
    if (drag.type === "line") {
      if (tool === "strip") setDrag({ ...drag, points: [drag.points[0], straight(drag.points[0], p)] });
      else {
        const last = drag.points[drag.points.length - 2];
        const pts = drag.points.slice(0, -1);
        // A crack follows the finger, one corner every 14 px.
        setDrag({ ...drag, points: px(last, p) > 14 && pts.length < MAX_POINTS - 1 ? [...pts, p, p] : [...pts, p] });
      }
    } else if (drag.type === "box") setDrag({ ...drag, to: p });
    else if (drag.type === "vertex") {
      store.show(
        drag.mark.id,
        drag.mark.points.map((q, i) => (i === drag.index ? p : q)),
      );
    } else {
      if (!drag.moved && px(drag.from, p) < 4) return;
      if (!drag.moved) setDrag({ ...drag, moved: true });
      store.show(drag.mark.id, shifted(drag.mark, p[0] - drag.from[0], p[1] - drag.from[1]));
    }
  }

  function up(e: React.PointerEvent) {
    const began = press.current?.id === e.pointerId ? press.current.at : null;
    press.current = null;
    const p = at(e);
    const d = drag;
    setDrag(null);
    if (!d) {
      if (!editable || tool === "select" || !began || px(began, p) > 10) return;
      if (GEOMETRY[tool] === "point") addPoint(tool, p);
      else if (GEOMETRY[tool] === "area") corner(p);
      return;
    }
    if (d.type === "line") {
      if (px(d.points[0], d.points[d.points.length - 1]) > 8 || d.points.length > 3) add(tool as MarkKind, d.points);
    } else if (d.type === "box") {
      if (px(d.from, d.to) > 14) add(tool as MarkKind, [d.from, [d.to[0], d.from[1]], d.to, [d.from[0], d.to[1]]]);
      else setOutline([d.from]);
    } else if (d.type === "vertex" || d.moved) {
      const now = marks.find((m) => m.id === d.mark.id);
      if (now) store.patch(now.id, { points: now.points });
    }
  }

  function cancel() {
    press.current = null;
    if (drag && (drag.type === "vertex" || drag.type === "move")) store.show(drag.mark.id, drag.mark.points, false);
    setDrag(null);
  }

  // ---------------------------------------------------------------- zoom

  /** After a zoom, this spot on the sheet goes back to this place in the window. */
  const anchor = useRef<{ p: PlanPoint; x: number; y: number } | null>(null);
  function zoomTo(next: number, p?: PlanPoint, place?: { x: number; y: number }) {
    const s = scroller.current!.getBoundingClientRect();
    const middle = { x: s.left + s.width / 2, y: s.top + s.height / 2 };
    const spot = p ?? (current ? current.points[current.points.length - 1] : at({ clientX: middle.x, clientY: middle.y }));
    anchor.current = { p: spot, ...(place ? { x: place.x, y: place.y } : middle) };
    setZoom(next);
  }
  useLayoutEffect(() => {
    const a = anchor.current;
    anchor.current = null;
    if (!a || !svg.current) return;
    const r = svg.current.getBoundingClientRect();
    scroller.current?.scrollBy(r.left + a.p[0] * r.width - a.x, r.top + a.p[1] * r.height - a.y);
  }, [zoom]);

  // ---------------------------------------------------------------- keyboard

  /** The middle of what is on screen, where the keyboard's pointer starts. */
  function middle(): PlanPoint {
    const s = scroller.current!;
    return [clamp((s.scrollLeft + s.clientWidth / 2) / s.scrollWidth), clamp((s.scrollTop + s.clientHeight / 2) / s.scrollHeight)];
  }
  /** Scrolls a zoomed drawing just enough to keep this spot in view. */
  function reveal([x, y]: PlanPoint) {
    const s = scroller.current!;
    const near = (at: number, from: number, size: number) => {
      const m = Math.min(60, size / 4);
      return Math.min(at - m, Math.max(at + m - size, from));
    };
    s.scrollTo({ left: near(x * s.scrollWidth, s.scrollLeft, s.clientWidth), top: near(y * s.scrollHeight, s.scrollTop, s.clientHeight), behavior: "instant" });
  }

  function key(e: React.KeyboardEvent) {
    const arrow = ARROWS[e.key];
    const drawingKind = tool === "select" ? null : tool;
    if (e.key === "Escape") {
      setOutline([]);
      setSelected(null);
      setCursor(null);
    } else if ((e.key === "Delete" || e.key === "Backspace") && current && editable) {
      e.preventDefault();
      remove(current);
    } else if (arrow && editable && (drawingKind || current)) {
      e.preventDefault();
      const step = e.shiftKey ? 0.05 : 0.01;
      const [dx, dy] = [arrow[0] * step, (arrow[1] * step * VIEW_W) / h];
      if (drawingKind) {
        const [x, y] = cursor ?? middle();
        const to: PlanPoint = [clamp(x + dx), clamp(y + dy)];
        setCursor(to);
        reveal(to);
      } else if (current) {
        const points = shifted(current, dx, dy);
        store.patch(current.id, { points }, TYPING_MS);
        reveal(points[points.length - 1]);
      }
    } else if ((e.key === "Enter" || e.key === " ") && editable && drawingKind) {
      e.preventDefault();
      const p = cursor ?? middle();
      setCursor(p);
      if (GEOMETRY[drawingKind] === "point") addPoint(drawingKind, p);
      else if (GEOMETRY[drawingKind] === "area") corner(p);
      else if (outline.length === 0) setOutline([p]);
      else {
        add(drawingKind, [outline[0], drawingKind === "strip" ? straight(outline[0], p) : p]);
        setOutline([]);
      }
    }
  }

  const choose = (next: Tool) => {
    setTool(next);
    setOutline([]);
    setCursor(null);
    if (next !== "select") setSelected(null);
    if (next === "sample" || next === "visible") setSurface("wall");
    if (next === "area") setSurface("floor");
  };

  /** Open a mark chosen away from the drawing: show where it is, and its form. */
  const wantForm = useRef(false);
  function goTo(id: string) {
    setTool("select");
    setOutline([]);
    setSelected(id);
    wantForm.current = true;
    const s = scroller.current;
    const m = marks.find((x) => x.id === id);
    if (s && m) s.scrollTo({ left: m.points[0][0] * s.scrollWidth - s.clientWidth / 2, top: m.points[0][1] * s.scrollHeight - s.clientHeight / 2 });
  }
  useEffect(() => {
    if (wantForm.current && selected) form.current?.scrollIntoView({ block: "nearest" });
    wantForm.current = false;
  });
  const [shown, setShown] = useState(focus);
  if (focus !== shown) {
    setShown(focus);
    if (focus) {
      setTool("select");
      setOutline([]);
      setSelected(focus.id);
    }
  }
  useEffect(() => {
    if (focus) form.current?.scrollIntoView({ block: "center" });
  }, [focus]);

  // ---------------------------------------------------------------- view

  const drawing = tool !== "select";
  const surfaceChoices: readonly Surface[] = tool === "area" ? ["floor", "ceiling"] : SURFACES;
  const showSurface = drawing && (GEOMETRY[tool as MarkKind] === "point" || tool === "area");
  const ghost: PlanPoint[] =
    drag?.type === "line" ? drag.points : drag?.type === "box" ? [drag.from, [drag.to[0], drag.from[1]], drag.to, [drag.from[0], drag.to[1]], drag.from] : outline;
  const hint = drawing ? KIND_HINT[tool as MarkKind][lang] : editable ? t.plHintSelect : t.plHintView;
  // Lines and areas are drawn by dragging; for the rest one finger scrolls as usual.
  const draws = drawing && GEOMETRY[tool as MarkKind] !== "point";
  const ordered = drawOrder(marks);
  const markClass = (m: PlanMark) => `pl-mark${drawing ? " is-idle" : ""}${m.id === selected ? " is-on" : ""}`;

  return (
    <div className="pl-editor">
      {editable && (
        <div className="pl-tools" role="toolbar" aria-label={t.plTools}>
          {(["select", ...MARK_KINDS] as Tool[]).map((k) => (
            <button key={k} type="button" className={`pl-tool${tool === k ? " is-on" : ""}`} aria-pressed={tool === k} onClick={() => choose(k)}>
              <i className={`bi ${TOOL_ICON[k]}`} aria-hidden />
              <span>{k === "select" ? t.plSelect : KIND_LABEL[k][lang]}</span>
            </button>
          ))}
        </div>
      )}
      <div className="pl-bar">
        {editable && showSurface && (
          <div className="pl-surfaces" role="group" aria-label={t.plSurface}>
            {surfaceChoices.map((s) => (
              <button key={s} type="button" className={`pl-tool pl-tool--sm${surface === s ? " is-on" : ""}`} aria-pressed={surface === s} onClick={() => setSurface(s)}>
                {tool !== "area" && <i className={`bi ${SURFACE_ICON[s]}`} aria-hidden />}
                <span>{SURFACE_LABEL[s][lang]}</span>
              </button>
            ))}
          </div>
        )}
        <p className="pl-hint" role="status">
          {hint}
          {editable && <span className="visually-hidden"> {t.plKeys}</span>}
        </p>
        {/* There from the start with an area tool: appearing later, they would push the drawing away under the finger. */}
        {editable && (outline.length > 0 || (drawing && GEOMETRY[tool as MarkKind] === "area")) && (
          <div className="pl-surfaces">
            {GEOMETRY[tool as MarkKind] === "area" && (
              <button type="button" className="btn btn-sm btn-primary" disabled={outline.length < 3} onClick={closeOutline}>
                {t.plCloseArea}
              </button>
            )}
            <button type="button" className="btn btn-sm btn-outline-secondary" disabled={outline.length === 0} onClick={() => setOutline([])}>
              {t.plCancel}
            </button>
          </div>
        )}
        <div className="pl-zoom" role="group" aria-label={t.plZoom}>
          <button type="button" aria-label={t.plZoomOut} disabled={zoom <= 1} onClick={() => zoomTo(ZOOMS.findLast((z) => z < zoom - 0.01) ?? 1)}>
            <i className="bi bi-zoom-out" aria-hidden />
          </button>
          <span>{Math.round(zoom * 100)}%</span>
          <button type="button" aria-label={t.plZoomIn} disabled={zoom >= 4} onClick={() => zoomTo(ZOOMS.find((z) => z > zoom + 0.01) ?? 4)}>
            <i className="bi bi-zoom-in" aria-hidden />
          </button>
        </div>
      </div>

      <div className="pl-work">
        <div className="pl-canvas" ref={scroller}>
          <svg
            ref={svg}
            viewBox={`0 0 ${VIEW_W} ${h.toFixed(1)}`}
            style={{
              width: `calc(${zoom} * min(100%, ${(VIEW_W / h).toFixed(4)} * min(76vh, 880px)))`,
              touchAction: draws ? "none" : "pan-x pan-y",
              cursor: drawing ? "crosshair" : "default",
            }}
            tabIndex={0}
            role="group"
            aria-label={`${plan.name}. ${hint}`}
            onPointerDownCapture={touchDown}
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={(e) => {
              const wasPinch = !!pinch.current;
              touchUp(e);
              if (!wasPinch) up(e);
            }}
            onPointerCancel={(e) => {
              touchUp(e);
              cancel();
            }}
            onKeyDown={key}
            onBlur={() => setCursor(null)}
          >
            <PlanDefs id={defs} />
            <image href={`/api/plans/${plan.id}/image`} width={VIEW_W} height={h} preserveAspectRatio="none" />
            {ordered.map((m) => (
              <g key={m.id} data-mark={markCode(m) || m.kind} className={markClass(m)} onPointerDown={(e) => grab(e, m)}>
                <MarkSign mark={m} h={h} defs={defs} unit={unit} selected={m.id === selected} />
              </g>
            ))}
            {ordered.map((m) => (
              <g key={m.id} className={markClass(m)} onPointerDown={(e) => grab(e, m)}>
                <MarkLabel mark={m} h={h} lang={lang} unit={unit} compact={unit > COMPACT_FROM && m.id !== selected} />
              </g>
            ))}
            {editable &&
              !drawing &&
              current?.points.map((q, i) =>
                GEOMETRY[current.kind] === "point" && i === 1 ? null : (
                  <circle key={i} className="pl-handle" cx={q[0] * VIEW_W} cy={q[1] * h} r={7 * unit} strokeWidth={2.5 * unit} onPointerDown={(e) => grabVertex(e, current, i)} />
                ),
              )}
            {ghost.length > 0 && (
              <>
                <polyline points={ghost.map(([x, y]) => `${x * VIEW_W},${y * h}`).join(" ")} fill="none" stroke="#2fb5a0" strokeWidth={4 * unit} strokeDasharray={`${8 * unit} ${5 * unit}`} />
                {outline.map(([x, y], i) => (
                  <circle key={i} cx={x * VIEW_W} cy={y * h} r={(i === 0 ? 7 : 4) * unit} fill={i === 0 ? "#fff" : "#2fb5a0"} stroke="#2fb5a0" strokeWidth={3 * unit} />
                ))}
              </>
            )}
            {cursor && (
              <g className="pl-cursor" stroke="#b3211c" strokeWidth={2 * unit} fill="none">
                <circle cx={cursor[0] * VIEW_W} cy={cursor[1] * h} r={9 * unit} />
                <path d={`M${cursor[0] * VIEW_W - 16 * unit} ${cursor[1] * h}h${32 * unit}M${cursor[0] * VIEW_W} ${cursor[1] * h - 16 * unit}v${32 * unit}`} />
              </g>
            )}
          </svg>
        </div>

        <aside className="pl-side">
          {failures > 0 && (
            <div className="rp-callout rp-callout--danger mb-3" role="alert">
              <i className="bi bi-exclamation-circle" aria-hidden />
              <div>
                {t.plNotSaved.replace("{n}", String(failures))} {[...new Set(Object.values(failed))].join(" ")}
                <button type="button" className="btn btn-sm btn-outline-danger d-block mt-2" onClick={() => store.retry()}>
                  {t.plRetry}
                </button>
              </div>
            </div>
          )}
          {snap.vanished > 0 && (
            <div className="rp-callout rp-callout--info mb-3" role="status">
              <i className="bi bi-info-circle" aria-hidden />
              <div>{t.plGone}</div>
            </div>
          )}
          <div ref={form} className="pl-formbox">
            {current && (
              <MarkForm
                key={current.id}
                mark={current}
                lang={lang}
                editable={editable}
                onPatch={(c, typing) => {
                  // Show the colour the server will give it, straight away.
                  const next = normalizeMark({ ...current, ...c });
                  store.patch(current.id, { ...c, level: next.level }, typing ? TYPING_MS : 0);
                }}
                onRemove={() => remove(current)}
              />
            )}
          </div>
          <h4 className="rp-label pl-side__title">
            {t.plMarks} <span>{marks.length}</span>
            {editable && <span className="pl-saved">{snap.saving ? t.plSaving : failures ? "" : marks.length ? t.plSaved : ""}</span>}
          </h4>
          {marks.length === 0 ? (
            <p className="rl__none">{t.plNoMarks}</p>
          ) : (
            <ul className="pl-list">
              {marks.map((m) => (
                <li key={m.id}>
                  <button
                    type="button"
                    className={m.id === selected ? "is-on" : undefined}
                    aria-pressed={m.id === selected}
                    onClick={() => goTo(m.id)}
                    onKeyDown={(e) => {
                      if (e.key !== "Delete" || !editable) return;
                      e.preventDefault();
                      remove(m);
                    }}
                  >
                    <strong>{markCode(m) || "—"}</strong>
                    <span>
                      {markTitle(m, lang)}
                      <small className={m.id in failed ? "is-failed" : undefined}>
                        {m.id in failed ? t.plUnsavedMark : [m.room, markResult(m, lang)].filter(Boolean).join(" · ") || (m.kind === "blocked" ? m.note : SURFACE_LABEL[m.surface][lang])}
                      </small>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </aside>
      </div>
      <PlanLegend marks={null} lang={lang} id={plan.id} />
    </div>
  );
}

function MarkForm({
  mark,
  lang,
  editable,
  onPatch,
  onRemove,
}: {
  mark: PlanMark;
  lang: Lang;
  editable: boolean;
  onPatch: (c: Partial<PlanMark>, typing?: boolean) => void;
  onRemove: () => void;
}) {
  const t = getDict(lang);
  const typed = (v: number | null) => (v == null ? "" : String(v).replace(".", lang === "is" ? "," : "."));
  const [value, setValue] = useState(typed(mark.value));
  const [stored, setStored] = useState(mark.value);
  const levels = LEVEL_CHOICES[mark.kind];
  const id = `mk-${mark.id}`;
  const parse = (v: string) => (v.trim() === "" ? null : Number(v.replace(",", ".")));
  const valid = (n: number | null) => n === null || (n >= 0 && n <= 100);
  const badValue = !valid(parse(value));
  // Someone else changed the reading: show theirs, but never over something being typed.
  if (stored !== mark.value) {
    setStored(mark.value);
    if (!badValue && parse(value) !== mark.value) setValue(typed(mark.value));
  }
  const point = GEOMETRY[mark.kind] === "point";

  return (
    <div className="pl-form">
      <div className="pl-form__head">
        <strong>
          {markCode(mark)} {markTitle(mark, lang)}
        </strong>
        {editable && (
          <button type="button" className="btn btn-sm btn-outline-danger" onClick={onRemove}>
            <i className="bi bi-trash me-1" aria-hidden />
            {t.plDelete}
          </button>
        )}
      </div>
      <fieldset disabled={!editable}>
        {mark.kind === "moisture" && (
          <div>
            <label className="form-label" htmlFor={`${id}-v`}>
              {t.plValue}
            </label>
            <input
              id={`${id}-v`}
              className={`form-control form-control-sm${badValue ? " is-invalid" : ""}`}
              inputMode="decimal"
              autoFocus={mark.value == null}
              value={value}
              onChange={(e) => {
                setValue(e.target.value);
                // "225" passes through "22" on the way: an impossible number leaves no value, not half of one.
                const n = valid(parse(e.target.value)) ? parse(e.target.value) : null;
                if (n !== mark.value) onPatch({ value: n }, true);
              }}
            />
            <div className="pl-form__result">{badValue ? t.plValueBad : markResult(mark, lang)}</div>
          </div>
        )}
        {mark.kind === "sample" && (
          <div>
            <label className="form-label" htmlFor={`${id}-t`}>
              {t.plSampleType}
            </label>
            <select id={`${id}-t`} className="form-select form-select-sm" value={mark.sampleType ?? "material"} onChange={(e) => onPatch({ sampleType: e.target.value as SampleType })}>
              {SAMPLE_TYPES.map((s) => (
                <option key={s} value={s}>
                  {SAMPLE_LABEL[s][lang]}
                </option>
              ))}
            </select>
          </div>
        )}
        {(point || mark.kind === "area") && (
          <div>
            <label className="form-label" htmlFor={`${id}-s`}>
              {t.plSurface}
            </label>
            <select id={`${id}-s`} className="form-select form-select-sm" value={mark.surface} onChange={(e) => onPatch({ surface: e.target.value as Surface })}>
              {(point ? SURFACES : (["floor", "ceiling"] as const)).map((s) => (
                <option key={s} value={s}>
                  {SURFACE_LABEL[s][lang]}
                </option>
              ))}
            </select>
          </div>
        )}
        {levels && (
          <div>
            <label className="form-label" htmlFor={`${id}-l`}>
              {t.plResult}
            </label>
            <select id={`${id}-l`} className="form-select form-select-sm" value={mark.level} onChange={(e) => onPatch({ level: e.target.value as MarkLevel })}>
              {levels.map((l) => (
                <option key={l} value={l}>
                  {levelLabel(mark.kind, l)[lang]}
                </option>
              ))}
            </select>
          </div>
        )}
        <div>
          <label className="form-label" htmlFor={`${id}-r`}>
            {t.plRoom}
          </label>
          <input id={`${id}-r`} className="form-control form-control-sm" maxLength={80} placeholder={t.plRoomPh} value={mark.room} onChange={(e) => onPatch({ room: e.target.value }, true)} />
        </div>
        <div className="pl-form__wide">
          <label className="form-label" htmlFor={`${id}-n`}>
            {t.plNote}
          </label>
          <textarea id={`${id}-n`} className="form-control form-control-sm" rows={2} maxLength={500} value={mark.note} onChange={(e) => onPatch({ note: e.target.value }, true)} />
        </div>
      </fieldset>
    </div>
  );
}
