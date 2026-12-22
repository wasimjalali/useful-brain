import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Vite does not resolve the node:sqlite builtin through import; load it at run time.
type SqliteDatabase = {
  exec(sql: string): void;
  prepare(sql: string): { all(): unknown[] };
};
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as {
  DatabaseSync: new (location: string) => SqliteDatabase;
};

const dir = path.join(process.cwd(), "migrations/corpus");
const MIGRATION = "0009_document_dates.sql";
const corpus = (name: string) => readFileSync(path.join(dir, name), "utf8");

/** Migrated over a batch, a document and a reader change from before the dates existed. */
function migrated(): SqliteDatabase {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  for (const file of readdirSync(dir).filter((name) => name < MIGRATION).sort()) {
    db.exec(corpus(file));
  }
  db.exec(`
    INSERT INTO corpus_generations (id, state, created_at, updated_at) VALUES ('g1', 'draft', 1, 1);
    INSERT INTO upload_batches (id, generation_id, created_by, access_scope, idempotency_key, created_at)
      VALUES ('b1', 'g1', 'admin', 'public', 'k1', 1);
    INSERT INTO document_catalog (document_id, generation_id, title, effective_date, access_scope, chunk_count, file_name, updated_at)
      VALUES ('d1', 'g1', 'Doc', '2026-01-01', 'public', 1, 'd.md', 1);
    INSERT INTO draft_actions (id, generation_id, kind, document_id, access_scope, allowed_roles, allowed_departments, status, requested_by, created_at)
      VALUES ('a1', 'g1', 'readers', 'd1', 'public', '[]', '[]', 'pending', 'admin', 1);
  `);
  db.exec(corpus(MIGRATION));
  return db;
}

describe("corpus migration 0009", () => {
  it("leaves old rows without new dates, and an old reader change leaves the document's dates alone", () => {
    const db = migrated();
    expect(db.prepare("SELECT effective_date, review_by FROM document_catalog").all()).toEqual([{ effective_date: "2026-01-01", review_by: null }]);
    expect(db.prepare("SELECT effective_date, review_by, replaced_dates FROM upload_batches").all()).toEqual([
      { effective_date: null, review_by: null, replaced_dates: null },
    ]);
    expect(db.prepare("SELECT sets_dates, effective_date, review_by FROM draft_actions").all()).toEqual([
      { sets_dates: 0, effective_date: null, review_by: null },
    ]);
  });

  it("refuses dates on a removal, dates a reader change doesn't say it sets, and an unknown choice", () => {
    const db = migrated();
    const readers = "'readers', 'public', '[]', '[]'";
    const removal = "'remove', NULL, NULL, NULL";
    const action = (id: string, change: string, dates: string) => () =>
      db.exec(`INSERT INTO draft_actions (id, generation_id, document_id, kind, access_scope, allowed_roles, allowed_departments,
                 sets_dates, effective_date, review_by, status, requested_by, created_at)
               VALUES ('${id}', 'g1', '${id}', ${change}, ${dates}, 'pending', 'admin', 1)`);
    expect(action("x1", removal, "1, NULL, NULL")).toThrow(/CHECK/);
    expect(action("x2", readers, "0, '2026-01-01', NULL")).toThrow(/CHECK/);
    expect(action("x3", readers, "0, NULL, '2026-01-01'")).toThrow(/CHECK/);
    expect(action("ok1", readers, "1, NULL, NULL")).not.toThrow();
    expect(action("ok2", readers, "1, '2026-01-01', '2027-01-01'")).not.toThrow();
    expect(action("ok3", removal, "0, NULL, NULL")).not.toThrow();
    expect(() => db.exec("UPDATE upload_batches SET replaced_dates = 'merge'")).toThrow(/CHECK/);
  });
});
