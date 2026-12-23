"use client";

import { useSyncExternalStore } from "react";
import { markTitle } from "./PlanView";
import { dropLost, lostMarks, NONE_LOST, onLostMarks } from "@/lib/client/planStores";
import { getDict } from "@/lib/i18n";
import { markCode } from "@/lib/plans";
import type { Lang } from "@/lib/types";

/** On every page: the drawings page closes together with the inspection, so what was still unsaved is told here. */
export default function LostMarks({ lang }: { lang: Lang }) {
  const t = getDict(lang);
  const lost = useSyncExternalStore(onLostMarks, lostMarks, () => NONE_LOST);
  if (!lost.length) return null;
  return (
    <div className="container py-3 no-print">
      <div className="rp-callout rp-callout--warning" role="alert">
        <i className="bi bi-exclamation-triangle" aria-hidden />
        <div>
          {t.plLost}
          <ul className="pl-left">
            {lost.map(({ mark: m, deleted }) => (
              <li key={m.id}>{[m.number ? markCode(m) : "", markTitle(m, lang), m.room, m.note, deleted ? t.plLeftDeleted : ""].filter(Boolean).join(" · ")}</li>
            ))}
          </ul>
          <button type="button" className="btn btn-sm btn-outline-secondary" onClick={dropLost}>
            {t.plLostOk}
          </button>
        </div>
      </div>
    </div>
  );
}
