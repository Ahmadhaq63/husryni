/**
 * Drawings: a floor plan with numbered marks, as Icelandic moisture and mould reports draw them.
 *
 * The shape says which surface was looked at (circle = floor, square = wall, triangle = ceiling) and the fill says
 * the result (green, yellow, red; white while a lab result is awaited). Damp areas are drawn separately, as a strip
 * along a wall or a hatched area. No standard fixes these signs, so every drawing prints its own legend.
 *
 * Pure module (no database, no React): shared by the editor, the report, the API and the tests.
 */
import { moistureLevel } from "./standard";
import type { InspectionStatus, L10n, Tier } from "./types";

export const SURFACES = ["floor", "wall", "ceiling"] as const;
export type Surface = (typeof SURFACES)[number];

/** Points: sample, moisture, visible. Lines: strip, crack. Areas: area, blocked. */
export const MARK_KINDS = ["moisture", "sample", "visible", "strip", "crack", "area", "blocked"] as const;
export type MarkKind = (typeof MARK_KINDS)[number];
export type MarkGeometry = "point" | "line" | "area";
export const GEOMETRY: Record<MarkKind, MarkGeometry> = {
  moisture: "point",
  sample: "point",
  visible: "point",
  strip: "line",
  crack: "line",
  area: "area",
  blocked: "area",
};

/** none = has no result of its own (strips, areas); pending = waiting for the lab. */
export const MARK_LEVELS = ["none", "pending", "ok", "watch", "bad"] as const;
export type MarkLevel = (typeof MARK_LEVELS)[number];

export const SAMPLE_TYPES = ["material", "tape", "air", "dna"] as const;
export type SampleType = (typeof SAMPLE_TYPES)[number];

export const PLAN_STATUSES = ["draft", "submitted", "returned", "approved"] as const;
export type PlanStatus = (typeof PLAN_STATUSES)[number];
export const PLAN_SOURCES = ["upload", "outline"] as const;
export type PlanSource = (typeof PLAN_SOURCES)[number];

/** x and y as a share of the drawing's width and height (0–1), so marks fit at any size. */
export type PlanPoint = [number, number];

export interface PlanMark {
  id: string;
  planId: string;
  number: number;
  kind: MarkKind;
  surface: Surface;
  level: MarkLevel;
  sampleType: SampleType | null;
  /** Point marks: [the spot, where the symbol sits]; a leader line joins them. Others: the line or outline. */
  points: PlanPoint[];
  /** WME % for a moisture reading. */
  value: number | null;
  room: string;
  note: string;
}

export const PLAN_ROLES = ["owner", "surveyor", "inspector"] as const;
export type PlanRole = (typeof PLAN_ROLES)[number];
export interface PlanPerson {
  person: string;
  role: PlanRole;
}

export interface PlanEvent {
  action: "submitted" | "returned" | "approved" | "reopened";
  person: string;
  note: string;
  createdAt: string;
}

export interface Plan {
  id: string;
  inspectionId: string;
  name: string;
  source: PlanSource;
  mime: string;
  sizeBytes: number;
  width: number;
  height: number;
  status: PlanStatus;
  submittedBy: string | null;
  submittedAt: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewNote: string;
  createdAt: string;
  marks: PlanMark[];
  events: PlanEvent[];
  /** Everyone who has worked on the marks. */
  people: PlanPerson[];
}
/** What a browser gets: never the inspection's id, which opens old orders that have no code. */
export type PlanSheet = Omit<Plan, "inspectionId" | "mime" | "sizeBytes">;

export const MAX_PLANS = 12;
export const MAX_MARKS = 200;
export const MAX_POINTS = 60;

// ---------------------------------------------------------------- rules

export const planEditable = (p: Pick<Plan, "status">) => p.status === "draft" || p.status === "returned";

/** Drawings can change until the report is final. */
export const plansOpen = (s: InspectionStatus) => s === "capturing" || s === "in_review";

const nameKey = (s: string) => s.normalize("NFC").toLocaleLowerCase("is").replace(/\s+/g, " ").trim();
/** Two pairs of eyes: nobody approves a drawing they submitted. */
export const samePerson = (a: string | null, b: string | null) => !!a && !!b && nameKey(a) === nameKey(b);

/** Nobody reviews their own work: not the person who sent the drawing, nor anyone who worked on its marks. */
export const tookPart = (p: Pick<Plan, "submittedBy" | "people">, name: string) => samePerson(name, p.submittedBy) || p.people.some((x) => samePerson(name, x.person));

export const missingValues = (marks: PlanMark[]) => marks.filter((m) => m.kind === "moisture" && m.value == null);

/** For readers who are not told who ordered the inspection: the owner's side is named by its role. */
export function hideOwners(plans: Plan[], owners: string[], word: string): Plan[] {
  const all = [...owners, ...plans.flatMap((p) => p.people.filter((x) => x.role === "owner").map((x) => x.person))];
  const name = <T extends string | null>(s: T) => (all.some((o) => samePerson(o, s)) ? word : s) as T;
  return plans.map((p) => ({
    ...p,
    submittedBy: name(p.submittedBy),
    people: p.people.map((x) => (x.role === "owner" ? { ...x, person: word } : { ...x, person: name(x.person) })),
    events: p.events.map((e) => ({ ...e, person: name(e.person) })),
  }));
}

/** Why this drawing can't go to review or into a report yet, or null. */
export function planProblem(p: Pick<Plan, "name" | "marks">): L10n | null {
  if (p.marks.length === 0) return { is: "Settu að minnsta kosti eina merkingu á teikninguna.", en: "Put at least one mark on the drawing." };
  const codes = missingValues(p.marks).map(markCode).join(", ");
  return codes ? { is: `Mæligildi vantar á „${p.name}“: ${codes}.`, en: `No value yet on “${p.name}”: ${codes}.` } : null;
}

export const pointsFit = (kind: MarkKind, n: number) =>
  GEOMETRY[kind] === "point" ? n === 2 : GEOMETRY[kind] === "line" ? n >= 2 && n <= MAX_POINTS : n >= 3 && n <= MAX_POINTS;

/** What a mark must be, whatever was sent: a reading's colour follows its value, areas carry no result. */
export function normalizeMark<T extends Pick<PlanMark, "kind" | "surface" | "level" | "sampleType" | "value">>(m: T): T {
  const next = { ...m };
  next.sampleType = m.kind === "sample" ? (m.sampleType ?? "material") : null;
  next.value = m.kind === "moisture" ? m.value : null;
  if (m.kind === "strip") next.surface = "wall";
  if (m.kind === "area" && m.surface === "wall") next.surface = "floor";
  if (m.kind === "moisture") next.level = m.value == null ? "none" : ({ dry: "ok", at_risk: "watch", wet: "bad" } as const)[moistureLevel(m.value)];
  else if (m.kind === "sample") next.level = m.level === "none" ? "pending" : m.level;
  else if (m.kind === "visible" || m.kind === "crack") next.level = m.level === "none" || m.level === "pending" ? "watch" : m.level;
  else next.level = "none";
  return next;
}

/** Drawings a reader of the report sees. A verified report shows approved ones only; the inspector's preview, all. */
export function plansInReport(plans: Plan[], tier: Tier, status: InspectionStatus): Plan[] {
  if (tier === "verified") return status === "verified" ? plans.filter((p) => p.status === "approved") : plans;
  return plans.filter((p) => p.marks.length > 0);
}

/** Drawings that still need a reviewer's decision before signing. A drawing nobody has marked is not part of the report. */
export const plansWaiting = (plans: Plan[]): Plan[] => plans.filter((p) => p.status !== "approved" && (p.marks.length > 0 || p.status !== "draft"));

/** Of those, the ones a reviewer can decide now; the rest are still with whoever is drawing. */
export const plansToReview = (plans: Plan[]): Plan[] => plans.filter((p) => p.status === "submitted");

/** Red marks on the drawings: the report's grade comes from findings, so each should also be one of those. */
export const redMarks = (plans: Plan[]): number => plans.reduce((n, p) => n + p.marks.filter((m) => m.level === "bad").length, 0);

// ---------------------------------------------------------------- signs and words

const SAMPLE_PREFIX: Record<SampleType, string> = { material: "S", tape: "T", air: "L", dna: "DNA" };
/** Marks are numbered within their own series: S-1, S-2 … for samples, R-1 … for readings. "" = not numbered. */
export function markPrefix(m: Pick<PlanMark, "kind" | "sampleType">): string {
  if (m.kind === "sample") return SAMPLE_PREFIX[m.sampleType ?? "material"];
  return { moisture: "R", visible: "A", crack: "A", strip: "F", area: "F", blocked: "" }[m.kind];
}
/** A mark that is still being saved has no number yet (0). */
export const markCode = (m: Pick<PlanMark, "kind" | "sampleType" | "number">) => (markPrefix(m) ? `${markPrefix(m)}-${m.number || "…"}` : "");
/** What each series stands for, in the order the legend lists them. */
export const PREFIX_LABEL: Record<string, L10n> = {
  R: { is: "rakamæling", en: "moisture reading" },
  S: { is: "efnissýni", en: "material sample" },
  T: { is: "límbandssýni", en: "tape sample" },
  L: { is: "loftsýni", en: "air sample" },
  DNA: { is: "ryksýni", en: "dust sample" },
  A: { is: "ummerki eða sprunga", en: "visible signs or crack" },
  F: { is: "raki í vegg eða rakasvæði", en: "damp wall or area" },
};

export const LEVEL_FILL: Record<MarkLevel, string> = { none: "#ffffff", pending: "#ffffff", ok: "#2f9e60", watch: "#f2c037", bad: "#b3211c" };
/** Drawn inside the sign, so the result never depends on telling red from green. */
export const LEVEL_GLYPH: Record<MarkLevel, string> = { none: "", pending: "", ok: "✓", watch: "!", bad: "✕" };
export const LEVEL_TEXT: Record<MarkLevel, string> = { none: "#0d2621", pending: "#0d2621", ok: "#ffffff", watch: "#0d2621", bad: "#ffffff" };
/** Surfaces of damp areas: blue floor, orange wall, purple ceiling; grey was not inspected. */
export const SURFACE_COLOR: Record<Surface, string> = { floor: "#2374c6", wall: "#e07b12", ceiling: "#7d45b8" };
export const BLOCKED_COLOR = "#7b8794";

export const SURFACE_LABEL: Record<Surface, L10n> = {
  floor: { is: "Gólf", en: "Floor" },
  wall: { is: "Veggur", en: "Wall" },
  ceiling: { is: "Loft", en: "Ceiling" },
};
export const KIND_LABEL: Record<MarkKind, L10n> = {
  moisture: { is: "Rakamæling", en: "Moisture reading" },
  sample: { is: "Sýni", en: "Sample" },
  visible: { is: "Sýnileg ummerki", en: "Visible signs" },
  strip: { is: "Raki í vegg", en: "Damp along wall" },
  crack: { is: "Sprunga", en: "Crack" },
  area: { is: "Rakasvæði", en: "Damp area" },
  blocked: { is: "Ekki skoðað", en: "Not inspected" },
};
export const KIND_HINT: Record<MarkKind, L10n> = {
  moisture: { is: "Smelltu þar sem mælt var.", en: "Tap where you measured." },
  sample: { is: "Smelltu þar sem sýnið var tekið.", en: "Tap where the sample was taken." },
  visible: { is: "Smelltu þar sem mygla, lekaför eða skemmd sést.", en: "Tap where mould, leak marks or damage show." },
  strip: { is: "Dragðu línu eftir veggnum.", en: "Draw a line along the wall." },
  crack: { is: "Dragðu línu eftir sprungunni.", en: "Draw a line along the crack." },
  area: { is: "Smelltu á hvert horn svæðisins og lokaðu því svo.", en: "Tap each corner of the area, then close it." },
  blocked: { is: "Smelltu á hvert horn rýmisins sem ekki var skoðað og lokaðu því svo.", en: "Tap each corner of the room that was not inspected, then close it." },
};
export const SAMPLE_LABEL: Record<SampleType, L10n> = {
  material: { is: "Efnissýni", en: "Material sample" },
  tape: { is: "Límbandssýni", en: "Tape sample" },
  air: { is: "Loftsýni", en: "Air sample" },
  dna: { is: "DNA-ryksýni", en: "DNA dust sample" },
};
const SAMPLE_LEVEL: Record<MarkLevel, L10n> = {
  none: { is: "—", en: "—" },
  pending: { is: "Beðið eftir niðurstöðu", en: "Awaiting lab result" },
  ok: { is: "Enginn vöxtur", en: "No growth" },
  watch: { is: "Vottur, t.d. gró", en: "Traces, e.g. spores" },
  bad: { is: "Vöxtur", en: "Growth" },
};
const SIGN_LEVEL: Record<MarkLevel, L10n> = {
  none: { is: "—", en: "—" },
  pending: { is: "—", en: "—" },
  ok: { is: "Þurrt eða eldra", en: "Dry or old" },
  watch: { is: "Fylgjast með", en: "Keep an eye on" },
  bad: { is: "Virk skemmd", en: "Active damage" },
};
const READING_LEVEL: Record<MarkLevel, L10n> = {
  none: { is: "Mæligildi vantar", en: "No value yet" },
  pending: { is: "—", en: "—" },
  ok: { is: "Þurrt", en: "Dry" },
  watch: { is: "Áhættusvæði", en: "At risk" },
  bad: { is: "Blautt", en: "Wet" },
};
export const levelLabel = (kind: MarkKind, level: MarkLevel): L10n =>
  (kind === "sample" ? SAMPLE_LEVEL : kind === "moisture" ? READING_LEVEL : SIGN_LEVEL)[level];
/** Results a person can choose for this kind; a reading's follows from its value. */
export const LEVEL_CHOICES: Partial<Record<MarkKind, MarkLevel[]>> = {
  sample: ["pending", "ok", "watch", "bad"],
  visible: ["ok", "watch", "bad"],
  crack: ["ok", "watch", "bad"],
};
export const PLAN_STATUS_LABEL: Record<PlanStatus, L10n> = {
  draft: { is: "Í vinnslu", en: "In progress" },
  submitted: { is: "Bíður yfirferðar", en: "Waiting for review" },
  returned: { is: "Send til baka", en: "Sent back" },
  approved: { is: "Samþykkt", en: "Approved" },
};
export const EVENT_LABEL: Record<PlanEvent["action"], L10n> = {
  submitted: { is: "Send í yfirferð", en: "Sent for review" },
  returned: { is: "Send til baka", en: "Sent back" },
  approved: { is: "Samþykkt", en: "Approved" },
  reopened: { is: "Opnuð aftur", en: "Reopened" },
};
