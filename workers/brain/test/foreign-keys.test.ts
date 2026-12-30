import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

// The setup sets no PRAGMA: D1 enforces foreign keys itself (developers.cloudflare.com/d1/sql-api/foreign-keys),
// so these fail the day that stops being true.
describe("D1 foreign keys", () => {
  const orphans = () => [
    env.OPERATIONS_DB.prepare(
      "INSERT INTO conversations (id, owner_principal_id, title, created_at, updated_at) VALUES ('c-orphan', 'nobody', 't', 1, 1)",
    ),
    env.CORPUS_DB.prepare(
      "INSERT INTO documents (id, source_id, path, access_scope, created_at) VALUES ('d-orphan', 'no-source', 'p', 'company', 1)",
    ),
  ];

  it("rejects a row whose parent doesn't exist, in both databases", async () => {
    for (const insert of orphans()) {
      await expect(insert.run()).rejects.toThrow(/FOREIGN KEY constraint failed/);
    }
  });

  it("can't be turned off by a query", async () => {
    for (const db of [env.OPERATIONS_DB, env.CORPUS_DB]) {
      await db.prepare("PRAGMA foreign_keys = OFF").run();
    }
    for (const insert of orphans()) {
      await expect(insert.run()).rejects.toThrow(/FOREIGN KEY constraint failed/);
    }
  });
});
