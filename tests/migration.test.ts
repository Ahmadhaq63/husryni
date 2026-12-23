import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterAll, expect, it } from "vitest";
import { getDb, migrate } from "@/lib/db";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "husryni-migration-"));
process.env.DATA_DIR = dir;
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

it("brings a database from before drawings and codes up to date without touching its orders", () => {
  const old = new Database(path.join(dir, "husryni.db"));
  migrate(old, 8);
  const cols = (old.pragma("table_info(inspections)") as { name: string; type: string; notnull: number; dflt_value: unknown }[]).filter((c) => c.notnull && c.dflt_value === null);
  const row = Object.fromEntries(cols.map((c) => [c.name, /INT|REAL/.test(c.type) ? 1 : "x"]));
  const given = { ...row, id: "old-order", kind: "full", tier: "verified", status: "signed", purpose: "buyer", lang: "is" };
  const names = Object.keys(given);
  old.pragma("ignore_check_constraints = ON");
  old.prepare(`INSERT INTO inspections (${names.join(", ")}) VALUES (${names.map((n) => `@${n}`).join(", ")})`).run(given);
  const before = old.prepare("SELECT * FROM inspections").get() as Record<string, unknown>;
  expect(old.prepare("SELECT name FROM sqlite_master WHERE name = 'plans'").get()).toBeUndefined();
  old.close();

  const db = getDb();
  expect(db.prepare("SELECT * FROM inspections").get()).toMatchObject(before);
  expect(db.prepare("SELECT COUNT(*) AS n FROM plans").get()).toEqual({ n: 0 });
  expect(db.pragma("foreign_key_check")).toEqual([]);
  expect(db.pragma("integrity_check", { simple: true })).toBe("ok");
});
