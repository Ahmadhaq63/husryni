import { z } from "zod";
import { surveyGrant, tryCode } from "@/lib/accessCodes";
import { getReadLink } from "@/lib/ownerRepo";
import { getInspection } from "@/lib/repo";
import { lockedInspectionId, rememberGrant, secretMissing } from "@/lib/server/access";
import { fail, NOT_FOUND, readJson } from "@/lib/server/http";

const Body = z.object({
  scope: z.enum(["owner", "read", "survey"]),
  /** The inspection id for 'owner', the link's token otherwise. */
  key: z.string().min(1).max(64),
  code: z.string().min(1).max(40),
});

/** Try a personal access code. The right one opens the door for this browser for 30 days. */
export async function POST(req: Request) {
  const broken = secretMissing();
  if (broken) return broken;
  const parsed = Body.safeParse(await readJson(req));
  if (!parsed.success) return fail(400, "invalid body");
  const { scope, key, code } = parsed.data;

  let inspectionId: string | null = null;
  if (scope === "owner") inspectionId = getInspection(key) ? lockedInspectionId(key) : null;
  else if (scope === "read") {
    const link = getReadLink(key);
    inspectionId = link && !link.revokedAt ? link.inspectionId : null;
  } else inspectionId = surveyGrant(key)?.inspectionId ?? null;
  if (!inspectionId) return fail(404, NOT_FOUND);

  const r = tryCode(inspectionId, scope, scope === "owner" ? "" : key, code);
  if (!r.ok) {
    return r.reason === "locked"
      ? fail(429, {
          is: `Of margar rangar tilraunir. Reyndu aftur eftir ${r.retryMinutes} mín.`,
          en: `Too many wrong tries. Try again in ${r.retryMinutes} min.`,
        })
      : fail(401, { is: "Þessi kóði virkar ekki.", en: "That code doesn't work." });
  }
  await rememberGrant(r.grant);
  return Response.json({ person: r.grant.person });
}
