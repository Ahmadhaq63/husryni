import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CodeGate } from "@/components/CodeGate";
import PlansClient from "@/components/plans/PlansClient";
import { surveyGrant } from "@/lib/accessCodes";
import { getDict } from "@/lib/i18n";
import { plansOpen } from "@/lib/plans";
import { formatAddress } from "@/lib/postcodes";
import { getInspection } from "@/lib/repo";
import { currentGrant } from "@/lib/server/access";
import { houseMapSoon } from "@/lib/server/houseMap";
import { planSheets } from "@/lib/server/planSheets";
import { planArchive } from "@/lib/server/place";
import { getLang } from "@/lib/server/session";

export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

/**
 * One surveyor's link to the drawings of one house. It opens only with that person's code, shows nothing else
 * about the order (no contact details, photos or report), and closes when the inspector withdraws it.
 */
export default async function SurveyPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const grant = surveyGrant(token);
  if (!grant) notFound();
  const lang = await getLang();
  const t = getDict(lang);
  if (!grant.revokedAt && !(await currentGrant(grant.inspectionId, "survey", token))) return <CodeGate door={{ scope: "survey", key: token }} lang={lang} />;
  const inspection = getInspection(grant.inspectionId);
  if (grant.revokedAt || !inspection || !plansOpen(inspection.status)) {
    return (
      <div className="rp-page rp-page--center">
        <div className="container rp-wrap rp-wrap--narrow">
          <div className="card rp-card rp-empty">
            <div className="card-body">
              <span className="rp-empty__icon" aria-hidden>
                <i className="bi bi-lock" />
              </span>
              <p className="rp-empty__text mt-0">{grant.revokedAt ? t.plWithdrawn : t.plClosed}</p>
            </div>
          </div>
        </div>
      </div>
    );
  }
  const map = await houseMapSoon(inspection);
  return (
    <div className="rp-page">
      <div className="container rp-wrap rp-wrap--wide">
        <header className="rp-head">
          <div className="rp-head__main">
            <div className="eyebrow">{t.plTitle}</div>
            <h1 className="rp-title">{formatAddress(inspection.address, inspection.postalCode)}</h1>
            <p className="rp-lead">{t.plSurveyLead.replace("{name}", grant.person)}</p>
          </div>
        </header>
        <PlansClient
          lang={lang}
          role="surveyor"
          person={grant.person}
          survey={token}
          plans={planSheets(inspection, lang, "surveyor")}
          reviewed={inspection.tier === "verified"}
          outline={map?.outline ?? null}
          archive={planArchive(inspection, lang)}
        />
      </div>
    </div>
  );
}
