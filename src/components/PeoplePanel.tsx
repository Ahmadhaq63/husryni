"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import CodeReveal from "./CodeReveal";
import { getDict } from "@/lib/i18n";
import type { Lang } from "@/lib/types";

export interface PersonView {
  id: string;
  person: string;
  /** When their code was last used, formatted; null = never. */
  openedText: string | null;
  me: boolean;
}

/** Who can open the owner's link: each person has their own code, which can be renewed or withdrawn. */
export default function PeoplePanel({ inspectionId, lang, people }: { inspectionId: string; lang: Lang; people: PersonView[] }) {
  const t = getDict(lang);
  const router = useRouter();
  const [, startRefresh] = useTransition();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fresh, setFresh] = useState<{ person: string; code: string } | null>(null);

  async function call(path: string, method: "POST" | "DELETE", body?: unknown) {
    setBusy(true);
    setError(null);
    setFresh(null);
    try {
      const res = await fetch(`/api/inspections/${inspectionId}/people${path}`, {
        method,
        ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
      });
      const data = res.status === 204 ? null : await res.json().catch(() => null);
      if (!res.ok) {
        setError(data?.error?.[lang] ?? t.error);
        return false;
      }
      if (data?.code) setFresh({ person: data.person, code: data.code });
      startRefresh(() => router.refresh());
      return true;
    } catch {
      setError(t.error);
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="ac-people">
      <h3 className="rl__title">
        <i className="bi bi-person-lock" aria-hidden />
        {t.acPeople}
      </h3>
      <p className="rl__lead">{people.length ? t.acPeopleLead : t.acOpenLead}</p>
      {people.length > 0 && (
        <ul className="ac-people__list">
          {people.map((p) => (
            <li key={p.id}>
              <div className="ac-people__who">
                <strong>{p.person}</strong>
                {p.me && <span className="rp-chip rp-chip--brand">{t.acYou}</span>}
                <div className="rl__meta">{p.openedText ? t.acOpened.replace("{d}", p.openedText) : t.acNotUsed}</div>
              </div>
              <div className="rl__actions">
                <button type="button" className="btn btn-sm btn-outline-primary" disabled={busy} onClick={() => call(`/${p.id}`, "POST")}>
                  {t.acRenew}
                </button>
                {!p.me && people.length > 1 && (
                  <button type="button" className="btn btn-sm btn-outline-danger" disabled={busy} onClick={() => call(`/${p.id}`, "DELETE")}>
                    {t.acRevoke}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      <form
        className="rl__form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await call("", "POST", { person: name })) setName("");
        }}
      >
        <div className="rl__labelcol">
          <label className="form-label" htmlFor="ac-name">
            {t.acName}
          </label>
          <input id="ac-name" className="form-control form-control-sm" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
        </div>
        <button className="btn btn-sm btn-primary" disabled={busy || name.trim().length < 2}>
          <i className="bi bi-person-plus me-1" aria-hidden />
          {people.length ? t.acAdd : t.acLock}
        </button>
      </form>
      {error && (
        <div className="rp-callout rp-callout--danger mt-2" role="alert">
          <i className="bi bi-exclamation-circle" aria-hidden />
          <div>{error}</div>
        </div>
      )}
      {fresh && <CodeReveal person={fresh.person} code={fresh.code} lang={lang} />}
    </div>
  );
}
