import { z } from "zod";
import { createPlan, listPlans } from "@/lib/planRepo";
import { MAX_PLANS, PLAN_SOURCES, plansOpen } from "@/lib/plans";
import { imageSize } from "@/lib/imageSize";
import { getInspection, newId } from "@/lib/repo";
import { fail, LOCKED, NOT_FOUND } from "@/lib/server/http";
import { readUpload } from "@/lib/server/upload";
import { planActor, plansInspection } from "@/lib/server/planAccess";
import { deletePhotoFile, savePhotoFile, sniffImageType } from "@/lib/storage";

const Fields = z.object({ name: z.string().trim().min(1).max(80), source: z.enum(PLAN_SOURCES).default("upload") });
const [MIN_SIDE, MAX_SIDE] = [40, 8000];

const TOO_MANY = { is: `Hámark ${MAX_PLANS} teikningar.`, en: `At most ${MAX_PLANS} drawings.` };

/** Add a drawing: an image (PDF pages are turned into images in the browser), or the house's outline from the map. */
export async function POST(req: Request) {
  const inspection = plansInspection(req);
  if (!inspection || !(await planActor(req, inspection))) return fail(404, NOT_FOUND);
  if (!plansOpen(inspection.status)) return fail(409, LOCKED);
  if (listPlans(inspection.id).length >= MAX_PLANS) return fail(400, TOO_MANY);

  const upload = await readUpload(req);
  if ("error" in upload) return upload.error;
  const { form, data } = upload;
  const parsed = Fields.safeParse({ name: form.get("name"), source: form.get("source") ?? undefined });
  if (!parsed.success) return fail(400, { is: "Gefðu teikningunni nafn.", en: "Give the drawing a name." });
  const mime = sniffImageType(data);
  // Marks are placed as shares of the drawing, so its proportions come from the file and not from the sender.
  const size = mime && imageSize(data);
  if (!mime || !size) return fail(415, { is: "Veldu PDF, JPEG, PNG eða WebP.", en: "Choose a PDF, JPEG, PNG or WebP." });
  if (Math.min(size.width, size.height) < MIN_SIDE) return fail(400, { is: "Myndin er of lítil eða of mjó til að nota sem teikningu.", en: "The image is too small or too narrow to use as a drawing." });
  if (Math.max(size.width, size.height) > MAX_SIDE) return fail(400, { is: `Myndin er of stór: mest ${MAX_SIDE} px á hlið.`, en: `The image is too large: at most ${MAX_SIDE} px a side.` });

  const id = newId(12);
  await savePhotoFile(inspection.id, id, mime, data);
  // The file took a moment to write: the report may have been signed meanwhile.
  const late = !plansOpen(getInspection(inspection.id)!.status) ? fail(409, LOCKED) : listPlans(inspection.id).length >= MAX_PLANS ? fail(400, TOO_MANY) : null;
  if (late) {
    await deletePhotoFile(inspection.id, id, mime);
    return late;
  }
  createPlan({ id, inspectionId: inspection.id, name: parsed.data.name, source: parsed.data.source, mime, sizeBytes: data.length, ...size });
  return Response.json({ id }, { status: 201 });
}
