import { activeGrants, getGrant, renewCode, revokeGrant } from "@/lib/accessCodes";
import { currentGrant, lockedInspectionId, ownerDenied, rememberGrant } from "@/lib/server/access";
import { fail, NOT_FOUND } from "@/lib/server/http";

type Ctx = { params: Promise<{ id: string; grantId: string }> };

function ownerGrant(id: string, grantId: string) {
  const g = getGrant(grantId);
  return g && !g.revokedAt && g.scope === "owner" && g.inspectionId === lockedInspectionId(id) ? g : null;
}

/** A new code for this person; their old one stops working at once. */
export async function POST(_req: Request, ctx: Ctx) {
  const { id, grantId } = await ctx.params;
  const denied = await ownerDenied(id);
  if (denied) return denied;
  const g = ownerGrant(id, grantId);
  if (!g) return fail(404, NOT_FOUND);
  const mine = (await currentGrant(g.inspectionId, "owner"))?.id === g.id;
  const code = renewCode(g.id);
  if (!code) return fail(404, NOT_FOUND);
  if (mine) await rememberGrant(g);
  return Response.json({ id: g.id, person: g.person, code });
}

/** Withdraw someone's access. */
export async function DELETE(_req: Request, ctx: Ctx) {
  const { id, grantId } = await ctx.params;
  const denied = await ownerDenied(id);
  if (denied) return denied;
  const g = ownerGrant(id, grantId);
  if (!g) return fail(404, NOT_FOUND);
  if (activeGrants(g.inspectionId, "owner").length === 1) {
    return fail(400, { is: "Að minnsta kosti einn þarf að hafa aðgang.", en: "At least one person must keep access." });
  }
  if ((await currentGrant(g.inspectionId, "owner"))?.id === g.id) {
    return fail(400, { is: "Þú getur ekki lokað á eigin aðgang.", en: "You can't withdraw your own access." });
  }
  revokeGrant(g.id);
  return new Response(null, { status: 204 });
}
