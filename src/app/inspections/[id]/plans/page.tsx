import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { OwnerCodeGate } from "@/components/CodeGate";
import PlansClient from "@/components/plans/PlansClient";
import { getDict } from "@/lib/i18n";
import { plansOpen } from "@/lib/plans";
import { formatAddress } from "@/lib/postcodes";
import { getInspection } from "@/lib/repo";
import { currentGrant, ownerLocked } from "@/lib/server/access";
import { houseMapSoon } from "@/lib/server/houseMap";
import { planSheets } from "@/lib/server/planSheets";
import { planArchive } from "@/lib/server/place";
import { getLang, isInspector } from "@/lib/server/session";

/** The owner marks up floor plans while the inspection is open. */
export default async function OwnerPlansPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (await ownerLocked(id)) return <OwnerCodeGate inspectionId={id} />;
  const inspection = getInspection(id);
  if (!inspection) notFound();
  if (inspection.kind === "annual") redirect(`/inspections/${id}/annual`);
  if (!plansOpen(inspection.status)) redirect(`/inspections/${id}/report`);
  const grant = await currentGrant(id, "owner");
  // An inspector who follows the owner's link works under their own name, on their own page.
  if (!grant && (await isInspector())) redirect(`/inspector/${id}/plans`);
  const lang = await getLang();
  const t = getDict(lang);
  const map = await houseMapSoon(inspection);
  return (
    <div className="rp-page">
      <div className="container rp-wrap rp-wrap--wide">
        <nav className="rp-crumbs" aria-label={t.captureTitle}>
          <Link href={`/inspections/${id}`}>{t.captureTitle}</Link>
          <i className="bi bi-chevron-right" aria-hidden />
          <span aria-current="page">{t.plTitle}</span>
        </nav>
        <header className="rp-head">
          <div className="rp-head__main">
            <div className="eyebrow">{t.plTitle}</div>
            <h1 className="rp-title">{formatAddress(inspection.address, inspection.postalCode)}</h1>
            <p className="rp-lead">{inspection.tier === "verified" ? t.plOwnerLead : t.plBasicLead}</p>
          </div>
        </header>
        <PlansClient
          inspectionId={id}
          lang={lang}
          role="owner"
          person={grant?.person ?? inspection.contactName}
          plans={planSheets(inspection, lang, "owner")}
          reviewed={inspection.tier === "verified"}
          outline={map?.outline ?? null}
          archive={planArchive(inspection, lang)}
        />
      </div>
    </div>
  );
}
