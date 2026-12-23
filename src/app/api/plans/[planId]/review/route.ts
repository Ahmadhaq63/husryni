import { z } from "zod";
import { reopenPlan, reviewPlan } from "@/lib/planRepo";
import { planProblem, tookPart } from "@/lib/plans";
import { fail, readJson, UNAUTHORIZED } from "@/lib/server/http";
import { loadPlan } from "@/lib/server/planAccess";

const Body = z.object({
  action: z.enum(["approved", "returned", "reopened"]),
  name: z.string().trim().min(2).max(120),
  note: z.string().trim().max(1000).default(""),
  /** submittedAt of the version on the reviewer's screen. */
  seen: z.string().max(40),
});

/** The reviewer approves a drawing or sends it back with what to fix. Never anyone who worked on it. */
export async function POST(req: Request, ctx: { params: Promise<{ planId: string }> }) {
  const { planId } = await ctx.params;
  const parsed = Body.safeParse(await readJson(req));
  const r = await loadPlan(req, planId, "any");
  if ("error" in r) return r.error;
  if (r.actor.role !== "inspector") return fail(401, UNAUTHORIZED);
  if (!parsed.success) return fail(400, { is: "Skráðu nafnið þitt.", en: "Enter your name." });
  const { action, name, note, seen } = parsed.data;
  if (action !== "approved" && !note) return fail(400, { is: "Skrifaðu hvað þarf að laga.", en: "Write what needs fixing." });
  if (action === "approved" && tookPart(r.plan, name)) {
    return fail(400, { is: "Sá sem vann að teikningunni getur ekki samþykkt hana.", en: "Someone who worked on the drawing can't approve it." });
  }
  const problem = action === "approved" ? planProblem(r.plan) : null;
  if (problem) return fail(400, problem);
  const ok = action === "reopened" ? reopenPlan(planId, name, note) : reviewPlan(planId, action, name, note, seen);
  return ok ? Response.json({ ok: true }) : fail(409, { is: "Staða teikningarinnar hefur breyst. Endurhladdu síðuna.", en: "The drawing's status has changed. Reload the page." });
}
