"use client";

import { useState } from "react";
import { getDict } from "@/lib/i18n";
import type { Lang } from "@/lib/types";

/** A new code, shown this once: only its hash is stored. */
export default function CodeReveal({ person, code, link, lang }: { person: string; code: string; link?: string; lang: Lang }) {
  const t = getDict(lang);
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }
  return (
    <div className="ac-reveal" role="status">
      <div className="ac-reveal__for">{t.acFor.replace("{name}", person)}</div>
      <div className="ac-reveal__row">
        <code className="ac-reveal__code">{code}</code>
        <button type="button" className="btn btn-sm btn-outline-primary" onClick={copy}>
          <i className={`bi ${copied ? "bi-check2" : "bi-clipboard"} me-1`} aria-hidden />
          {copied ? t.rlCopied : t.acCopy}
        </button>
      </div>
      {link && <code className="rl__url">{link}</code>}
      <p className="ac-reveal__note">{t.acOnce}</p>
    </div>
  );
}
