import { secretMissing } from "@/lib/server/access";
import crypto from "node:crypto";
import { z } from "zod";
import { createGrant, listGrants } from "@/lib/accessCodes";
import { plansOpen } from "@/lib/plans";
import { getInspection } from "@/lib/repo";
import { fail, LOCKED, NOT_FOUND, readJson, UNAUTHORIZED } from "@/lib/server/http";
import { isInspector } from "@/lib/server/session";

const Body = z.object({ person: z.string().trim().min(2).max(80) });

/** Assign someone to mark up the drawings on site: their own link, and a code only they have. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await isInspector())) return fail(401, UNAUTHORIZED);
  const broken = secretMissing();
  if (broken) return broken;
  const { id } = await ctx.params;
  const parsed = Body.safeParse(await readJson(req));
  const inspection = getInspection(id);
  if (!inspection || inspection.kind !== "full") return fail(404, NOT_FOUND);
  if (!plansOpen(inspection.status)) return fail(409, LOCKED);
  if (!parsed.success) return fail(400, { is: "Skráðu nafn.", en: "Enter a name." });
  if (listGrants(id, "survey").length >= 10) return fail(400, { is: "Hámark 10 manns.", en: "At most 10 people." });
  const { grant, code } = createGrant({ inspectionId: id, scope: "survey", ref: crypto.randomBytes(24).toString("base64url"), person: parsed.data.person });
  return Response.json({ id: grant.id, person: grant.person, token: grant.ref, code }, { status: 201 });
}
