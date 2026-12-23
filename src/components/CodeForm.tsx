"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { getDict } from "@/lib/i18n";
import type { Lang } from "@/lib/types";

export interface Door {
  scope: "owner" | "read" | "survey";
  key: string;
}

/** Shown as people read it out: upper case, a dash after four characters. */
const format = (v: string) => {
  const s = v.toUpperCase().replace(/[^0-9A-Z]/g, "").slice(0, 8);
  return s.length > 4 ? `${s.slice(0, 4)}-${s.slice(4)}` : s;
};

export default function CodeForm({ door, lang }: { door: Door; lang: Lang }) {
  const t = getDict(lang);
  const router = useRouter();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/access", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...door, code }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setError(body?.error?.[lang] ?? t.error);
        return;
      }
      router.refresh();
    } catch {
      setError(t.error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="card rp-auth" aria-labelledby="ac-title">
      <div className="card-body">
        <span className="rp-auth__icon" aria-hidden>
          <i className="bi bi-person-lock" />
        </span>
        <h1 id="ac-title" className="rp-auth__title">
          {t.acTitle}
        </h1>
        <p className="rp-auth__lead">{t.acLead}</p>
        <label className="form-label" htmlFor="ac-code">
          {t.acCode}
        </label>
        <input
          id="ac-code"
          className="form-control form-control-lg mb-3 ac-input"
          value={code}
          maxLength={20}
          // Tidied only on leaving the field: rewriting it while typing would move the cursor.
          onChange={(e) => setCode(e.target.value)}
          onBlur={() => setCode(format(code))}
          placeholder="XXXX-XXXX"
          autoComplete="one-time-code"
          autoCapitalize="characters"
          spellCheck={false}
          autoFocus
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "ac-error" : "ac-help"}
        />
        {error && (
          <div id="ac-error" className="rp-callout rp-callout--danger mb-3" role="alert">
            <i className="bi bi-exclamation-circle" aria-hidden />
            <div>{error}</div>
          </div>
        )}
        <button className="btn btn-primary btn-lg w-100" disabled={busy || format(code).length < 9}>
          {busy && <span className="spinner-border spinner-border-sm me-2" aria-hidden />}
          {t.acOpen}
        </button>
        <p id="ac-help" className="ac-help">
          {t.acHelp}
        </p>
      </div>
    </form>
  );
}
