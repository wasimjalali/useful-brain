import { readdirSync, readFileSync } from "node:fs";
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

const DIR = path.join(process.cwd(), "migrations/operations");
const MIGRATION = "0020_message_token_usage.sql";

function dbBefore0020(): SqliteDatabase {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  for (const file of readdirSync(DIR).filter((name) => name.endsWith(".sql") && name < MIGRATION).sort()) {
    db.exec(readFileSync(path.join(DIR, file), "utf8"));
  }
  db.exec(`
    INSERT INTO principals (id, kind, subject, created_at) VALUES ('p1', 'user', 'a@x.example', 1);
    INSERT INTO conversations (id, owner_principal_id, title, created_at, updated_at) VALUES ('c1', 'p1', 't', 1, 1);
    INSERT INTO messages (id, conversation_id, role, content, status, answer_type, latency_ms, created_at, updated_at)
      VALUES ('m1', 'c1', 'user', 'q', 'completed', NULL, NULL, 1, 1),
             ('m2', 'c1', 'assistant', 'a', 'completed', 'grounded', 900, 2, 2);
  `);
  return db;
}

describe("operations migration 0020", () => {
  it("adds the token columns as NULL on every existing message and keeps the rest", () => {
    const db = dbBefore0020();
    db.exec(readFileSync(path.join(DIR, MIGRATION), "utf8"));
    expect(
      db
        .prepare(
          "SELECT id, content, latency_ms, input_tokens, output_tokens, cached_tokens, reasoning_tokens FROM messages ORDER BY id",
        )
        .all(),
    ).toEqual([
      { id: "m1", content: "q", latency_ms: null, input_tokens: null, output_tokens: null, cached_tokens: null, reasoning_tokens: null },
      { id: "m2", content: "a", latency_ms: 900, input_tokens: null, output_tokens: null, cached_tokens: null, reasoning_tokens: null },
    ]);
  });

  it.each(["input_tokens", "output_tokens", "cached_tokens", "reasoning_tokens"])("refuses a negative %s", (column) => {
    const db = dbBefore0020();
    db.exec(readFileSync(path.join(DIR, MIGRATION), "utf8"));
    expect(() => db.exec(`UPDATE messages SET ${column} = -1 WHERE id = 'm2'`)).toThrow(/CHECK constraint/);
    db.exec(`UPDATE messages SET ${column} = 0 WHERE id = 'm2'`);
  });
});
