import { getDict } from "@/lib/i18n";
import { footprintArea, type HouseMap, type Ring } from "@/lib/houseMap";
import type { Lang } from "@/lib/types";

const W = 96; // metres across
const H = 60;
const path = (r: Ring) => `${r.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(2)} ${(-y).toFixed(2)}`).join("")}Z`;

/** The house on a map: footprint, plot and neighbours, north up. Drawn by us from open data (no map tiles). */
export default function HouseMapCard({ map, lang, address }: { map: HouseMap; lang: Lang; address: string }) {
  const t = getDict(lang);
  // Centre on the house itself; the address point can sit at the front door.
  const pts = map.outline?.rings[0] ?? map.parcel[0] ?? [[0, 0]];
  const mid = (k: 0 | 1) => (Math.min(...pts.map((p) => p[k])) + Math.max(...pts.map((p) => p[k]))) / 2;
  const span = Math.max((Math.max(...pts.map((p) => p[0])) - Math.min(...pts.map((p) => p[0]))) / W, (Math.max(...pts.map((p) => p[1])) - Math.min(...pts.map((p) => p[1]))) / H);
  const z = Math.max(1, span * 1.5); // a large building or plot still fits
  const [w, h] = [W * z, H * z];
  const [x0, y0] = [mid(0) - w / 2, -mid(1) - h / 2];
  const area = map.outline ? Math.round(footprintArea(map.outline.rings)) : null;
  const bar = z > 2.2 ? 50 : z > 1.2 ? 20 : 10;
  return (
    <figure className="hm">
      <div className="hm__box">
        <svg viewBox={`${x0.toFixed(2)} ${y0.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)}`} role="img" aria-label={`${t.hmTitle}: ${address}`}>
          <rect x={x0} y={y0} width={w} height={h} fill="#eef2ee" />
          {map.others.map((r, i) => (
            <path key={i} d={path(r)} fill="#d3dad6" stroke="#b9c3be" strokeWidth={0.25 * z} />
          ))}
          {map.parcel.map((r, i) => (
            <path key={i} d={path(r)} fill="#2fb5a0" fillOpacity="0.12" stroke="#0f5c4d" strokeWidth={0.4 * z} strokeDasharray={`${1.6 * z} ${z}`} />
          ))}
          {map.outline && <path d={map.outline.rings.map(path).join("")} fill="#0f5c4d" fillRule="evenodd" stroke="#072e27" strokeWidth={0.4 * z} />}
          <g transform={`translate(${x0 + w - 5 * z} ${y0 + 6 * z}) scale(${z})`} fill="#0d2621" textAnchor="middle">
            <path d="M0 -3L1.7 2L0 1L-1.7 2Z" />
            <text y="5.6" fontSize="3" fontWeight="700">
              N
            </text>
          </g>
          <g transform={`translate(${x0 + 3 * z} ${y0 + h - 3 * z})`} fill="#0d2621">
            <rect width={bar} height={0.7 * z} />
            <text y={-1 * z} fontSize={2.6 * z} fontWeight="600">
              {bar} m
            </text>
          </g>
        </svg>
      </div>
      <figcaption>
        {area ? `${t.hmFootprint.replace("{n}", String(area))} · ` : ""}
        {map.credits.join(" · ")}
      </figcaption>
    </figure>
  );
}
