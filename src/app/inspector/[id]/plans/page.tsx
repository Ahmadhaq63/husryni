import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import PlansClient from "@/components/plans/PlansClient";
import { listGrants } from "@/lib/accessCodes";
import { getDict } from "@/lib/i18n";
import { plansOpen } from "@/lib/plans";
import { formatAddress } from "@/lib/postcodes";
import { getInspection } from "@/lib/repo";
import { houseMapSoon } from "@/lib/server/houseMap";
import { requestOrigin } from "@/lib/server/origin";
import { planSheets } from "@/lib/server/planSheets";
import { planArchive } from "@/lib/server/place";
import { getLang, isInspector } from "@/lib/server/session";

/** The reviewer's side: assign people, look over what they marked, approve it or send it back. */
export default async function ReviewPlansPage({ params }: { params: Promise<{ id: string }> }) {
  if (!(await isInspector())) redirect("/inspector");
  const { id } = await params;
  const inspection = getInspection(id);
  if (!inspection || inspection.kind !== "full") notFound();
  if (!plansOpen(inspection.status)) redirect(`/inspections/${id}/report`);
  const lang = await getLang();
  const t = getDict(lang);
  const fmt = new Intl.DateTimeFormat(lang === "is" ? "is-IS" : "en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Atlantic/Reykjavik" });
  const map = await houseMapSoon(inspection);
  return (
    <div className="rp-page">
      <div className="container rp-wrap rp-wrap--wide">
        <nav className="rp-crumbs" aria-label={t.queue}>
          <Link href="/inspector">{t.queue}</Link>
          {inspection.status === "in_review" && (
            <>
              <i className="bi bi-chevron-right" aria-hidden />
              <Link href={`/inspector/${id}`}>{t.reviewTitle}</Link>
            </>
          )}
          <i className="bi bi-chevron-right" aria-hidden />
          <span aria-current="page">{t.plTitle}</span>
        </nav>
        <header className="rp-head">
          <div className="rp-head__main">
            <div className="eyebrow">{t.plTitle}</div>
            <h1 className="rp-title">{formatAddress(inspection.address, inspection.postalCode)}</h1>
            <p className="rp-lead">{t.plInspectorLead}</p>
          </div>
        </header>
        <PlansClient
          inspectionId={id}
          lang={lang}
          role="inspector"
          person=""
          plans={planSheets(inspection, lang, "inspector")}
          reviewed={inspection.tier === "verified"}
          outline={map?.outline ?? null}
          archive={planArchive(inspection, lang)}
          surveyors={listGrants(id, "survey").map((g) => ({ id: g.id, person: g.person, token: g.ref, openedText: g.openedAt ? fmt.format(new Date(g.openedAt)) : null }))}
          origin={await requestOrigin()}
        />
      </div>
    </div>
  );
}
