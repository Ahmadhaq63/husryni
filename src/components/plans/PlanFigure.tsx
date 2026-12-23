"use client";

import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { drawOrder, MarkLabel, MarkSign, PlanDefs, viewHeight } from "./PlanView";
import { getDict } from "@/lib/i18n";
import { COMPACT_FROM, VIEW_W } from "@/lib/planLayout";
import type { PlanSheet } from "@/lib/plans";
import type { Lang } from "@/lib/types";

/** The drawing in a report: the whole of it at any width, with signs that stay readable, and larger on request. */
export default function PlanFigure({ plan, lang }: { plan: Pick<PlanSheet, "id" | "name" | "width" | "height" | "marks">; lang: Lang }) {
  const t = getDict(lang);
  const h = viewHeight(plan);
  const defs = `pl-${plan.id}`;
  const box = useRef<HTMLDivElement>(null);
  const [unit, setUnit] = useState(1);
  const [large, setLarge] = useState(false);
  const [narrow, setNarrow] = useState(false);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let printing = false;
    const measure = () => {
      if (printing) return;
      setNarrow(el.clientWidth < 700);
      setUnit(Math.min(2.4, Math.max(1, VIEW_W / Math.max(1, el.clientWidth * (large ? 2.4 : 1)))));
    };
    const before = () => {
      printing = true;
      flushSync(() => setUnit(1));
    };
    const after = () => {
      printing = false;
      measure();
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", after);
    return () => {
      ro.disconnect();
      window.removeEventListener("beforeprint", before);
      window.removeEventListener("afterprint", after);
    };
  }, [large]);

  const marks = drawOrder(plan.marks);
  return (
    <div className="pl-figbox">
      <div className="pl-figure" ref={box}>
        <svg viewBox={`0 0 ${VIEW_W} ${h.toFixed(1)}`} className={large ? "is-large" : undefined} role="img" aria-label={`${plan.name}. ${t.plMarks}: ${plan.marks.length}`}>
          <PlanDefs id={defs} />
          <image href={`/api/plans/${plan.id}/image`} width={VIEW_W} height={h} preserveAspectRatio="none" />
          {marks.map((m) => (
            <MarkSign key={m.id} mark={m} h={h} defs={defs} unit={unit} />
          ))}
          {marks.map((m) => (
            <MarkLabel key={m.id} mark={m} h={h} lang={lang} unit={unit} compact={unit > COMPACT_FROM} />
          ))}
        </svg>
      </div>
      {narrow && (
        <button type="button" className="btn btn-sm btn-outline-primary pl-enlarge" onClick={() => setLarge(!large)}>
          <i className={`bi ${large ? "bi-zoom-out" : "bi-zoom-in"} me-2`} aria-hidden />
          {large ? t.plShrink : t.plEnlarge}
        </button>
      )}
    </div>
  );
}
