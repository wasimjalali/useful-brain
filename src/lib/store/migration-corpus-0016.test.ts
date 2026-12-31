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
const MIGRATION = "0016_empty_old_generations.sql";
const corpus = (name: string) => readFileSync(path.join(dir, name), "utf8");

/** Three generations, each built on the one before, as an install from before this migration has them. */
function migrated(): SqliteDatabase {
  const db = new DatabaseSync(":memory:");
  for (const file of readdirSync(dir).filter((name) => name < MIGRATION).sort()) {
    db.exec(corpus(file));
  }
  db.exec(`
    INSERT INTO corpus_generations (id, state, created_at, updated_at)
      VALUES ('g1', 'archived', 1, 1), ('g2', 'archived', 2, 2), ('g3', 'active', 3, 3);
    INSERT INTO drafts (generation_id, kind, base_generation_id, created_by, closed_at, created_at)
      VALUES ('g1', 'upload', NULL, 'a', 1, 1), ('g2', 'reindex', 'g1', 'a', 2, 2), ('g3', 'reindex', 'g2', 'a', 3, 3);
    INSERT INTO sources (id, kind, display_name, config_json, created_at) VALUES ('s', 'upload', 'Uploads', '{}', 1);
    INSERT INTO documents (id, source_id, path, access_scope, created_at)
      VALUES ('lost', 's', 'a', 'public', 1), ('kept', 's', 'b', 'public', 1), ('seeded', 's', 'c', 'public', 1);
    INSERT INTO document_versions (id, document_id, generation_id, r2_key, content_digest, byte_size, created_at) VALUES
      ('l1', 'lost', 'g1', 'uploads/g1/b/lost', 'x', 1, 1),
      ('l2', 'lost', 'g2', 'corpus/g2/lost.md', 'x', 1, 1),
      ('l3', 'lost', 'g3', 'corpus/g3/lost.md', 'x', 1, 1),
      ('k1', 'kept', 'g1', 'uploads/g1/b/kept', 'x', 1, 1),
      ('k2', 'kept', 'g2', 'connectors/c/newer', 'x', 1, 1),
      ('k3', 'kept', 'g3', 'corpus/g3/kept.md', 'x', 1, 1),
      ('s1', 'seeded', 'g1', 'corpus/g1/seeded.md', 'x', 1, 1),
      ('s3', 'seeded', 'g3', 'corpus/g3/seeded.md', 'x', 1, 1);
  `);
  db.exec(corpus(MIGRATION));
  return db;
}

describe("corpus migration 0016", () => {
  it("gives a document whose file key was lost the newest file it was built from, so its old generations can go", () => {
    expect(migrated().prepare("SELECT id, r2_key FROM document_versions ORDER BY id").all()).toEqual([
      { id: "k1", r2_key: "uploads/g1/b/kept" },
      { id: "k2", r2_key: "connectors/c/newer" },
      { id: "k3", r2_key: "connectors/c/newer" },
      { id: "l1", r2_key: "uploads/g1/b/lost" },
      { id: "l2", r2_key: "uploads/g1/b/lost" },
      { id: "l3", r2_key: "uploads/g1/b/lost" },
      { id: "s1", r2_key: "corpus/g1/seeded.md" },
      { id: "s3", r2_key: "corpus/g3/seeded.md" },
    ]);
  });

  it("marks nothing by itself, and the database refuses the mark on a live generation and a live generation with the mark", () => {
    const db = migrated();
    expect(db.prepare("SELECT id FROM corpus_generations WHERE emptying_since IS NOT NULL OR emptied_at IS NOT NULL").all()).toEqual([]);
    expect(() => db.exec("UPDATE corpus_generations SET emptying_since = 9 WHERE id = 'g3'")).toThrow(/CHECK/);
    db.exec("UPDATE corpus_generations SET emptying_since = 9 WHERE id = 'g1'");
    expect(() => db.exec("UPDATE corpus_generations SET state = 'active' WHERE id = 'g1'")).toThrow(/CHECK/);
  });
});
