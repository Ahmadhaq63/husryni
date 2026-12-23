import "server-only";
import { surveyGrant } from "../accessCodes";
import { getPlan } from "../planRepo";
import { planEditable, plansOpen, type Plan, type PlanRole } from "../plans";
import { getInspection } from "../repo";
import type { Inspection } from "../types";
import { currentGrant, doorOpen, lockedInspectionId } from "./access";
import { fail, LOCKED } from "./http";
import { isInspector } from "./session";

/**
 * Who is drawing. A surveyor sends their link's token (x-survey), an owner the inspection id (x-inspection);
 * both must also have opened that door with their code. Drawing ids alone prove nothing: report readers see them.
 */
export interface PlanActor {
  role: PlanRole;
  /** From their code. An inspector's comes from what they typed (x-person), since the passcode is shared; "" when missing. */
  person: string;
}

export const PLAN_LOCKED = { is: "Teikningin er læst á meðan hún er í yfirferð eða samþykkt.", en: "The drawing is locked while it is in review or approved." };

export async function planActor(req: Request, inspection: Inspection): Promise<PlanActor | null> {
  const token = req.headers.get("x-survey");
  if (token) {
    const g = surveyGrant(token);
    if (!g || g.revokedAt || g.inspectionId !== inspection.id) return null;
    return (await currentGrant(inspection.id, "survey", token)) ? { role: "surveyor", person: g.person } : null;
  }
  if (req.headers.get("x-inspection") === inspection.id) {
    const root = lockedInspectionId(inspection.id);
    const grant = await currentGrant(root, "owner");
    if (grant) return { role: "owner", person: grant.person };
    // An inspector passes every door, but never as the owner: their work must carry their own name.
    if (await isInspector()) return { role: "inspector", person: typedName(req) };
    return (await doorOpen(root, "owner")) ? { role: "owner", person: inspection.contactName } : null;
  }
  return (await isInspector()) ? { role: "inspector", person: typedName(req) } : null;
}

function typedName(req: Request): string {
  try {
    return decodeURIComponent(req.headers.get("x-person") ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
  } catch {
    return "";
  }
}

/** The inspection a new drawing belongs to, from the same headers. Says nothing about whether they may add one. */
export function plansInspection(req: Request): Inspection | null {
  const token = req.headers.get("x-survey");
  const id = token ? surveyGrant(token)?.inspectionId : (req.headers.get("x-inspection") ?? req.headers.get("x-review"));
  const i = id ? getInspection(id) : null;
  return i?.kind === "full" ? i : null;
}

export const NAME_NEEDED = { is: "Skráðu nafnið þitt fyrst.", en: "Enter your name first." };

const DRAWING_GONE = { is: "Teikningunni hefur verið eytt.", en: "The drawing has been deleted." };

type Loaded = { plan: Plan; inspection: Inspection; actor: PlanActor };

/** The drawing as it is, for anyone who may work on this inspection's drawings. */
export async function seePlan(req: Request, planId: string): Promise<{ error: Response } | Loaded> {
  const found = getPlan(planId);
  const inspection = found && getInspection(found.inspectionId);
  // 410 and not 404: an open editor has to tell a deleted drawing from a deleted mark.
  if (!found || !inspection) return { error: fail(410, DRAWING_GONE) };
  const actor = await planActor(req, inspection);
  if (!actor) return { error: fail(403, { is: "Þú hefur ekki aðgang að þessari teikningu.", en: "You don't have access to this drawing." }) };
  const plan = getPlan(planId);
  const current = getInspection(inspection.id);
  return plan && current ? { plan, inspection: current, actor } : { error: fail(410, DRAWING_GONE) };
}

/**
 * The drawing, if this person may work on it now. Read the request body before calling this: after its status
 * check there must be no await until the write, or a review could slip in between.
 */
export async function loadPlan(req: Request, planId: string, need: "marks" | "edit" | "any"): Promise<{ error: Response } | Loaded> {
  const r = await seePlan(req, planId);
  if ("error" in r) return r;
  // 423: closed for good, unlike a drawing that is only being reviewed (409).
  if (!plansOpen(r.inspection.status)) return { error: fail(423, LOCKED) };
  if (need !== "any" && !planEditable(r.plan)) return { error: fail(409, PLAN_LOCKED) };
  if (need === "marks" && r.actor.person.length < 2) return { error: fail(400, NAME_NEEDED) };
  return r;
}
