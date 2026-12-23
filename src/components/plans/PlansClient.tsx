"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, useTransition } from "react";
import CodeReveal from "../CodeReveal";
import { Chip, type ChipTone } from "../report/ui";
import PlanEditor from "./PlanEditor";
import { markTitle } from "./PlanView";
import type { MarkStore } from "@/lib/client/markStore";
import { dropStores, forgetPlan, keepOnly, leftovers, linkStore, planStore, pullPlan, unsavedPlans, type StoreLink } from "@/lib/client/planStores";
import { planPages } from "@/lib/client/planFile";
import { outlineDrawing } from "@/lib/client/outline";
import type { HouseOutline } from "@/lib/houseMap";
import { getDict } from "@/lib/i18n";
import { EVENT_LABEL, MAX_PLANS, PLAN_STATUS_LABEL, markCode, missingValues, planEditable, planProblem, tookPart, type Plan, type PlanSheet, type PlanStatus } from "@/lib/plans";
import type { PlanSheetView } from "@/lib/server/planSheets";
import type { Lang } from "@/lib/types";

export type PlansRole = "owner" | "surveyor" | "inspector";
export interface SurveyorView {
  id: string;
  person: string;
  token: string;
  openedText: string | null;
}

export const PLAN_TONE: Record<PlanStatus, { tone: ChipTone; icon: string }> = {
  draft: { tone: "neutral", icon: "bi-pencil" },
  submitted: { tone: "brand", icon: "bi-hourglass-split" },
  returned: { tone: "warning", icon: "bi-arrow-return-left" },
  approved: { tone: "success", icon: "bi-check2-circle" },
};

const NO_MARKS = { marks: [], failed: {}, saving: false, unsaved: false, vanished: 0 };
/** How often an open drawing asks what others have done to it. */
const PULL_MS = 20_000;
const NAME_KEY = "husryni_reviewer";

export default function PlansClient({
  inspectionId,
  lang,
  role,
  person,
  survey,
  plans: given,
  reviewed,
  outline,
  archive,
  surveyors,
  origin = "",
}: {
  /** Not for a surveyor: the id is the owner's own link. */
  inspectionId?: string;
  lang: Lang;
  role: PlansRole;
  /** Who is drawing, when known (from their code). An inspector types their name. */
  person: string;
  /** The surveyor link's token. */
  survey?: string;
  plans: PlanSheetView[];
  /** The tier where a reviewer approves drawings. */
  reviewed: boolean;
  /** The house's footprint from the map, when there is one. */
  outline: HouseOutline | null;
  /** Where the approved floor plans of this house can be found. */
  archive: { name: string; url: string; direct: boolean } | null;
  surveyors?: SurveyorView[];
  origin?: string;
}) {
  const t = getDict(lang);
  const router = useRouter();
  const [, startRefresh] = useTransition();
  const refresh = useCallback(() => startRefresh(() => router.refresh()), [router]);
  /** Deleted just now, here or elsewhere: gone from the page before the server's new list arrives. */
  const [removed, setRemoved] = useState<string[]>([]);
  const plans = useMemo(() => given.filter((p) => !removed.includes(p.id)), [given, removed]);
  const [open, setOpen] = useState<string | null>(plans[0]?.id ?? null);
  const [busy, setBusy] = useState<string | null>(null);
  /** `flow`: the drawing and stage whose buttons were pressed; the message goes beside them, and only there. */
  const [error, setError] = useState<{ text: string; flow: string | null } | null>(null);
  const [focus, setFocus] = useState<{ id: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [rights, setRights] = useState(false);
  const [name, setName] = useState("");
  /** One per drawing: a note never goes out with another. */
  const [notes, setNotes] = useState<Record<string, string>>({});
  const file = useRef<HTMLInputElement>(null);
  const plan = plans.find((p) => p.id === open) ?? plans[plans.length - 1] ?? null;
  const inspector = role === "inspector";
  const who = (person || name).trim();
  const headers = useMemo((): Record<string, string> => {
    if (survey) return { "x-survey": survey };
    if (role === "owner") return { "x-inspection": inspectionId ?? "" };
    return { "x-review": inspectionId ?? "", "x-person": encodeURIComponent(who) };
  }, [survey, role, inspectionId, who]);

  // An inspector types their name (the passcode is shared); this browser remembers it.
  useEffect(() => {
    if (inspector) setName(localStorage.getItem(NAME_KEY) ?? "");
  }, [inspector]);
  const rename = (v: string) => {
    setName(v);
    localStorage.setItem(NAME_KEY, v);
  };

  const scope = survey ? `survey:${survey}` : `${role}:${inspectionId}`;
  const store = plan ? planStore(scope, plan) : null;
  const read = () => store?.getSnapshot() ?? NO_MARKS;
  const snap = useSyncExternalStore(store?.subscribe ?? (() => () => {}), read, read);
  const markCount = snap.marks.length;
  const note = (plan && notes[plan.id]) || "";
  const planId = plan?.id ?? null;
  const flowKey = plan ? `${plan.id}:${plan.status}` : null;

  /** Being deleted from this page: a save that was still on its way must not blame someone else. */
  const deleting = useRef(new Set<string>());
  const drawingGone = useCallback(
    (id: string) => {
      if (deleting.current.has(id)) return;
      setRemoved((x) => [...x, id]);
      forgetPlan(id);
      setNotice(t.plDrawingGone);
      refresh();
    },
    [t, refresh],
  );
  const link = useCallback(
    (id: string): StoreLink => ({
      headers,
      text: (e, offline) => (offline ? t.plSaveFailed : (e?.[lang] ?? t.error)),
      stale: refresh,
      gone: () => drawingGone(id),
    }),
    [headers, lang, t, refresh, drawingGone],
  );
  useEffect(() => {
    for (const p of plans) linkStore(scope, p, link(p.id));
  }, [plans, scope, link]);

  // Others may be drawing too, and the browser's Back button can bring up an old copy of this page.
  const pull = useCallback(async () => (plan && store ? pullPlan(store, plan, link(plan.id)) : "same"), [plan, store, link]);
  const latestPull = useRef(pull);
  useEffect(() => {
    latestPull.current = pull;
  });
  useEffect(() => {
    const look = () => document.visibilityState === "visible" && void latestPull.current();
    look();
    const every = setInterval(look, PULL_MS);
    window.addEventListener("focus", look);
    document.addEventListener("visibilitychange", look);
    return () => {
      clearInterval(every);
      window.removeEventListener("focus", look);
      document.removeEventListener("visibilitychange", look);
    };
  }, [store]);

  // Changes that were still on their way when somebody else sent or reviewed the drawing. Found after mounting:
  // the server knows nothing of them.
  const [left, setLeft] = useState<MarkStore[]>([]);
  useEffect(() => {
    setLeft(plan ? leftovers(scope, plan) : []);
  }, [scope, plan]);

  // Work left on a drawing that has been deleted since can only be let go of.
  useEffect(() => {
    if (keepOnly(scope, given.map((p) => p.id))) setNotice(t.plDrawingGone);
  }, [scope, given, t]);

  // Point at the drawings with unsaved marks, and start with the first of them.
  const [unsaved, setUnsaved] = useState<string[]>([]);
  useEffect(() => {
    setUnsaved(unsavedPlans(scope));
  }, [scope, snap, left, plan]);
  const [first] = useState(plans[0]?.id);
  useEffect(() => {
    const waiting = unsavedPlans(scope)[0];
    if (waiting) setOpen((o) => (o === (first ?? null) ? waiting : o));
  }, [scope, first]);

  async function request(path: string, init: RequestInit, flow: string | null = null): Promise<Response | null> {
    setError(null);
    try {
      const res = await fetch(path, { ...init, headers: { ...headers, ...(init.body && !(init.body instanceof FormData) ? { "Content-Type": "application/json" } : {}) } });
      if (res.ok) return res;
      const body = await res.json().catch(() => null);
      const about = /^\/api\/plans\/([\w-]+)/.exec(path)?.[1];
      if (res.status === 410 && about) {
        deleting.current.delete(about);
        drawingGone(about);
        return null;
      }
      // Somebody else was faster: show how things stand now.
      if (res.status === 409 || res.status === 423) refresh();
      setError({ text: body?.error?.[lang] ?? t.error, flow });
    } catch {
      setError({ text: t.error, flow });
    }
    return null;
  }

  async function upload(blob: Blob, planName: string, source: Plan["source"]) {
    const fd = new FormData();
    fd.append("name", planName);
    fd.append("source", source);
    fd.append("file", blob, "plan");
    const res = await request("/api/plans", { method: "POST", body: fd });
    if (!res) return false;
    setOpen(((await res.json()) as { id: string }).id);
    return true;
  }

  async function onFile(f: File | undefined) {
    if (!f) return;
    setBusy("upload");
    setNotice(null);
    setError(null);
    try {
      const { pages, skipped } = await planPages(f);
      const base = f.name.replace(/\.[a-z0-9]+$/i, "").slice(0, 60) || t.plDrawing;
      for (const p of pages) {
        if (!(await upload(p.blob, pages.length > 1 ? `${base} (${p.page})` : base, "upload"))) break;
      }
      if (skipped) setNotice(t.plSkipped.replace("{n}", String(skipped)));
    } catch (e) {
      console.error(e);
      setError({ text: t.plUnreadable, flow: null });
    } finally {
      setBusy(null);
      if (file.current) file.current.value = "";
      refresh();
    }
  }

  async function addOutline() {
    if (!outline) return;
    setBusy("outline");
    try {
      const d = await outlineDrawing(outline, t.plOutlineScale);
      await upload(d.blob, t.plOutlineName, "outline");
      refresh();
    } catch (e) {
      console.error(e);
      setError({ text: t.error, flow: null });
    } finally {
      setBusy(null);
    }
  }

  /** What was just typed or drawn has to arrive before the drawing locks. */
  async function submit() {
    if (!plan || !store) return;
    setBusy("submit");
    setError(null);
    const saved = await store.flush();
    const news = saved ? await pull() : "same";
    setBusy(null);
    if (news === "stale") return;
    const marks = store.getSnapshot().marks;
    const problem = saved ? planProblem({ name: plan.name, marks }) : null;
    // Nobody sends marks they haven't seen.
    if (!saved || problem || news === "changed") {
      setError({ text: !saved ? t.plUnsavedSend : (problem?.[lang] ?? t.plNewsSend), flow: flowKey });
      const first = missingValues(marks)[0];
      if (problem && first) setFocus({ id: first.id });
      return;
    }
    await act("submit", `/api/plans/${plan.id}/submit`, "POST", undefined, flowKey);
  }

  async function act(key: string, path: string, method: string, body?: unknown, flow: string | null = null) {
    if (key === "delete" && planId) deleting.current.add(planId);
    setBusy(key);
    const res = await request(path, { method, body: body ? JSON.stringify(body) : undefined }, flow);
    setBusy(null);
    if (!res && key === "delete" && planId) deleting.current.delete(planId);
    if (res) {
      if (planId) setNotes((n) => ({ ...n, [planId]: "" }));
      if (key === "delete" && planId) {
        setRemoved((x) => [...x, planId]);
        forgetPlan(planId);
      }
      refresh();
    }
    return !!res;
  }

  const editable = !!plan && planEditable(plan);
  const canDelete = !!plan && (inspector || editable);
  const own = !!plan && tookPart(plan, who);
  const review = (action: "approved" | "returned" | "reopened") =>
    plan && act(action, `/api/plans/${plan.id}/review`, "POST", { action, name: who, note, seen: plan.submittedAt ?? "" }, flowKey);
  const nameField = (
    <div>
      <label className="form-label" htmlFor="pl-name">
        {t.plYourName}
      </label>
      <input id="pl-name" className="form-control form-control-sm" value={name} maxLength={120} autoComplete="name" onChange={(e) => rename(e.target.value)} />
    </div>
  );

  return (
    <div className="pl">
      <section className="card rp-card">
        <div className="card-body pl-add">
          <div>
            <h2 className="rp-label">{t.plAddTitle}</h2>
            <p className="rl__lead">{t.plAddLead}</p>
            {archive && (
              <a className="rp-extlink" href={archive.url} target="_blank" rel="noreferrer">
                {archive.direct ? t.plArchiveDirect : archive.name}
                <i className="bi bi-box-arrow-up-right" aria-hidden />
              </a>
            )}
          </div>
          <div className="pl-add__do">
            <div className="form-check ac-check">
              <input id="pl-rights" type="checkbox" className="form-check-input" checked={rights} onChange={(e) => setRights(e.target.checked)} />
              <label className="form-check-label" htmlFor="pl-rights">
                {t.plRights}
              </label>
            </div>
            <div className="pl-add__buttons">
              <label className={`btn btn-primary${!rights || busy || plans.length >= MAX_PLANS ? " disabled" : ""}`}>
                {busy === "upload" ? <span className="spinner-border spinner-border-sm me-2" aria-hidden /> : <i className="bi bi-upload me-2" aria-hidden />}
                {t.plUpload}
                <input ref={file} type="file" accept="application/pdf,image/*" className="visually-hidden" disabled={!rights || !!busy || plans.length >= MAX_PLANS} onChange={(e) => onFile(e.target.files?.[0])} />
              </label>
              {outline && (
                <button type="button" className="btn btn-outline-primary" disabled={!!busy || plans.length >= MAX_PLANS} onClick={addOutline}>
                  {busy === "outline" ? <span className="spinner-border spinner-border-sm me-2" aria-hidden /> : <i className="bi bi-house me-2" aria-hidden />}
                  {t.plUseOutline}
                </button>
              )}
            </div>
          </div>
        </div>
      </section>

      {error && !error.flow && <Problem text={error.text} />}
      {notice && (
        <div className="rp-callout rp-callout--info" role="status">
          <i className="bi bi-info-circle" aria-hidden />
          <div>{notice}</div>
        </div>
      )}

      {plans.length > 1 && (
        <div className="pl-tabs" role="group" aria-label={t.plTitle}>
          {plans.map((p) => (
            <button key={p.id} type="button" aria-pressed={p.id === plan?.id} className={p.id === plan?.id ? "is-on" : undefined} onClick={() => setOpen(p.id)}>
              <i className={`bi ${PLAN_TONE[p.status].icon}`} aria-hidden />
              {p.name}
              {unsaved.includes(p.id) && <i className="bi bi-exclamation-circle-fill pl-tabs__warn" role="img" aria-label={t.plUnsavedMark} title={t.plUnsavedMark} />}
              <span className="visually-hidden"> · {PLAN_STATUS_LABEL[p.status][lang]}</span>
            </button>
          ))}
        </div>
      )}

      {plan && (
        <section className="card rp-card" aria-label={plan.name}>
          <div className="card-body">
            <div className="pl-head">
              <PlanName key={`${plan.id}:${plan.name}`} plan={plan} editable={editable} label={t.plNameLabel} onSave={(n) => act("rename", `/api/plans/${plan.id}`, "PATCH", { name: n })} />
              <Chip tone={PLAN_TONE[plan.status].tone} icon={PLAN_TONE[plan.status].icon}>
                {PLAN_STATUS_LABEL[plan.status][lang]}
              </Chip>
              {canDelete && (
                <button
                  type="button"
                  className="btn btn-sm btn-outline-danger ms-auto"
                  disabled={!!busy}
                  onClick={() => window.confirm(t.plDeleteConfirm.replace("{name}", plan.name)) && act("delete", `/api/plans/${plan.id}`, "DELETE")}
                >
                  <i className="bi bi-trash me-1" aria-hidden />
                  {t.plDeleteDrawing}
                </button>
              )}
            </div>
            {plan.status === "returned" && plan.reviewNote && (
              <div className="rp-callout rp-callout--warning mb-3" role="note">
                <i className="bi bi-arrow-return-left" aria-hidden />
                <div>
                  <strong>{t.plReturnedBy.replace("{name}", plan.reviewedBy ?? "")}</strong> {plan.reviewNote}
                </div>
              </div>
            )}

            {inspector && editable && (
              <div className="pl-who">
                {nameField}
                {who.length < 2 && <p className="rl__lead mb-0">{t.plNameFirst}</p>}
              </div>
            )}
            {left.length > 0 && (
              <div className="rp-callout rp-callout--warning mb-3" role="alert">
                <i className="bi bi-exclamation-triangle" aria-hidden />
                <div>
                  {t.plLeft}
                  <ul className="pl-left">
                    {left
                      .flatMap((s) => s.unsent())
                      .map(({ mark: m, deleted }) => (
                        <li key={m.id}>{[m.number ? markCode(m) : "", markTitle(m, lang), m.room, m.note, deleted ? t.plLeftDeleted : ""].filter(Boolean).join(" · ")}</li>
                      ))}
                  </ul>
                  {editable && (
                    <button
                      type="button"
                      className="btn btn-sm btn-primary me-2"
                      onClick={() => {
                        for (const s of left) s.moveTo(store!);
                        dropStores(left);
                        setLeft([]);
                      }}
                    >
                      {t.plLeftAdd}
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-secondary"
                    onClick={() => {
                      dropStores(left);
                      setLeft([]);
                    }}
                  >
                    {t.plLeftDrop}
                  </button>
                </div>
              </div>
            )}
            {/* A new status locks or unlocks the drawing: start the editor afresh from what is stored. */}
            <PlanEditor
              key={`${plan.id}:${plan.status}`}
              plan={plan}
              lang={lang}
              editable={editable && who.length >= 2}
              store={store!}
              snap={snap}
              focus={focus}
            />

            <div className="pl-flow">
              {!reviewed && <p className="rl__lead mb-0">{t.plBasicNote}</p>}
              {reviewed && editable && (
                <>
                  <p className="rl__lead">{inspector ? t.plUnsent : t.plSubmitLead}</p>
                  <div className="pl-flow__row">
                    <button type="button" className={`btn ${inspector ? "btn-outline-primary" : "btn-primary"}`} disabled={!!busy || markCount === 0 || who.length < 2} onClick={submit}>
                      {busy === "submit" ? <span className="spinner-border spinner-border-sm me-2" aria-hidden /> : <i className="bi bi-send me-2" aria-hidden />}
                      {t.plSubmit}
                    </button>
                  </div>
                </>
              )}
              {plan.status === "submitted" && !inspector && <p className="rl__lead mb-0">{t.plWaiting}</p>}
              {inspector && (plan.status === "submitted" || plan.status === "approved") && (
                <>
                  <p className="rl__lead">{plan.status === "submitted" ? t.plReviewLead.replace("{name}", plan.submittedBy ?? "") : t.plReopenLead}</p>
                  <div className="pl-flow__row">
                    {nameField}
                    <div className="pl-flow__note">
                      <label className="form-label" htmlFor="pl-note">
                        {t.plReviewNote}
                      </label>
                      <input id="pl-note" className="form-control form-control-sm" value={note} maxLength={1000} onChange={(e) => setNotes({ ...notes, [plan.id]: e.target.value })} />
                    </div>
                    {plan.status === "submitted" && (
                      <button type="button" className="btn btn-primary" disabled={!!busy || who.length < 2 || own} onClick={() => review("approved")}>
                        <i className="bi bi-check2-circle me-2" aria-hidden />
                        {t.plApprove}
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-outline-primary"
                      disabled={!!busy || who.length < 2 || !note.trim()}
                      onClick={() => review(plan.status === "submitted" ? "returned" : "reopened")}
                    >
                      <i className="bi bi-arrow-return-left me-2" aria-hidden />
                      {plan.status === "submitted" ? t.plReturn : t.plReopen}
                    </button>
                  </div>
                  {own && plan.status === "submitted" && <p className="pl-own">{t.plOwn}</p>}
                </>
              )}
              {error && error.flow === flowKey && <Problem text={error.text} />}
              {plan.events.length > 0 && (
                <ol className="pl-events" aria-label={t.plHistory}>
                  {plan.events.map((e, i) => (
                    <li key={i}>
                      <strong>{EVENT_LABEL[e.action][lang]}</strong> · {e.person} · <time dateTime={e.createdAt}>{e.when}</time>
                      {e.note && <div className="rp-table__sub">{e.note}</div>}
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </div>
        </section>
      )}

      {inspector && inspectionId && surveyors && <Surveyors inspectionId={inspectionId} lang={lang} list={surveyors} origin={origin} onChanged={refresh} />}
    </div>
  );
}

function Problem({ text }: { text: string }) {
  return (
    <div className="rp-callout rp-callout--danger" role="alert">
      <i className="bi bi-exclamation-circle" aria-hidden />
      <div>{text}</div>
    </div>
  );
}

function PlanName({ plan, editable, label, onSave }: { plan: Pick<PlanSheet, "name">; editable: boolean; label: string; onSave: (name: string) => void }) {
  const [value, setValue] = useState(plan.name);
  if (!editable) return <h2 className="pl-name">{plan.name}</h2>;
  return (
    <input
      className="form-control pl-name"
      aria-label={label}
      value={value}
      maxLength={80}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => (value.trim() ? value.trim() !== plan.name && onSave(value.trim()) : setValue(plan.name))}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
    />
  );
}

/** People sent to mark up the drawings: each gets a link and a code of their own. */
function Surveyors({ inspectionId, lang, list, origin, onChanged }: { inspectionId: string; lang: Lang; list: SurveyorView[]; origin: string; onChanged: () => void }) {
  const t = getDict(lang);
  const [person, setPerson] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fresh, setFresh] = useState<{ person: string; code: string; token: string } | null>(null);
  const url = (token: string) => `${origin}/k/${token}`;

  async function call(path: string, method: "POST" | "DELETE", body?: unknown) {
    setBusy(true);
    setError(null);
    setFresh(null);
    try {
      const res = await fetch(`/api/inspector/inspections/${inspectionId}/surveyors${path}`, {
        method,
        ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
      });
      const data = res.status === 204 ? null : await res.json().catch(() => null);
      if (!res.ok) {
        setError(data?.error?.[lang] ?? t.error);
        return;
      }
      if (data?.code) setFresh(data);
      if (path === "") setPerson("");
      onChanged();
    } catch {
      setError(t.error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card rp-card" aria-labelledby="pl-surv">
      <div className="card-body">
        <h2 id="pl-surv" className="rl__title">
          <i className="bi bi-person-badge" aria-hidden />
          {t.plSurveyors}
        </h2>
        <p className="rl__lead">{t.plSurveyorsLead}</p>
        {list.length > 0 && (
          <ul className="ac-people__list">
            {list.map((s) => (
              <li key={s.id}>
                <div className="ac-people__who">
                  <strong>{s.person}</strong>
                  <div className="rl__meta">{s.openedText ? t.acOpened.replace("{d}", s.openedText) : t.acNotUsed}</div>
                  <code className="rl__url">{url(s.token)}</code>
                </div>
                <div className="rl__actions">
                  <button type="button" className="btn btn-sm btn-outline-primary" disabled={busy} onClick={() => call(`/${s.id}`, "POST")}>
                    {t.acRenew}
                  </button>
                  <button type="button" className="btn btn-sm btn-outline-danger" disabled={busy} onClick={() => call(`/${s.id}`, "DELETE")}>
                    {t.acRevoke}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
        <form
          className="rl__form"
          onSubmit={(e) => {
            e.preventDefault();
            call("", "POST", { person });
          }}
        >
          <div className="rl__labelcol">
            <label className="form-label" htmlFor="pl-surveyor">
              {t.acName}
            </label>
            <input id="pl-surveyor" className="form-control form-control-sm" maxLength={80} value={person} onChange={(e) => setPerson(e.target.value)} />
          </div>
          <button className="btn btn-sm btn-primary" disabled={busy || person.trim().length < 2}>
            <i className="bi bi-person-plus me-1" aria-hidden />
            {t.plAssign}
          </button>
        </form>
        {error && (
          <div className="rp-callout rp-callout--danger mt-2" role="alert">
            <i className="bi bi-exclamation-circle" aria-hidden />
            <div>{error}</div>
          </div>
        )}
        {fresh && <CodeReveal person={fresh.person} code={fresh.code} link={url(fresh.token)} lang={lang} />}
      </div>
    </section>
  );
}
