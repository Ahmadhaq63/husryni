import { Chip, SectionHead } from "../report/ui";
import PlanFigure from "./PlanFigure";
import { PlanLegend, PlanMarkTable } from "./PlanView";
import type { Dict } from "@/lib/i18n";
import { PLAN_STATUS_LABEL, samePerson, type Plan } from "@/lib/plans";
import type { Lang } from "@/lib/types";

/** The report's drawings: each with its signs, a legend, every mark in words, and who drew and approved it. */
export default function PlansSection({ plans, lang, t, reviewed }: { plans: Plan[]; lang: Lang; t: Dict; /** The tier where a reviewer approves drawings. */ reviewed: boolean }) {
  const date = new Intl.DateTimeFormat(lang === "is" ? "is-IS" : "en-GB", { dateStyle: "long", timeZone: "Atlantic/Reykjavik" });
  return (
    <section className="card rp-card" aria-labelledby="rp-plans">
      <div className="card-body">
        <SectionHead id="rp-plans" icon="bi-map" title={t.plTitle} />
        <p className="std-moist__lead">{t.plReportLead}</p>
        {plans.map((p) => (
          <article key={p.id} className="pl-sheet" aria-labelledby={`pl-t-${p.id}`}>
            <header className="pl-head">
              <h3 id={`pl-t-${p.id}`} className="pl-name">
                {p.name}
              </h3>
              {p.status === "approved" ? (
                <Chip tone="success" icon="bi-check2-circle">
                  {PLAN_STATUS_LABEL.approved[lang]}
                </Chip>
              ) : (
                <Chip tone="warning" icon="bi-exclamation-triangle">
                  {reviewed ? PLAN_STATUS_LABEL[p.status][lang] : t.plNotReviewed}
                </Chip>
              )}
            </header>
            {p.source === "outline" && <p className="rp-table__sub">{t.plOutlineNote}</p>}
            {/* Only what the picture needs goes to the browser: not the inspection id. */}
            <PlanFigure plan={{ id: p.id, name: p.name, width: p.width, height: p.height, marks: p.marks }} lang={lang} />
            {p.marks.length > 0 && (
              <>
                <PlanLegend marks={p.marks} lang={lang} id={p.id} />
                <PlanMarkTable marks={p.marks} lang={lang} />
              </>
            )}
            {p.status === "approved" && p.submittedBy && p.reviewedBy && p.reviewedAt && (
              <p className="pl-signed">
                <i className="bi bi-people" aria-hidden />
                {(p.people.length > 0 && !p.people.some((x) => samePerson(x.person, p.submittedBy)) ? t.plSentBy.replace("{s}", p.submittedBy) : t.plSignedBy)
                  .replace("{a}", [...new Set(p.people.map((x) => x.person))].join(", ") || p.submittedBy)
                  .replace("{b}", p.reviewedBy).replace("{d}", date.format(new Date(p.reviewedAt)))}
              </p>
            )}
          </article>
        ))}
        {plans.some((p) => p.marks.some((m) => m.kind === "sample" && m.sampleType !== "material")) && <p className="std-moist__scale">{t.plIndicative}</p>}
      </div>
    </section>
  );
}
