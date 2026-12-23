import { addMark, getMark, updateMark } from "@/lib/planRepo";
import { MAX_MARKS, plansOpen, pointsFit } from "@/lib/plans";
import { fail, LOCKED, readJson } from "@/lib/server/http";
import { NewMarkBody } from "@/lib/server/markInput";
import { loadPlan, seePlan } from "@/lib/server/planAccess";

/** The marks as they are now: people work on the same drawing at the same time. */
export async function GET(req: Request, ctx: { params: Promise<{ planId: string }> }) {
  const r = await seePlan(req, (await ctx.params).planId);
  if ("error" in r) return r.error;
  if (!plansOpen(r.inspection.status)) return fail(423, LOCKED);
  const { status, submittedAt, marks } = r.plan;
  return Response.json({ status, submittedAt, marks }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: Request, ctx: { params: Promise<{ planId: string }> }) {
  const { planId } = await ctx.params;
  const parsed = NewMarkBody.safeParse(await readJson(req));
  const r = await loadPlan(req, planId, "marks");
  if ("error" in r) return r.error;
  if (!parsed.success || !pointsFit(parsed.data.kind, parsed.data.points.length)) return fail(400, { is: "Ógild merking.", en: "Invalid mark." });
  const { id, ...input } = parsed.data;
  const sent = getMark(id);
  if (sent) {
    // It arrived before, but the answer got lost on the way back.
    if (sent.planId !== planId || sent.kind !== input.kind) return fail(400, { is: "Ógild merking.", en: "Invalid mark." });
    return Response.json(updateMark(r.plan, sent, input, r.actor));
  }
  if (r.plan.marks.length >= MAX_MARKS) return fail(400, { is: `Hámark ${MAX_MARKS} merkingar á teikningu.`, en: `At most ${MAX_MARKS} marks per drawing.` });
  return Response.json(addMark(r.plan, input, r.actor, id), { status: 201 });
}
