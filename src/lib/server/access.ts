import "server-only";
import { cookies } from "next/headers";
import { activeGrants, doorHasLock, grantFromCookie, grantSeal, type AccessGrant, type AccessScope } from "../accessCodes";
import { getInspection } from "../repo";
import { isInspector, secret } from "./session";
import { fail } from "./http";
import type { Lang } from "../types";

/**
 * Who may pass a door (see src/lib/accessCodes.ts). A door that never had a code is open to anyone holding
 * the link, as before codes existed; any other needs the code of someone on its list, or an inspector sign-in.
 */
const COOKIE_DAYS = 30;
const cookieName = (scope: AccessScope, inspectionId: string, ref: string) => `hr_${scope}_${(ref || inspectionId).slice(0, 24)}`;

/** Without the secret no code can be remembered, so nothing may be locked: refuse before creating anything. */
export const secretMissing = (): Response | null => (secret() ? null : fail(500, { is: "SESSION_SECRET vantar á þjóninn.", en: "The server is missing SESSION_SECRET." }));

/** One browser can hold only so many cookies before the server refuses its requests: the oldest doors go first. */
const MAX_REMEMBERED = 40;

/** A yearly check has its own link but shares the lock of the report it follows up. */
export function lockedInspectionId(id: string): string {
  const i = getInspection(id);
  return i?.kind === "annual" && i.parentId ? i.parentId : id;
}

export async function rememberGrant(g: AccessGrant): Promise<boolean> {
  const seal = secret() ? grantSeal(g.id, secret()) : null;
  if (!seal) return false;
  const jar = await cookies();
  const name = cookieName(g.scope, g.inspectionId, g.ref);
  const held = jar.getAll().map((c) => c.name).filter((n) => n.startsWith("hr_") && n !== name);
  for (const old of held.slice(0, Math.max(0, held.length - MAX_REMEMBERED + 1))) jar.delete(old);
  jar.set(name, `${g.id}.${seal}`, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * COOKIE_DAYS,
  });
  return true;
}

/** The person this browser was opened by, or null. */
export async function currentGrant(inspectionId: string, scope: AccessScope, ref = ""): Promise<AccessGrant | null> {
  if (!secret()) return null;
  return grantFromCookie((await cookies()).get(cookieName(scope, inspectionId, ref))?.value, secret(), inspectionId, scope, ref);
}

export async function doorOpen(inspectionId: string, scope: AccessScope, ref = ""): Promise<boolean> {
  if (!doorHasLock(inspectionId, scope, ref)) return true;
  return !!(await currentGrant(inspectionId, scope, ref)) || (await isInspector());
}

export const CODE_NEEDED = { is: "Sláðu inn aðgangskóðann þinn til að halda áfram.", en: "Enter your access code to continue." };

/** For the owner's API routes: the refusal to send back, or null when this browser may continue. */
export async function ownerDenied(inspectionId: string): Promise<Response | null> {
  return (await doorOpen(lockedInspectionId(inspectionId), "owner")) ? null : fail(403, CODE_NEEDED);
}

/** For the owner's pages: true when the code form should be shown instead. */
export async function ownerLocked(inspectionId: string): Promise<boolean> {
  return !(await doorOpen(lockedInspectionId(inspectionId), "owner"));
}

/** The people panel's rows. */
export async function peopleViews(inspectionId: string, lang: Lang) {
  const root = lockedInspectionId(inspectionId);
  const me = (await currentGrant(root, "owner"))?.id;
  const fmt = new Intl.DateTimeFormat(lang === "is" ? "is-IS" : "en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Atlantic/Reykjavik" });
  return activeGrants(root, "owner").map((g) => ({
    id: g.id,
    person: g.person,
    openedText: g.openedAt ? fmt.format(new Date(g.openedAt)) : null,
    me: g.id === me,
  }));
}
