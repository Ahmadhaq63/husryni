import { z } from "zod";
import { deletePlan, renamePlan } from "@/lib/planRepo";
import { fail, readJson } from "@/lib/server/http";
import { loadPlan, PLAN_LOCKED } from "@/lib/server/planAccess";
import { deletePhotoFile } from "@/lib/storage";

type Ctx = { params: Promise<{ planId: string }> };
const Body = z.object({ name: z.string().trim().min(1).max(80) });

export async function PATCH(req: Request, ctx: Ctx) {
  const { planId } = await ctx.params;
  const parsed = Body.safeParse(await readJson(req));
  const r = await loadPlan(req, planId, "edit");
  if ("error" in r) return r.error;
  if (!parsed.success) return fail(400, { is: "Gefðu teikningunni nafn.", en: "Give the drawing a name." });
  renamePlan(planId, parsed.data.name);
  return Response.json({ ok: true });
}

/** The inspector can remove any drawing before signing; others only while it is theirs to change. */
export async function DELETE(req: Request, ctx: Ctx) {
  const { planId } = await ctx.params;
  const r = await loadPlan(req, planId, "any");
  if ("error" in r) return r.error;
  if (r.actor.role !== "inspector" && (r.plan.status === "submitted" || r.plan.status === "approved")) return fail(409, PLAN_LOCKED);
  deletePlan(planId);
  await deletePhotoFile(r.plan.inspectionId, planId, r.plan.mime);
  return new Response(null, { status: 204 });
}
