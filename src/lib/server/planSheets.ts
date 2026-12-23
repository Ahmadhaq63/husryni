import "server-only";
import { grantNames } from "../accessCodes";
import { getDict } from "../i18n";
import { listPlans } from "../planRepo";
import { hideOwners, type Plan, type PlanEvent, type PlanSheet } from "../plans";
import type { Inspection, Lang } from "../types";

/** Events carry their time as text: browsers and the server can word the same date differently. */
export type PlanSheetView = Omit<PlanSheet, "events"> & { events: (PlanEvent & { when: string })[] };

/** For readers who may see the drawings but not who ordered the inspection. */
export function withoutOwners(i: Inspection, plans: Plan[], word: string): Plan[] {
  return hideOwners(plans, [i.contactName, ...grantNames(i.id, "owner")], word);
}

/** The drawings as an editor gets them. An outside surveyor sees no owner names. */
export function planSheets(i: Inspection, lang: Lang, reader: "owner" | "inspector" | "surveyor"): PlanSheetView[] {
  const fmt = new Intl.DateTimeFormat(lang === "is" ? "is-IS" : "en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Atlantic/Reykjavik" });
  const plans = listPlans(i.id);
  return (reader === "surveyor" ? withoutOwners(i, plans, getDict(lang).plTheOwner) : plans).map(({ inspectionId: _i, mime: _m, sizeBytes: _s, ...p }) => ({
    ...p,
    events: p.events.map((e) => ({ ...e, when: fmt.format(new Date(e.createdAt)) })),
  }));
}
