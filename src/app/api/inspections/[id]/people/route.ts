import { z } from "zod";
import { activeGrants, createGrant, doorHasLock } from "@/lib/accessCodes";
import { getInspection } from "@/lib/repo";
import { lockedInspectionId, ownerDenied, rememberGrant, secretMissing } from "@/lib/server/access";
import { fail, NOT_FOUND, readJson } from "@/lib/server/http";
import { isInspector } from "@/lib/server/session";

const MAX_PEOPLE = 10;
const Body = z.object({ person: z.string().trim().min(2).max(80) });

/** Give one more person their own code to the owner's link. The first code locks the link. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const denied = await ownerDenied(id);
  if (denied) return denied;
  const broken = secretMissing();
  if (broken) return broken;
  if (!getInspection(id)) return fail(404, NOT_FOUND);
  const parsed = Body.safeParse(await readJson(req));
  if (!parsed.success) return fail(400, { is: "Skráðu nafn.", en: "Enter a name." });
  const root = lockedInspectionId(id);
  const inspector = await isInspector();
  if (activeGrants(root, "owner").length >= MAX_PEOPLE) return fail(400, { is: `Hámark ${MAX_PEOPLE} manns.`, en: `At most ${MAX_PEOPLE} people.` });
  const first = !doorHasLock(root, "owner");
  const { grant, code } = createGrant({ inspectionId: root, scope: "owner", person: parsed.data.person });
  // Whoever locks an open link must not lock themselves out.
  if (first && !inspector) await rememberGrant(grant);
  return Response.json({ id: grant.id, person: grant.person, code }, { status: 201 });
}
