import type { HouseOutline } from "../houseMap";

/** Round scale-bar lengths, in metres. */
const BARS = [1, 2, 5, 10, 20, 50];

/**
 * The house's footprint as a drawing to mark on when no floor plan is at hand: walls to scale, a metre grid,
 * north up and a scale bar.
 */
export async function outlineDrawing(outline: HouseOutline, scaleText: string): Promise<{ blob: Blob; width: number; height: number }> {
  const pts = outline.rings.flat();
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const size = Math.max(x1 - x0, y1 - y0, 1);
  const scale = 1500 / size;
  const pad = 170;
  const width = Math.round((x1 - x0) * scale + pad * 2);
  const height = Math.round((y1 - y0) * scale + pad * 2);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const c = canvas.getContext("2d");
  if (!c) throw new Error("no canvas");
  const X = (x: number) => pad + (x - x0) * scale;
  const Y = (y: number) => height - pad - (y - y0) * scale;

  c.fillStyle = "#fff";
  c.fillRect(0, 0, width, height);
  c.strokeStyle = "#e6ecea";
  c.lineWidth = 1.5;
  const step = size > 60 ? 5 : 1;
  for (let m = -Math.ceil(pad / scale / step) * step; m <= size + pad / scale; m += step) {
    c.beginPath();
    c.moveTo(X(x0 + m), 0);
    c.lineTo(X(x0 + m), height);
    c.moveTo(0, Y(y0 + m));
    c.lineTo(width, Y(y0 + m));
    c.stroke();
  }
  c.beginPath();
  for (const ring of outline.rings) {
    ring.forEach(([x, y], i) => (i ? c.lineTo(X(x), Y(y)) : c.moveTo(X(x), Y(y))));
    c.closePath();
  }
  c.fillStyle = "rgba(255,255,255,0.85)";
  c.fill("evenodd");
  c.strokeStyle = "#0d2621";
  c.lineWidth = 11;
  c.lineJoin = "miter";
  c.stroke();

  c.fillStyle = "#0d2621";
  c.font = "600 26px system-ui, sans-serif";
  const bar = BARS.filter((b) => b <= size / 2).pop() ?? 1;
  c.fillRect(40, height - 48, bar * scale, 8);
  c.fillText(`${bar} m · ${scaleText}`, 40, height - 62);
  c.textAlign = "center";
  c.fillText("N", width - 60, 58);
  c.beginPath();
  c.moveTo(width - 60, 70);
  c.lineTo(width - 46, 108);
  c.lineTo(width - 74, 108);
  c.fill();
  c.font = "20px system-ui, sans-serif";
  c.textAlign = "right";
  c.fillStyle = "#5b6a65";
  c.fillText(outline.credit, width - 30, height - 30);

  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("encode failed"))), "image/png"));
  return { blob, width, height };
}
