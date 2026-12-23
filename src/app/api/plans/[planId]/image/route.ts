import { getPlan } from "@/lib/planRepo";
import { fail, NOT_FOUND } from "@/lib/server/http";
import { readPhotoFile } from "@/lib/storage";

/** Like photos: the random id only appears on pages already behind a link, a code or the inspector sign-in. */
export async function GET(_req: Request, ctx: { params: Promise<{ planId: string }> }) {
  const plan = getPlan((await ctx.params).planId);
  if (!plan) return fail(404, NOT_FOUND);
  try {
    const data = await readPhotoFile(plan.inspectionId, plan.id, plan.mime);
    return new Response(new Uint8Array(data), {
      headers: { "Content-Type": plan.mime, "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff" },
    });
  } catch {
    return fail(404, NOT_FOUND);
  }
}
