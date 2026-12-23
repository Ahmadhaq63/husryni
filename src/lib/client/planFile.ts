import { resizeForUpload } from "./image";

export interface PlanPage {
  blob: Blob;
  width: number;
  height: number;
  /** 1-based page of a PDF; null for an image. */
  page: number | null;
}

/** Long edge of a stored drawing: enough to read room names and measurements when zoomed in. */
const MAX_EDGE = 3000;
export const MAX_PDF_PAGES = 6;

const toBlob = (canvas: HTMLCanvasElement) =>
  new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("encode failed"))), "image/jpeg", 0.88));

function isBlank(canvas: HTMLCanvasElement): boolean {
  const small = document.createElement("canvas");
  small.width = Math.min(600, canvas.width);
  small.height = Math.max(1, Math.round((canvas.height * small.width) / canvas.width));
  const c = small.getContext("2d");
  if (!c) return false;
  c.drawImage(canvas, 0, 0, small.width, small.height);
  const { data } = c.getImageData(0, 0, small.width, small.height);
  for (let i = 0; i < data.length; i += 4) if (data[i] < 245 || data[i + 1] < 245 || data[i + 2] < 245) return false;
  return true;
}

/** Drawings come as PDFs from the building authority, or as photos of paper. Pages become images here, in the browser. */
export async function planPages(file: File): Promise<{ pages: PlanPage[]; skipped: number }> {
  if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) {
    // The legacy build runs on phones a few years old. The files under /pdfjs come from scripts/copy-pdfjs.mjs.
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url).toString();
    const task = pdfjs.getDocument({
      data: await file.arrayBuffer(),
      wasmUrl: "/pdfjs/wasm/",
      cMapUrl: "/pdfjs/cmaps/",
      cMapPacked: true,
      standardFontDataUrl: "/pdfjs/standard_fonts/",
      iccUrl: "/pdfjs/iccs/",
    });
    const doc = await task.promise;
    try {
      const pages: PlanPage[] = [];
      for (let n = 1; n <= Math.min(doc.numPages, MAX_PDF_PAGES); n++) {
        const page = await doc.getPage(n);
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: Math.min(4, MAX_EDGE / Math.max(base.width, base.height)) });
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        await page.render({ canvas, viewport, background: "#ffffff" }).promise;
        // An empty page is no drawing; often it is a scan this browser could not decode.
        if (!isBlank(canvas)) pages.push({ blob: await toBlob(canvas), width: canvas.width, height: canvas.height, page: n });
        canvas.width = canvas.height = 0;
      }
      if (!pages.length) throw new Error("every page is blank");
      return { pages, skipped: Math.max(0, doc.numPages - MAX_PDF_PAGES) };
    } finally {
      await task.destroy();
    }
  }
  const blob = await resizeForUpload(file, MAX_EDGE, 0.88);
  const bitmap = await createImageBitmap(blob);
  const { width, height } = bitmap;
  bitmap.close();
  return { pages: [{ blob, width, height, page: null }], skipped: 0 };
}
