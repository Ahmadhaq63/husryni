import CodeForm, { type Door } from "./CodeForm";
import { getLang } from "@/lib/server/session";
import type { Lang } from "@/lib/types";

/** Shown instead of a page whose door needs a personal code. Says nothing about what is behind it. */
export function CodeGate({ door, lang }: { door: Door; lang: Lang }) {
  return (
    <div className="rp-page rp-page--center" lang={lang}>
      <div className="container">
        <CodeForm door={door} lang={lang} />
      </div>
    </div>
  );
}

export async function OwnerCodeGate({ inspectionId }: { inspectionId: string }) {
  return <CodeGate door={{ scope: "owner", key: inspectionId }} lang={await getLang()} />;
}
