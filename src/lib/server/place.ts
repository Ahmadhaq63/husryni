import "server-only";
import { findPlace, type RegisterPlace } from "../addressIndex";
import { floorPlanLink } from "../municipal";
import type { Inspection, Lang } from "../types";
import { addressDb } from "./addressDb";

/** The house in the address register: looked up locally, null when unknown. */
export function placeOf(i: Pick<Inspection, "heinum" | "address" | "postalCode">): RegisterPlace | null {
  try {
    const db = addressDb();
    return db ? findPlace(db, { heinum: i.heinum, address: i.address, postcode: i.postalCode }) : null;
  } catch (e) {
    console.error("[place] lookup failed", e);
    return null;
  }
}

export function planArchive(i: Inspection, lang: Lang): { name: string; url: string; direct: boolean } | null {
  const link = floorPlanLink(i, placeOf(i)?.landnr ?? null);
  return link && { name: link.archive.name[lang], url: link.url, direct: link.direct };
}
