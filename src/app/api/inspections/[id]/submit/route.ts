import { generateSummary } from "@/lib/ai";
import { ownerDrafts, submitOpenPlans } from "@/lib/planRepo";
import { planProblem } from "@/lib/plans";
import { getBundle, setStatus } from "@/lib/repo";
import { readyToSubmit } from "@/lib/report";
import type { InspectionBundle } from "@/lib/types";
import { currentGrant, ownerDenied } from "@/lib/server/access";
import { fail, LOCKED, NOT_FOUND } from "@/lib/server/http";

export const maxDuration = 120;

export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const denied = await ownerDenied(id);
  if (denied) return denied;
  const bundle = getBundle(id);
  if (!bundle) return fail(404, NOT_FOUND);
  // A yearly check is submitted through its own route (answers, owner findings, completed_at).
  if (bundle.inspection.kind !== "full" || bundle.inspection.status !== "capturing") return fail(409, LOCKED);

  const ready = readyToSubmit(bundle);
  if (!ready.ok) {
    return Response.json(
      {
        error:
          ready.missingReason.length === ready.missing.length
            ? { is: "Skráðu ástæðu fyrir hvern lið sem er merktur óaðgengilegur.", en: "Give a reason for every item marked not accessible." }
            : { is: "Enn eru liðir óunnir.", en: "Some items are still open." },
        missing: ready.missing,
      },
      { status: 400 },
    );
  }

  // With nothing assessed the overall grade would read "good condition" about a house nobody looked at.
  if (!bundle.items.some((i) => i.status !== "skipped" && i.status !== "pending")) {
    return fail(400, { is: "Meta þarf að minnsta kosti einn lið áður en skoðunin er send.", en: "At least one item must be assessed before you send the inspection." });
  }

  // Drawings that go along: the owner's own to the reviewer, or every marked one straight into a basic report.
  const drawingsProblem = (b: InspectionBundle) =>
    (b.inspection.tier === "verified" ? ownerDrafts(b.plans) : b.plans.filter((p) => p.marks.length > 0)).map(planProblem).find(Boolean);
  const problem = drawingsProblem(bundle);
  if (problem) return fail(400, problem);

  // The summary is helpful but not essential: a failure must not block submission.
  try {
    await generateSummary(id);
  } catch (err) {
    console.error(`[submit] summary failed for ${id}`, err);
  }

  const person = (await currentGrant(id, "owner"))?.person ?? bundle.inspection.contactName;
  // Writing the summary took a while: look again before locking. No await from here on.
  const now = getBundle(id);
  if (!now) return fail(404, NOT_FOUND);
  if (now.inspection.status !== "capturing") return fail(409, LOCKED);
  const late = drawingsProblem(now);
  if (late) return fail(400, late);
  const status = now.inspection.tier === "verified" ? "in_review" : "ai_report";
  if (status === "in_review") submitOpenPlans(id, person);
  setStatus(id, status);
  return Response.json({ status });
}
