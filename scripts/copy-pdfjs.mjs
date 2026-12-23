// The PDF reader fetches its image decoders, fonts and character maps while it runs; a bundler can't see that.
// Without the decoders a scanned drawing comes out blank. Runs before `npm run dev` and `npm run build`.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const from = path.join(root, "node_modules", "pdfjs-dist");
const to = path.join(root, "public", "pdfjs");
for (const dir of ["wasm", "cmaps", "standard_fonts", "iccs"]) fs.cpSync(path.join(from, dir), path.join(to, dir), { recursive: true });
