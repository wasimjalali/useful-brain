import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import runbook from "../../../docs/runbooks/restore.md?raw";
import documentsClose from "../../../scripts/restore/documents-close.sql?raw";
import documentsCompare from "../../../scripts/restore/documents-compare.sql?raw";
import documentsSave from "../../../scripts/restore/documents-save.sql?raw";
import peopleClose from "../../../scripts/restore/people-close.sql?raw";
import peopleSave from "../../../scripts/restore/people-save.sql?raw";
import rolesSave from "../../../scripts/restore/roles-save.sql?raw";
import { aclGroupKey } from "../../../src/lib/acl/acl-group";
import { countReadableActiveDocuments, type Principal } from "../../../src/lib/acl/access";
import { connectedAppsOn, loadConnectedPerson, startConnection } from "../../../src/lib/store/connected-apps";
import { activeGenerationId, promoteGeneration } from "../../../src/lib/store/corpus-d1";
import { claimDiscard, discardedDraftsToPurge, ensureOpenDraft, getOpenDraft } from "../../../src/lib/store/drafts";
import { createAdminResetLink } from "../../../src/lib/store/password-resets";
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
/** The one command of the runbook that starts with `sql`. */
const command = (sql: string) => new RegExp(`--command="(${sql.replace(/[()*]/g, "\\$&")}[^"]*)"`).exec(runbook)![1];
const admins = async () => (await operations.prepare(command("SELECT (SELECT COUNT(*) FROM auth_users u")).first<{ admins: number }>())!.admins;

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
    const roles = await save(operations, rolesSave);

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

    // Until the reader says that roles aren't the damage, they stay as restored.
    await run(operations, people);
    expect(await list(operations, `SELECT department FROM departments WHERE principal_id = 'cem'`)).toEqual(["finance"]);
    await run(operations, roles);
    expect(await list(operations, `SELECT id FROM auth_users WHERE disabled_at IS NOT NULL ORDER BY id`)).toEqual(["ben", "eva"]);
    expect(await list(operations, `SELECT department FROM departments WHERE principal_id IN ('ana', 'cem') ORDER BY principal_id`)).toEqual(["operations", "support"]);
    expect(await list(operations, `SELECT role FROM roles WHERE principal_id = 'ana'`)).toEqual(["admin"]);
    expect(await list(operations, `SELECT status FROM connector_states WHERE connector_id = 'chat-files'`)).toEqual(["revoked"]);
    // The file's first line, run as a query, names who has to be erased again.
    expect(await list(operations, /^-- (SELECT .*)$/m.exec(people)![1])).toEqual(["eva"]);
    // Erased by mistake? Then Eva can be enabled again with what she could read.
    expect(await list(operations, `SELECT department FROM departments WHERE principal_id = 'eva'`)).toEqual(["legal"]);
  });

  it("keeps the restored roles when roles were the damage, and shows when no admin is left", async () => {
    await seedSessionUser({ id: "ana", email: "ana@example.com", name: "Ana", roles: ["admin"], departments: ["operations"] });
    const before = await admins();
    // Today: every role is gone. The restore brings them back.
    const roles = await list(operations, `SELECT json_group_array(json_array(principal_id, role)) FROM roles`);
    await run(operations, `DELETE FROM roles`);
    const [people, todaysRoles] = [await save(operations, peopleSave), await save(operations, rolesSave)];
    const restored = () => operations.prepare(`INSERT INTO roles SELECT value ->> 0, value ->> 1 FROM json_each(?)`).bind(roles[0]).run();
    await restored();

    // Answered "no": the check shows it.
    await run(operations, peopleClose);
    await run(operations, people);
    await run(operations, todaysRoles);
    expect(await admins()).toBe(0);
    // Restored again and answered "yes": the admins are back, and one who can't sign in gets a link.
    await restored();
    await run(operations, peopleClose);
    await run(operations, people);
    expect(await admins()).toBe(before);
    expect(await createAdminResetLink(operations, { email: "ana@example.com", requestId: "r-1" })).toMatchObject({ url: expect.stringContaining("/reset/") });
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

  it.each([
    ["one that was gone", `'<document_id>', '<document_id>'`, ["doc-public-security"]],
    ["every one with other readers", `SELECT document_id FROM restore_readers`, ["doc-public-handbook"]],
    ["every one that was gone", `SELECT document_id FROM document_catalog EXCEPT SELECT document_id FROM restore_readers`, ["doc-public-security", "doc-eng-runbook"]],
  ])("keeps what the restore was for, with the runbook's own command: %s", async (_case, which, kept) => {
    const readableNow = () => list(corpus, `SELECT document_id FROM document_catalog WHERE generation_id = ${LIVE} AND (access_scope <> 'role' OR allowed_roles <> '[]') ORDER BY document_id`);
    const before = await readableNow();
    expect(before).toEqual(expect.arrayContaining(["doc-public-handbook", "doc-public-security", "doc-eng-runbook"]));
    // Today: two documents are gone, and nobody can read the handbook.
    const gone = ["doc-public-security", "doc-eng-runbook"];
    const closed = `'role', '[]', '[]', '${await aclGroupKey({ accessScope: "role", allowedRoles: [], allowedDepartments: [], ownerUserId: "" })}'`;
    const saved = (await save(corpus, documentsSave))
      .split("\n")
      .filter((line) => !gone.some((id) => line.includes(`'${id}'`)))
      .map((line) => (line.includes("'doc-public-handbook'") ? `INSERT INTO restore_readers VALUES ('doc-public-handbook', ${closed});` : line));
    await run(corpus, saved.join("\n"));

    expect(runbook).toContain(`WHICH="${which}"`);
    await run(corpus, command("INSERT OR REPLACE INTO restore_readers").replace("$WHICH", which.replace("<document_id>", "doc-public-security")));
    await run(corpus, documentsClose);
    const lost = [...gone, "doc-public-handbook"].filter((id) => !kept.includes(id));
    expect(await readableNow()).toEqual(before.filter((id) => !lost.includes(id as string)));
  });

  it("leaves no draft from before the restore that could bring the old readers back", async () => {
    // Two at once can't be open, so each state is tried in turn. A ready one could be promoted with one click.
    for (const state of ["draft", "indexing", "reconciling", "ready"]) {
      const { draft } = await ensureOpenDraft(corpus, { kind: "upload", createdBy: "ana" });
      const id = draft.generationId;
      await run(corpus, `UPDATE corpus_generations SET state = '${state}' WHERE id = '${id}'`);
      const live = await activeGenerationId(corpus);
      await run(corpus, await save(corpus, documentsSave));
      await run(corpus, documentsClose);

      await expect(promoteGeneration(corpus, id), state).rejects.toThrow("only a ready generation can be promoted");
      expect(await activeGenerationId(corpus)).toBe(live);
      expect(await getOpenDraft(corpus)).toBeNull();
      // The app knows it as discarded: its 5-minute job empties it.
      expect(await discardedDraftsToPurge(corpus)).toContain(id);
      // The next change starts from what's live now.
      const next = await ensureOpenDraft(corpus, { kind: "upload", createdBy: "ana" });
      expect(next).toMatchObject({ created: true, draft: { baseGenerationId: live } });
      await claimDiscard(corpus, next.draft.generationId);
    }
  });

  it("pauses every Drive folder with today's readers, ends every sync that held the old ones, and forgets a GitHub token disconnected since", async () => {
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
    // The restore: older readers and an unrevoked token, and a sync of each that was about to start with those readers.
    await run(
      corpus,
      `INSERT INTO drive_syncs (id, drive_folder_id, idempotency_key, trigger_kind, status, access_scope, requested_by, deadline_at, created_at, updated_at)
       VALUES ('ds-1', 'df-1', 'k', 'schedule', 'queued', 'public', 'ana', 9999999999999, 1, 1)`,
    );
    await run(
      corpus,
      `INSERT INTO connector_syncs (id, connector_id, idempotency_key, status, owner, repo, branch, path_prefix, access_scope, requested_by, deadline_at, created_at, updated_at)
       VALUES ('cs-1', 'cn-1', 'k', 'queued', 'a', 'b', 'main', '', 'public', 'ana', 9999999999999, 1, 1)`,
    );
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
    await run(corpus, documentsClose);
    expect(await list(corpus, `SELECT error_code FROM drive_syncs WHERE status = 'failed' UNION ALL SELECT error_code FROM connector_syncs WHERE status = 'failed'`)).toEqual(["DISCARDED", "DISCARDED"]);
  });
});
