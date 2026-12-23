import { submitPlan } from "@/lib/planRepo";
import { planProblem } from "@/lib/plans";
import { fail } from "@/lib/server/http";
import { loadPlan, PLAN_LOCKED } from "@/lib/server/planAccess";

export async function POST(req: Request, ctx: { params: Promise<{ planId: string }> }) {
  const { planId } = await ctx.params;
  const r = await loadPlan(req, planId, "marks");
  if ("error" in r) return r.error;
  // A basic report has no reviewer: its drawings go in as they are, labelled as not reviewed.
  if (r.inspection.tier !== "verified") return fail(409, { is: "Teikningar í grunnskýrslu fara ekki í yfirferð.", en: "Drawings in a basic report are not reviewed." });
  const problem = planProblem(r.plan);
  if (problem) return fail(400, problem);
  if (!submitPlan(planId, r.actor.person)) return fail(409, PLAN_LOCKED);
  return Response.json({ status: "submitted" });
}
