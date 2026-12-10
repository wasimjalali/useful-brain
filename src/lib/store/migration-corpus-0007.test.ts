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
const corpus = (name: string) => readFileSync(path.join(dir, name), "utf8");
const MIGRATION = "0007_connectors.sql";
const PRIOR = readdirSync(dir)
  .filter((name) => name < MIGRATION)
  .sort();

function dbWithPriorData(): SqliteDatabase {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  for (const file of PRIOR) {
    db.exec(corpus(file));
  }
  db.exec(`
    INSERT INTO corpus_generations (id, state, created_at, updated_at) VALUES ('g1', 'draft', 1, 1);
    INSERT INTO upload_batches (id, generation_id, created_by, access_scope, idempotency_key, created_at)
      VALUES ('b1', 'g1', 'admin', 'public', 'k1', 1);
    INSERT INTO upload_files (id, batch_id, file_name, byte_size, document_id, stage, created_at, updated_at)
      VALUES ('f1', 'b1', 'a.md', 3, 'd1', 'ready', 1, 1);
  `);
  return db;
}

/** Migrated, with one connected GitHub connector. */
function migrated(): SqliteDatabase {
  const db = dbWithPriorData();
  db.exec(corpus(MIGRATION));
  db.exec(`
    INSERT INTO sources (id, kind, display_name, config_json, created_at) VALUES ('s1', 'github', 'o/r', '{}', 1);
    INSERT INTO connectors (id, kind, source_id, owner, repo, branch, access_scope, status,
      token_ciphertext, token_iv, token_wrapped_key, token_key_id, created_by, updated_by, created_at, updated_at)
      VALUES ('c1', 'github', 's1', 'o', 'r', 'main', 'public', 'connected', 'x', 'y', 'z', 'k', 'a', 'a', 1, 1);
  `);
  return db;
}

const syncSql = (id: string, status: string, extra = "NULL, NULL, NULL") => `
  INSERT INTO connector_syncs (id, connector_id, idempotency_key, status, owner, repo, branch, path_prefix,
    access_scope, requested_by, deadline_at, created_at, updated_at, generation_id, error_code, finished_at)
  VALUES ('${id}', 'c1', 'key-${id}', '${status}', 'o', 'r', 'main', '', 'public', 'a', 10, 1, 1, ${extra})`;

describe("corpus migration 0007", () => {
  it("applies additively over data from 0001-0006 and leaves old batches and files unsourced", () => {
    const db = dbWithPriorData();
    db.exec(corpus(MIGRATION));
    expect(db.prepare("SELECT id, source_id FROM upload_batches").all()).toEqual([{ id: "b1", source_id: null }]);
    expect(db.prepare("SELECT id, file_name, source_path FROM upload_files").all()).toEqual([
      { id: "f1", file_name: "a.md", source_path: null },
    ]);
    expect(corpus(MIGRATION)).not.toMatch(/\b(DROP|DELETE|RENAME)\b|INSERT\s+OR\s+REPLACE/i);
  });

  it("allows one sync batch per connector source per draft, and any number of plain uploads", () => {
    const db = migrated();
    const batch = (id: string, source: string | null) => `
      INSERT INTO upload_batches (id, generation_id, created_by, access_scope, idempotency_key, created_at, source_id)
      VALUES ('${id}', 'g1', 'admin', 'public', 'k-${id}', 1, ${source ? `'${source}'` : "NULL"})`;
    db.exec(batch("b2", null));
    db.exec(batch("b3", null));
    db.exec(batch("sync-1", "s1"));
    expect(() => db.exec(batch("sync-2", "s1"))).toThrow(/UNIQUE/);
    expect(() => db.exec(batch("b4", "no-such-source"))).toThrow(/FOREIGN KEY/);
  });

  it("allows one queued or running sync per connector and keeps statuses consistent", () => {
    const db = migrated();
    db.exec(syncSql("s-q", "queued"));
    expect(() => db.exec(syncSql("s-q2", "queued"))).toThrow(/UNIQUE/);
    expect(() => db.exec(syncSql("s-r", "running", "'g1', NULL, NULL"))).toThrow(/UNIQUE/);
    db.exec(syncSql("s-done", "succeeded", "NULL, NULL, 2"));
    db.exec(syncSql("s-failed", "failed", "NULL, 'TIMED_OUT', 2"));
    // Running needs its draft; failed needs a code; terminal needs finished_at.
    db.exec("UPDATE connector_syncs SET status = 'failed', error_code = 'DRAFT_BUSY', finished_at = 3 WHERE id = 's-q'");
    expect(() => db.exec(syncSql("s-r2", "running"))).toThrow(/CHECK/);
    expect(() => db.exec(syncSql("s-f2", "failed", "NULL, NULL, 2"))).toThrow(/CHECK/);
    expect(() => db.exec(syncSql("s-n", "no_changes"))).toThrow(/CHECK/);
    db.exec(syncSql("s-r3", "running", "'g1', NULL, NULL"));
  });

  it("refuses a second GitHub connector and an envelope that's partly there", () => {
    const db = migrated();
    db.exec("INSERT INTO sources (id, kind, display_name, config_json, created_at) VALUES ('s2', 'github', 'o/r2', '{}', 1)");
    expect(() =>
      db.exec(`INSERT INTO connectors (id, kind, source_id, owner, repo, branch, access_scope, status,
        created_by, updated_by, created_at, updated_at, revoked_at)
        VALUES ('c2', 'github', 's2', 'o', 'r2', 'main', 'public', 'revoked', 'a', 'a', 1, 1, 1)`),
    ).toThrow(/UNIQUE/);
    expect(() => db.exec("UPDATE connectors SET token_key_id = NULL WHERE id = 'c1'")).toThrow(/CHECK/);
  });
});
