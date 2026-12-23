import { deleteMark, updateMark } from "@/lib/planRepo";
import { pointsFit } from "@/lib/plans";
import { fail, NOT_FOUND, readJson } from "@/lib/server/http";
import { MarkPatchBody } from "@/lib/server/markInput";
import { loadPlan } from "@/lib/server/planAccess";

type Ctx = { params: Promise<{ planId: string; markId: string }> };

export async function PATCH(req: Request, ctx: Ctx) {
  const { planId, markId } = await ctx.params;
  const parsed = MarkPatchBody.safeParse(await readJson(req));
  const r = await loadPlan(req, planId, "marks");
  if ("error" in r) return r.error;
  const mark = r.plan.marks.find((m) => m.id === markId);
  if (!mark) return fail(404, NOT_FOUND);
  if (!parsed.success || (parsed.data.points && !pointsFit(mark.kind, parsed.data.points.length))) return fail(400, { is: "Ógild merking.", en: "Invalid mark." });
  return Response.json(updateMark(r.plan, mark, parsed.data, r.actor));
}

export async function DELETE(req: Request, ctx: Ctx) {
  const { planId, markId } = await ctx.params;
  const r = await loadPlan(req, planId, "marks");
  if ("error" in r) return r.error;
  if (!r.plan.marks.some((m) => m.id === markId)) return fail(404, NOT_FOUND);
  deleteMark(r.plan, markId, r.actor);
  return new Response(null, { status: 204 });
}
