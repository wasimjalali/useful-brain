import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import runbook from "../../../docs/runbooks/restore.md?raw";
import documentsClose from "../../../scripts/restore/documents-close.sql?raw";
import documentsCompare from "../../../scripts/restore/documents-compare.sql?raw";
import documentsSave from "../../../scripts/restore/documents-save.sql?raw";
import peopleClose from "../../../scripts/restore/people-close.sql?raw";
import peopleSave from "../../../scripts/restore/people-save.sql?raw";
import { aclGroupKey } from "../../../src/lib/acl/acl-group";
import { countReadableActiveDocuments, type Principal } from "../../../src/lib/acl/access";
import { connectedAppsOn, loadConnectedPerson, startConnection } from "../../../src/lib/store/connected-apps";
import { wholeDraftAclCheck } from "../../../src/lib/ingest/draft-acl-check";
import { seedCorpus, seedSessionUser } from "./seed";

// docs/runbooks/restore.md: save, restore (here: put the older rows back by hand), then close what came back.
type Database = typeof env.OPERATIONS_DB;
const { OPERATIONS_DB: operations, CORPUS_DB: corpus } = env;

/** What the runbook's command writes to a file: the `sql` of every row. */
const save = async (db: Database, sql: string) => (await db.prepare(sql).all<{ sql: string }>()).results.map((row) => row.sql).join("\n");
/** Runs a file of SQL. `exec` takes one statement list a line. */
const run = (db: Database, sql: string) => db.exec(sql.replace(/^--.*$/gm, "").replace(/\s*\n\s*/g, " ").trim());
const list = async (db: Database, sql: string) => (await db.prepare(sql).raw()).map((row) => row[0]);

describe("after the accounts database is restored", () => {
  // Migration 0033 adds the column. Goes once #648 is merged into this branch.
  beforeAll(async () => {
    if (!(await list(operations, `SELECT name FROM pragma_table_info('auth_users')`)).includes("erased_at")) {
      await run(operations, `ALTER TABLE auth_users ADD COLUMN erased_at INTEGER`);
    }
  });

  it("closes who was removed, gives everyone today's access, and ends every other way in", async () => {
    const person = (id: string, roles: string[], departments: string[]) =>
      seedSessionUser({ id, email: `${id}@example.com`, name: `It's ${id}`, roles, departments });
    await person("ana", ["admin"], ["operations"]);
    await person("ben", ["standard"], ["hr"]);
    await person("cem", ["standard"], ["finance"]);
    await person("eva", ["standard"], ["legal"]);
    const approvedAt = Date.now();
    await run(operations, `UPDATE connector_states SET status = 'active', revoked_at = NULL, revoked_by = NULL, updated_at = 1 WHERE connector_id = 'connected-apps'`);
    await startConnection(
      operations,
      { connectionId: "ca-1", principalId: "ana", clientId: "c", clientName: "Claude", redirectHost: "claude.ai", approvedAt, replacesEarlier: true },
      approvedAt,
    );
    expect(await loadConnectedPerson(operations, "ca-1")).not.toBeNull();

    // Today: Ben was removed, Eva erased, Cem moved from finance to support, and files in chats are off.
    await run(operations, `UPDATE auth_users SET disabled_at = 5, disabled_by = 'ana' WHERE id IN ('ben', 'eva')`);
    await run(operations, `UPDATE auth_users SET erased_at = 6 WHERE id = 'eva'`);
    await run(operations, `UPDATE departments SET department = 'support' WHERE principal_id = 'cem'`);
    await run(operations, `UPDATE connector_states SET status = 'revoked', revoked_at = 7, revoked_by = 'ana', updated_at = 7 WHERE connector_id = 'chat-files'`);
    const people = await save(operations, peopleSave);

    // The restore: everything as it was before, with a reset link and an invite that were used up or revoked since.
    await run(operations, `UPDATE auth_users SET disabled_at = NULL, disabled_by = NULL, erased_at = NULL`);
    await run(operations, `UPDATE departments SET department = 'finance' WHERE principal_id = 'cem'`);
    await run(operations, `UPDATE connector_states SET status = 'active', revoked_at = NULL, revoked_by = NULL, updated_at = 1 WHERE connector_id = 'chat-files'`);
    await run(operations, `INSERT INTO password_resets (user_id, token_hash, expires_at, created_by, created_at) VALUES ('cem', 'h1', 9999999999999, 'ana', 1)`);
    await run(operations, `INSERT INTO invites (id, email, role, department, token_hash, expires_at, created_by, created_at) VALUES ('i-1', 'new@example.com', 'standard', 'hr', 'h2', 9999999999999, 'ana', 1)`);

    await run(operations, peopleClose);
    expect(await connectedAppsOn(operations)).toBe(true);
    expect(await loadConnectedPerson(operations, "ca-1")).toBeNull();
    for (const table of ["auth_sessions", "password_resets", "invites"]) {
      expect(await list(operations, `SELECT COUNT(*) FROM ${table}`), table).toEqual([0]);
    }

    await run(operations, people);
    expect(await list(operations, `SELECT id FROM auth_users WHERE disabled_at IS NOT NULL ORDER BY id`)).toEqual(["ben", "eva"]);
    expect(await list(operations, `SELECT department FROM departments WHERE principal_id IN ('ana', 'cem') ORDER BY principal_id`)).toEqual(["operations", "support"]);
    expect(await list(operations, `SELECT role FROM roles WHERE principal_id = 'ana'`)).toEqual(["admin"]);
    expect(await list(operations, `SELECT status FROM connector_states WHERE connector_id = 'chat-files'`)).toEqual(["revoked"]);
    // The file's first line, run as a query, names who has to be erased again.
    expect(await list(operations, /^-- (SELECT .*)$/m.exec(people)![1])).toEqual(["eva"]);
  });
});

describe("after the documents database is restored", () => {
  const LIVE = `(SELECT active_generation_id FROM corpus_state WHERE singleton = 1)`;
  const reader = (departments: string[]): Principal => ({ userId: "someone", roles: ["standard"], departments });
  const readable = (documentId: string, principal: Principal) =>
    corpus
      .prepare(`SELECT access_scope, allowed_roles, allowed_departments FROM document_catalog WHERE generation_id = ${LIVE} AND document_id = ?`)
      .bind(documentId)
      .first<{ access_scope: string; allowed_departments: string }>()
      .then((row) => row!.access_scope === "public" || principal.departments.some((name) => row!.allowed_departments.includes(name)));

  beforeEach(async () => {
    await seedCorpus();
  });

  it("closes what was restricted or deleted since, and leaves the rest alone", async () => {
    const everyone = await countReadableActiveDocuments(corpus, reader([]));
    // Today: the handbook is for engineering only, and Security Basics was deleted.
    const engineering = await aclGroupKey({ accessScope: "department", allowedRoles: [], allowedDepartments: ["engineering"], ownerUserId: "" });
    const saved = (await save(corpus, documentsSave))
      .split("\n")
      .filter((line) => !line.includes("'doc-public-security'"))
      .map((line) =>
        line.includes("'doc-public-handbook'")
          ? `INSERT INTO restore_readers VALUES ('doc-public-handbook', 'department', '[]', '["engineering"]', '${engineering}');`
          : line,
      )
      .join("\n");
    await run(corpus, saved);
    const { results } = await corpus.prepare(documentsCompare).all<{ document_id: string; what: string }>();
    expect(results.map(({ document_id, what }) => [document_id, what])).toEqual([
      ["doc-public-security", "deleted since"],
      ["doc-public-handbook", "other readers since"],
    ]);

    await run(corpus, documentsClose);
    expect(await countReadableActiveDocuments(corpus, reader([]))).toBe(everyone - 2);
    expect(await readable("doc-public-handbook", reader(["engineering"]))).toBe(true);
    // Every chunk still agrees with its document, the acl_group of the closed one included.
    expect(await wholeDraftAclCheck(corpus, (await list(corpus, `SELECT ${LIVE}`))[0] as string)).toMatchObject({ leaks: 0, parityErrors: 0 });
    // Its rows stay: search refuses an index entry the database doesn't know.
    expect(await list(corpus, `SELECT COUNT(*) > 0 FROM chunks WHERE document_id = 'doc-public-security' AND generation_id = ${LIVE}`)).toEqual([1]);
    expect(await list(corpus, `SELECT COUNT(*) FROM sqlite_master WHERE name = 'restore_readers'`)).toEqual([0]);
  });

  it("keeps a document the restore was for, with the runbook's own command", async () => {
    const everyone = await countReadableActiveDocuments(corpus, reader([]));
    const saved = await save(corpus, documentsSave);
    await run(corpus, saved.split("\n").filter((line) => !/'doc-public-(security|handbook)'/.test(line)).join("\n"));
    const keep = /--command="(INSERT OR REPLACE INTO restore_readers [^"]*)"/.exec(runbook)![1];
    await run(corpus, keep.replace("<document_id>", "doc-public-security"));
    await run(corpus, documentsClose);
    expect(await countReadableActiveDocuments(corpus, reader([]))).toBe(everyone - 1);
  });

  it("pauses every Drive folder with today's readers, and forgets a GitHub token disconnected since", async () => {
    await run(corpus, `INSERT INTO sources (id, kind, display_name, config_json, created_at) VALUES ('s-1', 'http', 'Pay', '{}', 1), ('s-2', 'github', 'a/b', '{}', 1)`);
    await run(
      corpus,
      `INSERT INTO drive_folders (id, source_id, folder_id, name, access_scope, allowed_departments, state, auto_publish_by, next_sync_at, created_by, updated_by, created_at, updated_at)
       VALUES ('df-1', 's-1', 'f1', 'Pay', 'department', '["hr"]', 'connected', NULL, 1, 'ana', 'ana', 1, 1)`,
    );
    await run(
      corpus,
      `INSERT INTO connectors (id, kind, source_id, owner, repo, branch, access_scope, status, revoked_at, created_by, updated_by, created_at, updated_at)
       VALUES ('cn-1', 'github', 's-2', 'a', 'b', 'main', 'public', 'revoked', 5, 'ana', 'ana', 1, 1)`,
    );
    const saved = await save(corpus, documentsSave);
    await run(corpus, `UPDATE drive_folders SET access_scope = 'public', allowed_departments = '[]', auto_publish_by = 'ana'`);
    await run(corpus, `UPDATE connectors SET status = 'connected', revoked_at = NULL, token_ciphertext = 'x', token_iv = 'x', token_wrapped_key = 'x', token_key_id = 'x'`);

    await run(corpus, saved);
    expect(await corpus.prepare(`SELECT state, access_scope, allowed_departments, auto_publish_by FROM drive_folders`).first()).toEqual({
      state: "paused",
      access_scope: "department",
      allowed_departments: '["hr"]',
      auto_publish_by: null,
    });
    expect(await corpus.prepare(`SELECT status, token_ciphertext FROM connectors`).first()).toEqual({ status: "revoked", token_ciphertext: null });
  });
});
