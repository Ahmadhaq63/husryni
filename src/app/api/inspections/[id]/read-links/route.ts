import { z } from "zod";
import { createGrant } from "@/lib/accessCodes";
import { createReadLink, listReadLinks } from "@/lib/ownerRepo";
import { AUDIENCE_LABEL, AUDIENCES } from "@/lib/ownerTools";
import { ownerDenied } from "@/lib/server/access";
import { fail, readJson } from "@/lib/server/http";
import { finalReport, NOT_FINAL } from "@/lib/server/ownerAccess";

const Body = z.object({ audience: z.enum(AUDIENCES), label: z.string().trim().max(80).default(""), withCode: z.boolean().default(true) });

/** The owner gives someone (an insurer, a bank) read-only access to the report, which they can revoke later. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const denied = await ownerDenied(id);
  if (denied) return denied;
  const report = finalReport(id);
  if (!report || report.id !== id) return fail(409, NOT_FINAL);
  const parsed = Body.safeParse(await readJson(req));
  if (!parsed.success) return fail(400, "invalid body");
  if (listReadLinks(id).filter((l) => !l.revokedAt).length >= 20) {
    return fail(400, { is: "Of margir virkir tenglar. Afturkallaðu einhverja fyrst.", en: "Too many active links. Revoke some first." });
  }
  const { audience, label, withCode } = parsed.data;
  const link = createReadLink(id, audience, label);
  const code = withCode ? createGrant({ inspectionId: id, scope: "read", ref: link.token, person: label || AUDIENCE_LABEL[audience][report.lang] }).code : null;
  return Response.json({ ...link, code }, { status: 201 });
}
