import crypto from "node:crypto";
import { getDb } from "./db";

/**
 * Personal access codes: a link alone opens nothing, the named person's code does.
 *
 * A "door" is one thing that can be locked: the owner's inspection link, one read-only link, or one surveyor's
 * drawing link. Every person gets their own code, so one can be withdrawn without changing the others.
 * Codes are shown once and stored as salted scrypt hashes. Wrong codes are counted per door.
 */
export const ACCESS_SCOPES = ["owner", "read", "survey"] as const;
export type AccessScope = (typeof ACCESS_SCOPES)[number];

export interface AccessGrant {
  id: string;
  inspectionId: string;
  scope: AccessScope;
  /** The link's token for 'read' and 'survey'; "" for the owner's link. */
  ref: string;
  person: string;
  createdAt: string;
  revokedAt: string | null;
  openedAt: string | null;
}

/** No 0/O, 1/I/L or U: the code is read out loud and typed on phones. 8 characters are about 39 bits. */
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTVWXYZ";
const CODE_LENGTH = 8;
export const MAX_FAILURES = 8;
export const FAILURE_WINDOW_MS = 15 * 60_000;

type Row = Record<string, unknown>;
const now = () => new Date().toISOString();

const toGrant = (r: Row): AccessGrant => ({
  id: r.id as string,
  inspectionId: r.inspection_id as string,
  scope: r.scope as AccessScope,
  ref: r.ref as string,
  person: r.person as string,
  createdAt: r.created_at as string,
  revokedAt: (r.revoked_at as string | null) ?? null,
  openedAt: (r.opened_at as string | null) ?? null,
});

export function generateCode(): string {
  let s = "";
  for (let i = 0; i < CODE_LENGTH; i++) s += ALPHABET[crypto.randomInt(ALPHABET.length)];
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

/** As typed: any case, spaces and dashes ignored. */
export const normalizeCode = (input: string) => input.toUpperCase().replace(/[^0-9A-Z]/g, "");

const hashCode = (code: string, salt: string) => crypto.scryptSync(normalizeCode(code), salt, 32).toString("base64url");

function sameText(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

// ---------------------------------------------------------------- grants

export function createGrant(g: { inspectionId: string; scope: AccessScope; ref?: string; person: string }): { grant: AccessGrant; code: string } {
  const id = crypto.randomBytes(12).toString("base64url");
  const code = generateCode();
  const salt = crypto.randomBytes(16).toString("base64url");
  getDb()
    .prepare("INSERT INTO access_grants (id, inspection_id, scope, ref, person, salt, code_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .run(id, g.inspectionId, g.scope, g.ref ?? "", g.person, salt, hashCode(code, salt), now());
  return { grant: getGrant(id)!, code };
}

export function getGrant(id: string): AccessGrant | null {
  const r = getDb().prepare("SELECT * FROM access_grants WHERE id = ?").get(id) as Row | undefined;
  return r ? toGrant(r) : null;
}

/** Has this door ever had a code? Then it stays locked, even when every code has been withdrawn. */
export function doorHasLock(inspectionId: string, scope: AccessScope, ref = ""): boolean {
  return !!getDb().prepare("SELECT 1 FROM access_grants WHERE inspection_id = ? AND scope = ? AND ref = ? LIMIT 1").get(inspectionId, scope, ref);
}

/** People with a working code for this door. */
export function activeGrants(inspectionId: string, scope: AccessScope, ref = ""): AccessGrant[] {
  return (
    getDb()
      .prepare("SELECT * FROM access_grants WHERE inspection_id = ? AND scope = ? AND ref = ? AND revoked_at IS NULL ORDER BY created_at, rowid")
      .all(inspectionId, scope, ref) as Row[]
  ).map(toGrant);
}

export function listGrants(inspectionId: string, scope: AccessScope): AccessGrant[] {
  return (
    getDb()
      .prepare("SELECT * FROM access_grants WHERE inspection_id = ? AND scope = ? AND revoked_at IS NULL ORDER BY created_at, rowid")
      .all(inspectionId, scope) as Row[]
  ).map(toGrant);
}

/** Everyone who ever had a code here, people whose access was withdrawn included. */
export function grantNames(inspectionId: string, scope: AccessScope): string[] {
  return (getDb().prepare("SELECT DISTINCT person FROM access_grants WHERE inspection_id = ? AND scope = ?").all(inspectionId, scope) as { person: string }[]).map((r) => r.person);
}

/** The surveyor link's grant, withdrawn ones included (the page then says so). */
export function surveyGrant(token: string): AccessGrant | null {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  const r = getDb().prepare("SELECT * FROM access_grants WHERE scope = 'survey' AND ref = ?").get(token) as Row | undefined;
  return r ? toGrant(r) : null;
}

/** A new code for the same person. The old one stops working at once, and so do browsers opened with it. */
export function renewCode(id: string): string | null {
  const g = getGrant(id);
  if (!g || g.revokedAt) return null;
  const code = generateCode();
  const salt = crypto.randomBytes(16).toString("base64url");
  getDb().prepare("UPDATE access_grants SET salt = ?, code_hash = ? WHERE id = ?").run(salt, hashCode(code, salt), id);
  clearFailures(doorKey(g.inspectionId, g.scope, g.ref));
  return code;
}

export function revokeGrant(id: string): boolean {
  return getDb().prepare("UPDATE access_grants SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL").run(now(), id).changes === 1;
}

// ---------------------------------------------------------------- trying a code

const doorKey = (inspectionId: string, scope: AccessScope, ref: string) => `${scope}:${ref || inspectionId}`;

function clearFailures(door: string) {
  getDb().prepare("DELETE FROM access_attempts WHERE door = ?").run(door);
}

export type TryCodeResult = { ok: true; grant: AccessGrant } | { ok: false; reason: "wrong" | "locked"; retryMinutes?: number };

export function tryCode(inspectionId: string, scope: AccessScope, ref: string, input: string, at = Date.now()): TryCodeResult {
  const db = getDb();
  const door = doorKey(inspectionId, scope, ref);
  const a = db.prepare("SELECT failures, window_start FROM access_attempts WHERE door = ?").get(door) as { failures: number; window_start: number } | undefined;
  const open = a && at - a.window_start < FAILURE_WINDOW_MS ? a : null;
  if (open && open.failures >= MAX_FAILURES) {
    return { ok: false, reason: "locked", retryMinutes: Math.max(1, Math.ceil((open.window_start + FAILURE_WINDOW_MS - at) / 60_000)) };
  }
  // A code of the wrong length can't match: don't spend a hash per person on it, but still count it.
  if (normalizeCode(input).length === CODE_LENGTH) {
    for (const g of activeGrants(inspectionId, scope, ref)) {
      const r = db.prepare("SELECT salt, code_hash FROM access_grants WHERE id = ?").get(g.id) as { salt: string; code_hash: string };
      if (sameText(hashCode(input, r.salt), r.code_hash)) {
        clearFailures(door);
        db.prepare("UPDATE access_grants SET opened_at = ? WHERE id = ?").run(now(), g.id);
        return { ok: true, grant: g };
      }
    }
  }
  db.prepare(
    `INSERT INTO access_attempts (door, failures, window_start) VALUES (@door, 1, @at)
     ON CONFLICT(door) DO UPDATE SET
       failures = CASE WHEN @at - window_start < @win THEN failures + 1 ELSE 1 END,
       window_start = CASE WHEN @at - window_start < @win THEN window_start ELSE @at END`,
  ).run({ door, at, win: FAILURE_WINDOW_MS });
  return { ok: false, reason: "wrong" };
}

// ---------------------------------------------------------------- remembering a browser

/** What a browser keeps after the right code: bound to this grant and this code, so renewing or revoking ends it. */
export function grantSeal(grantId: string, secret: string): string | null {
  const r = getDb().prepare("SELECT code_hash, revoked_at FROM access_grants WHERE id = ?").get(grantId) as { code_hash: string; revoked_at: string | null } | undefined;
  if (!r || r.revoked_at) return null;
  return crypto.createHmac("sha256", secret).update(`grant:${grantId}:${r.code_hash}`).digest("base64url");
}

/** Cookie value "<grant id>.<seal>" → the grant it proves, for this door only. */
export function grantFromCookie(value: string | undefined, secret: string, inspectionId: string, scope: AccessScope, ref = ""): AccessGrant | null {
  const [id, seal] = (value ?? "").split(".");
  if (!id || !seal) return null;
  const expected = grantSeal(id, secret);
  if (!expected || !sameText(seal, expected)) return null;
  const g = getGrant(id);
  return g && g.inspectionId === inspectionId && g.scope === scope && g.ref === ref ? g : null;
}
