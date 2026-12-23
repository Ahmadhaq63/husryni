import { Suspense, type ReactNode } from "react";
import HouseMapCard from "./HouseMapCard";
import { houseMap } from "@/lib/server/houseMap";
import type { Inspection, Lang } from "@/lib/types";

async function Lookup({ inspection, lang, children }: Props) {
  const map = await houseMap(inspection);
  return map && children(<HouseMapCard map={map} lang={lang} address={inspection.address} />);
}
interface Props {
  inspection: Inspection;
  lang: Lang;
  /** What goes around the map; left out altogether when there is no map. */
  children: (map: ReactNode) => ReactNode;
}

/** The house on a map, arriving when it is ready: a slow map service never holds up the page around it. */
export default function HouseMapSlot(props: Props) {
  return (
    <Suspense fallback={null}>
      <Lookup {...props} />
    </Suspense>
  );
}
