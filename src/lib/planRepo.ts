import { getDb } from "./db";
import { markPrefix, normalizeMark, type MarkKind, type MarkLevel, type Plan, type PlanEvent, type PlanMark, type PlanPerson, type PlanPoint, type PlanSource, type PlanStatus, type SampleType, type Surface } from "./plans";
import { newId } from "./repo";

type Row = Record<string, unknown>;
const now = () => new Date().toISOString();

const toMark = (r: Row): PlanMark => ({
  id: r.id as string,
  planId: r.plan_id as string,
  number: r.number as number,
  kind: r.kind as MarkKind,
  surface: r.surface as Surface,
  level: r.level as MarkLevel,
  sampleType: (r.sample_type as SampleType | null) ?? null,
  points: JSON.parse(r.points_json as string) as PlanPoint[],
  value: (r.value as number | null) ?? null,
  room: r.room as string,
  note: r.note as string,
});

const toEvent = (r: Row): PlanEvent => ({
  action: r.action as PlanEvent["action"],
  person: r.person as string,
  note: r.note as string,
  createdAt: r.created_at as string,
});

function toPlan(r: Row): Plan {
  const db = getDb();
  return {
    id: r.id as string,
    inspectionId: r.inspection_id as string,
    name: r.name as string,
    source: r.source as PlanSource,
    mime: r.mime as string,
    sizeBytes: r.size_bytes as number,
    width: r.width as number,
    height: r.height as number,
    status: r.status as PlanStatus,
    submittedBy: (r.submitted_by as string | null) ?? null,
    submittedAt: (r.submitted_at as string | null) ?? null,
    reviewedBy: (r.reviewed_by as string | null) ?? null,
    reviewedAt: (r.reviewed_at as string | null) ?? null,
    reviewNote: r.review_note as string,
    createdAt: r.created_at as string,
    marks: (db.prepare("SELECT * FROM plan_marks WHERE plan_id = ? ORDER BY created_at, rowid").all(r.id) as Row[]).map(toMark),
    events: (db.prepare("SELECT * FROM plan_events WHERE plan_id = ? ORDER BY id").all(r.id) as Row[]).map(toEvent),
    people: db.prepare("SELECT person, role FROM plan_people WHERE plan_id = ? ORDER BY rowid").all(r.id) as PlanPerson[],
  };
}

export const listPlans = (inspectionId: string): Plan[] =>
  (getDb().prepare("SELECT * FROM plans WHERE inspection_id = ? ORDER BY position, created_at").all(inspectionId) as Row[]).map(toPlan);

export function getPlan(id: string): Plan | null {
  const r = getDb().prepare("SELECT * FROM plans WHERE id = ?").get(id) as Row | undefined;
  return r ? toPlan(r) : null;
}

export function createPlan(p: Pick<Plan, "id" | "inspectionId" | "name" | "source" | "mime" | "sizeBytes" | "width" | "height">): Plan {
  const ts = now();
  getDb()
    .prepare(
      `INSERT INTO plans (id, inspection_id, position, name, source, mime, size_bytes, width, height, created_at, updated_at)
       VALUES (@id, @inspectionId, (SELECT COALESCE(MAX(position), 0) + 1 FROM plans WHERE inspection_id = @inspectionId),
         @name, @source, @mime, @sizeBytes, @width, @height, @ts, @ts)`,
    )
    .run({ ...p, ts });
  return getPlan(p.id)!;
}

export function renamePlan(id: string, name: string) {
  getDb().prepare("UPDATE plans SET name = ?, updated_at = ? WHERE id = ?").run(name, now(), id);
}

export function deletePlan(id: string) {
  getDb().prepare("DELETE FROM plans WHERE id = ?").run(id);
}

// ---------------------------------------------------------------- marks

export type MarkInput = Pick<PlanMark, "kind" | "surface" | "level" | "sampleType" | "points" | "value" | "room" | "note">;

/** Numbers run across every drawing of the inspection, so S-3 means one sample in the whole report. */
function nextNumber(inspectionId: string, m: Pick<PlanMark, "kind" | "sampleType">): number {
  const rows = getDb()
    .prepare("SELECT m.kind, m.sample_type, m.number FROM plan_marks m JOIN plans p ON p.id = m.plan_id WHERE p.inspection_id = ?")
    .all(inspectionId) as { kind: MarkKind; sample_type: SampleType | null; number: number }[];
  const prefix = markPrefix(m);
  return rows.filter((r) => markPrefix({ kind: r.kind, sampleType: r.sample_type }) === prefix).reduce((n, r) => Math.max(n, r.number), 0) + 1;
}

export function getMark(id: string): PlanMark | null {
  const r = getDb().prepare("SELECT * FROM plan_marks WHERE id = ?").get(id) as Row | undefined;
  return r ? toMark(r) : null;
}

const worked = (planId: string, by: PlanPerson) => getDb().prepare("INSERT OR IGNORE INTO plan_people (plan_id, person, role) VALUES (?, ?, ?)").run(planId, by.person, by.role);

export function addMark(plan: Pick<Plan, "id" | "inspectionId">, input: MarkInput, by: PlanPerson, id = newId(12)): PlanMark {
  const m = normalizeMark(input);
  const ts = now();
  getDb()
    .prepare(
      `INSERT INTO plan_marks (id, plan_id, number, kind, surface, level, sample_type, points_json, value, room, note, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(id, plan.id, nextNumber(plan.inspectionId, m), m.kind, m.surface, m.level, m.sampleType, JSON.stringify(m.points), m.value, m.room, m.note, ts, ts);
  worked(plan.id, by);
  return getMark(id)!;
}

/** The kind stays; another sample type moves the mark to that type's number series. */
export function updateMark(plan: Pick<Plan, "id" | "inspectionId">, mark: PlanMark, patch: Partial<Omit<MarkInput, "kind">>, by: PlanPerson): PlanMark {
  const m = normalizeMark({ ...mark, ...patch });
  const number = markPrefix(m) === markPrefix(mark) ? mark.number : nextNumber(plan.inspectionId, m);
  getDb()
    .prepare("UPDATE plan_marks SET number = ?, surface = ?, level = ?, sample_type = ?, points_json = ?, value = ?, room = ?, note = ?, updated_at = ? WHERE id = ?")
    .run(number, m.surface, m.level, m.sampleType, JSON.stringify(m.points), m.value, m.room, m.note, now(), mark.id);
  worked(plan.id, by);
  return getMark(mark.id)!;
}

export function deleteMark(plan: Pick<Plan, "id">, id: string, by: PlanPerson) {
  getDb().prepare("DELETE FROM plan_marks WHERE id = ?").run(id);
  worked(plan.id, by);
}

// ---------------------------------------------------------------- review

function log(planId: string, action: PlanEvent["action"], person: string, note: string, at: string) {
  getDb().prepare("INSERT INTO plan_events (plan_id, action, person, note, created_at) VALUES (?, ?, ?, ?, ?)").run(planId, action, person, note, at);
}

/** Each step only from the status it belongs to, so two clicks (or two people) can't both take it. */
export function submitPlan(id: string, person: string): boolean {
  const at = now();
  return getDb().transaction(() => {
    const ok =
      getDb()
        .prepare(
          `UPDATE plans SET status = 'submitted', submitted_by = ?, submitted_at = ?, reviewed_by = NULL, reviewed_at = NULL, updated_at = ?
           WHERE id = ? AND status IN ('draft', 'returned')`,
        )
        .run(person, at, at, id).changes === 1;
    if (ok) log(id, "submitted", person, "", at);
    return ok;
  })();
}

/** `seen` is the submission the reviewer looked at: a version sent in after that needs a fresh look. */
export function reviewPlan(id: string, action: "approved" | "returned", person: string, note: string, seen: string | null): boolean {
  const at = now();
  return getDb().transaction(() => {
    const ok =
      getDb()
        .prepare("UPDATE plans SET status = ?, reviewed_by = ?, reviewed_at = ?, review_note = ?, updated_at = ? WHERE id = ? AND status = 'submitted' AND submitted_at = ?")
        .run(action, person, at, note, at, id, seen).changes === 1;
    if (ok) log(id, action, person, note, at);
    return ok;
  })();
}

/** Before the report is signed, the reviewer can open an approved drawing again. */
export function reopenPlan(id: string, person: string, note: string): boolean {
  const at = now();
  return getDb().transaction(() => {
    const ok =
      getDb()
        .prepare("UPDATE plans SET status = 'returned', reviewed_by = ?, reviewed_at = ?, review_note = ?, updated_at = ? WHERE id = ? AND status = 'approved'")
        .run(person, at, note, at, id).changes === 1;
    if (ok) log(id, "reopened", person, note, at);
    return ok;
  })();
}

/** The owner's own unsent drawings. One that someone else has worked on is theirs to finish and send. */
export const ownerDrafts = (plans: Plan[]) => plans.filter((p) => p.status === "draft" && p.marks.length > 0 && p.people.every((x) => x.role === "owner"));

/** Drawings the owner marked but never sent go to the reviewer with the rest of the inspection. */
export function submitOpenPlans(inspectionId: string, person: string) {
  for (const p of ownerDrafts(listPlans(inspectionId))) submitPlan(p.id, person);
}
