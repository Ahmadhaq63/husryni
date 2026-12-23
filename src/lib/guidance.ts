import type { L10n, Lang } from "./types";

/**
 * Published Icelandic building guidance behind the checklist. Everything here is our own short
 * paraphrase with a link: the Rb sheets are copyrighted, so never paste their text or drawings.
 * Figures are design requirements for new work. Older houses were built to other rules, so they
 * help explain what to look at; a photo alone can't show that a house breaks them.
 */
export const SOURCES = {
  regulation: {
    title: { is: "Byggingarreglugerð 112/2012", en: "Building Regulation 112/2012 (Icelandic)" },
    version: { is: "samantekt frá nóvember 2021", en: "consolidated November 2021" },
    url: "https://hms-web.cdn.prismic.io/hms-web/e7b857b3-e3fe-402b-ac4a-31d3e720c9b6_uppfaerd-byggingarreglugerd-eftir-11-breytingu.pdf",
  },
  damp: {
    title: { is: "Rb-blað (I4).006, varnir gegn rakaskemmdum", en: "Rb sheet (I4).006, preventing damp damage (Icelandic)" },
    version: { is: "2020", en: "2020" },
    url: "https://www.nmi.is/static/files/RB/varnir_gegn_rakaskemmdum.pdf",
  },
  roofs: {
    title: { is: "Rb-blað (27).001, þök", en: "Rb sheet (27).001, roofs (Icelandic)" },
    version: { is: "2020", en: "2020" },
    url: "https://www.nmi.is/static/files/RB/rb_thok.pdf",
  },
} as const;

export type SourceId = keyof typeof SOURCES;

export interface Guidance {
  /** Shown to the person taking photos. */
  why: L10n;
  /** English context for the AI. */
  ai: string;
  sources: { id: SourceId; ref?: string }[];
}

export const GUIDANCE: Record<string, Guidance> = {
  roof: {
    why: {
      is: "Þök leka helst þar sem halli er lítill eða klæðningin er rofin, t.d. við reykháf og þakglugga. Í dag er miðað við minnst 14° halla undir bárujárni og 1:40 undir pappa eða dúk.",
      en: "Roofs mostly leak where the slope is low or the covering is interrupted, such as at chimneys and roof windows. Today's minimum slope is 14° for corrugated iron and 1:40 for felt or membrane.",
    },
    ai: "Current minimum slopes: corrugated iron 14°, single-lock metal 11°, double-lock 4°, felt or membrane 1:40. Flat roofs need enough outlets plus an emergency overflow. Slope cannot be measured from a photo; mention it only as something to check.",
    sources: [{ id: "regulation", ref: "10.5.4" }, { id: "roofs" }],
  },
  attic: {
    why: {
      is: "Loft þarf að leika um þakið ofan við einangrun svo raki þorni. Miðað er við minnst 25 mm loftbil og 1.000 mm² loftunarop á hvern fermetra þaks.",
      en: "Air has to move above the insulation so moisture can dry out. The reference is an air gap of at least 25 mm and 1,000 mm² of vent opening per square metre of roof.",
    },
    ai: "Ventilated roofs need an air gap of at least 25 mm above the insulation and at least 1,000 mm² of vent opening per m² of roof. Insulation pushed against the roof boards or covered eave vents block this.",
    sources: [{ id: "regulation", ref: "10.5.4" }, { id: "roofs" }],
  },
  facade: {
    why: {
      is: "Slagregn kemst á bak við flestar klæðningar. Þess vegna á að vera loftbil, minnst 20 mm, sem hleypir vatni út og lofti inn. Myndaðu neðri brún klæðningar ef hún er á húsinu.",
      en: "Wind-driven rain gets behind most cladding. That is why there should be a gap of at least 20 mm that lets water out and air in. If the house is clad, photograph the bottom edge.",
    },
    ai: "Ventilated cladding needs a cavity of at least 20 mm that is open at the bottom and top. If cladding is visible, look for a sealed bottom edge, missing drainage or stains below joints. The cavity depth cannot be judged from an ordinary photo.",
    sources: [{ id: "regulation", ref: "10.5.5" }],
  },
  foundation_drainage: {
    why: {
      is: "Jörðin á að halla frá húsinu svo regnvatn renni ekki að sökklinum.",
      en: "The ground should slope away from the house so rainwater doesn't run towards the foundation.",
    },
    ai: "Ground next to the building should slope away from it so surface water is led off.",
    sources: [{ id: "regulation", ref: "10.5.2" }],
  },
  bathroom: {
    why: {
      is: "Gólf í votrými á að halla að niðurfalli og niðurfallið á að vera aðgengilegt til þrifa. Þannig fer vatn þangað sem það á að fara ef eitthvað lekur.",
      en: "A wet-room floor should fall towards the drain, and the drain should be reachable for cleaning. Then water goes where it should if something leaks.",
    },
    ai: "Wet-room floors should fall towards a drain that is accessible and not hidden under a fixed bath or cabinet. The waterproofing layer cannot be seen in photos; say so rather than assuming it is sound.",
    sources: [{ id: "regulation", ref: "10.5.7, 6.7.5" }],
  },
  laundry: {
    why: {
      is: "Þvottarými þarf niðurfall og gólf sem hallar að því, því slöngur og tengi geta gefið sig.",
      en: "A laundry needs a floor drain and a floor that falls towards it, because hoses and connections can fail.",
    },
    ai: "Laundry floors should fall towards an accessible floor drain.",
    sources: [{ id: "regulation", ref: "10.5.7, 6.7.5" }],
  },
  walls_ceilings: {
    why: {
      is: "Mygla getur vaxið þegar rakastig við yfirborð er hátt lengi, um 70% eða meira. Köld horn og svæði bak við húsgögn við útveggi eru þess vegna fyrstu staðirnir til að skoða.",
      en: "Mould can grow when the humidity at a surface stays high for long, around 70% or more. So cold corners and the space behind furniture on outside walls are the first places to look.",
    },
    ai: "Mould can grow when relative humidity at a material's surface stays around 70% or higher. Cold corners and thermal bridges reach this first.",
    sources: [{ id: "damp" }],
  },
  ventilation: {
    why: {
      is: "Raki frá sturtu, eldamennsku og þvotti þarf að komast út. Ef hann situr eftir þéttist hann á köldum flötum og mygla getur myndast.",
      en: "Moisture from showers, cooking and laundry has to get out. If it stays, it condenses on cold surfaces and mould can form.",
    },
    ai: "Indoor moisture that is not extracted condenses on the coldest surfaces; condensation on glazing is an early sign.",
    sources: [{ id: "damp" }],
  },
};

/** The guidance for one checklist item, ready to show. */
export function guidanceFor(key: string, lang: Lang) {
  const g = GUIDANCE[key];
  if (!g) return null;
  return {
    why: g.why[lang],
    sources: g.sources.map(({ id, ref }) => ({
      label: `${SOURCES[id].title[lang]}${ref ? `, ${lang === "is" ? "gr." : "art."} ${ref}` : ""} (${SOURCES[id].version[lang]})`,
      url: SOURCES[id].url,
    })),
  };
}
