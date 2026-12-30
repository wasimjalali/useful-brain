import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { expect, it } from "vitest";

// Vite does not resolve the node:sqlite builtin through import; load it at run time.
type SqliteDatabase = {
  exec(sql: string): void;
  prepare(sql: string): { all(): unknown[] };
};
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as {
  DatabaseSync: new (location: string) => SqliteDatabase;
};

const DIR = path.join(process.cwd(), "migrations/operations");
const MIGRATION = "0028_request_scope_document.sql";

it("operations migration 0028 gives each stored request the document its question was about, where that is still known", () => {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  for (const file of readdirSync(DIR).filter((name) => name.endsWith(".sql") && name < MIGRATION).sort()) {
    db.exec(readFileSync(path.join(DIR, file), "utf8"));
  }
  db.exec(`
    INSERT INTO principals (id, kind, subject, created_at) VALUES ('p1', 'user', 'a@x.example', 1);
    INSERT INTO conversations (id, owner_principal_id, title, created_at, updated_at) VALUES ('c1', 'p1', 't', 1, 1);
    INSERT INTO messages (id, conversation_id, role, content, status, parent_user_message_id, scope_document_id, created_at, updated_at)
      VALUES ('q1', 'c1', 'user', 'one', 'completed', NULL, 'doc-1', 1, 1),
             ('a1', 'c1', 'assistant', '', 'completed', 'q1', NULL, 2, 2),
             ('q2', 'c1', 'user', 'all', 'completed', NULL, NULL, 3, 3),
             ('a2', 'c1', 'assistant', '', 'completed', 'q2', NULL, 4, 4);
    INSERT INTO document_requests (id, principal_id, message_id, question_normalized, created_at)
      VALUES ('one', 'p1', 'a1', 'one', 5), ('all', 'p1', 'a2', 'all', 5), ('deleted', 'p1', NULL, 'deleted', 5);
  `);
  db.exec(readFileSync(path.join(DIR, MIGRATION), "utf8"));
  expect(db.prepare("SELECT id, message_id, scope_document_id FROM document_requests ORDER BY id").all()).toEqual([
    { id: "all", message_id: "a2", scope_document_id: null },
    { id: "deleted", message_id: null, scope_document_id: null },
    { id: "one", message_id: "a1", scope_document_id: "doc-1" },
  ]);
});
