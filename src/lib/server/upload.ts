import "server-only";
import type { L10n } from "../types";
import { MAX_UPLOAD_BYTES } from "../storage";
import { fail } from "./http";

/** Room for the form's other fields and boundaries around one file. */
const LIMIT = MAX_UPLOAD_BYTES + 200_000;
const TOO_LARGE: L10n = { is: "Skráin er of stór.", en: "The file is too large." };

/**
 * Reads an upload, but never more than one allowed file's worth: a body can claim any length (or none), and
 * req.formData() alone would hold all of it in memory. Check who is asking before calling this.
 */
export async function readUpload(req: Request): Promise<{ form: FormData; file: File; data: Buffer } | { error: Response }> {
  if (Number(req.headers.get("content-length") ?? 0) > LIMIT) return { error: fail(413, TOO_LARGE) };
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    const reader = req.body?.getReader();
    for (let r = await reader?.read(); r && !r.done; r = await reader!.read()) {
      size += r.value.byteLength;
      if (size > LIMIT) {
        await reader!.cancel().catch(() => {});
        return { error: fail(413, TOO_LARGE) };
      }
      chunks.push(r.value);
    }
    const form = await new Response(Buffer.concat(chunks), { headers: { "Content-Type": req.headers.get("content-type") ?? "" } }).formData();
    const file = form.get("file");
    if (!(file instanceof File)) return { error: fail(400, "missing file") };
    if (file.size > MAX_UPLOAD_BYTES) return { error: fail(413, TOO_LARGE) };
    return { form, file, data: Buffer.from(await file.arrayBuffer()) };
  } catch {
    return { error: fail(400, "expected multipart form data") };
  }
}
