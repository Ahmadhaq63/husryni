import { getGrant, renewCode, revokeGrant } from "@/lib/accessCodes";
import { fail, NOT_FOUND, UNAUTHORIZED } from "@/lib/server/http";
import { isInspector } from "@/lib/server/session";

type Ctx = { params: Promise<{ id: string; grantId: string }> };

const surveyorOf = (id: string, grantId: string) => {
  const g = getGrant(grantId);
  return g && !g.revokedAt && g.scope === "survey" && g.inspectionId === id ? g : null;
};

export async function POST(_req: Request, ctx: Ctx) {
  if (!(await isInspector())) return fail(401, UNAUTHORIZED);
  const { id, grantId } = await ctx.params;
  const g = surveyorOf(id, grantId);
  const code = g && renewCode(g.id);
  return g && code ? Response.json({ id: g.id, person: g.person, token: g.ref, code }) : fail(404, NOT_FOUND);
}

export async function DELETE(_req: Request, ctx: Ctx) {
  if (!(await isInspector())) return fail(401, UNAUTHORIZED);
  const { id, grantId } = await ctx.params;
  const g = surveyorOf(id, grantId);
  if (!g) return fail(404, NOT_FOUND);
  revokeGrant(g.id);
  return new Response(null, { status: 204 });
}
