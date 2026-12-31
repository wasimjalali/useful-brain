import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import runbook from "../../../docs/runbooks/restore.md?raw";
import documentsCheck from "../../../scripts/restore/documents-check.sql?raw";
import documentsClose from "../../../scripts/restore/documents-close.sql?raw";
import documentsCompare from "../../../scripts/restore/documents-compare.sql?raw";
import documentsNarrow from "../../../scripts/restore/documents-narrow.sql?raw";
import documentsSave from "../../../scripts/restore/documents-save.sql?raw";
import peopleCheck from "../../../scripts/restore/people-check.sql?raw";
import peopleClose from "../../../scripts/restore/people-close.sql?raw";
import peopleLinks from "../../../scripts/restore/people-links.sql?raw";
import peopleSave from "../../../scripts/restore/people-save.sql?raw";
import rolesSave from "../../../scripts/restore/roles-save.sql?raw";
import { aclGroupKey } from "../../../src/lib/acl/acl-group";
import { countReadableActiveDocuments, type Principal } from "../../../src/lib/acl/access";
import { verifyPassword } from "../../../src/lib/auth/password";
import { deleteQuietChats } from "../../../src/lib/store/chat-retention";
import { connectedAppsOn, loadConnectedPerson, startConnection } from "../../../src/lib/store/connected-apps";
import { activeGenerationId, promoteGeneration } from "../../../src/lib/store/corpus-d1";
import { claimDiscard, discardedDraftsToPurge, ensureOpenDraft, getOpenDraft } from "../../../src/lib/store/drafts";
import { acceptResetLink, createAdminResetLink } from "../../../src/lib/store/password-resets";
import { wholeDraftAclCheck } from "../../../src/lib/ingest/draft-acl-check";
import { seedCorpus, seedPasswordUser, seedSessionUser } from "./seed";

// docs/runbooks/restore.md: save, restore (here: put the older rows back by hand), then close what came back.
type Database = typeof env.OPERATIONS_DB;
const { OPERATIONS_DB: operations, CORPUS_DB: corpus } = env;

/** What the runbook's command writes to a file: the `sql` of every row. */
const save = async (db: Database, sql: string) => (await db.prepare(sql).all<{ sql: string }>()).results.map((row) => row.sql).join("\n");
/** Runs a file of SQL. `exec` takes one statement list a line. */
const run = (db: Database, sql: string) => db.exec(sql.replace(/^--.*$/gm, "").replace(/\s*\n\s*/g, " ").trim());
const list = async (db: Database, sql: string) => (await db.prepare(sql).raw()).map((row) => row[0]);
/** The one command of the runbook that starts with `sql`. */
const command = (sql: string) => new RegExp(`--command="(${sql}[^"]*)"`).exec(runbook)![1];
const checkPeople = async () => (await operations.prepare(peopleCheck).first<Record<string, number>>())!;
const checkDocuments = async () => (await corpus.prepare(documentsCheck).first<Record<string, number>>())!;

describe("after the accounts database is restored", () => {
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
    await run(operations, `INSERT INTO chat_retention (id, months, updated_at, updated_by) VALUES (1, 12, 6, 'ana')`);
    await run(operations, `UPDATE departments SET department = 'support' WHERE principal_id = 'cem'`);
    await run(operations, `UPDATE connector_states SET status = 'revoked', revoked_at = 7, revoked_by = 'ana', updated_at = 7 WHERE connector_id = 'chat-files'`);
    const people = await save(operations, peopleSave);
    const roles = await save(operations, rolesSave);
    expect(people).toContain("-- Keep chats for: 12 months");

    // The restore: everything as it was before, with a shorter rule for chats, a reset link and an invite that were used up or revoked since.
    await run(operations, `UPDATE auth_users SET disabled_at = NULL, disabled_by = NULL, erased_at = NULL`);
    await run(operations, `UPDATE departments SET department = 'finance' WHERE principal_id = 'cem'`);
    await run(operations, `UPDATE chat_retention SET months = 3`);
    await run(operations, `INSERT INTO conversations (id, owner_principal_id, title, created_at, updated_at) VALUES ('c-old', 'ana', 'Old', 1, 1)`);
    await run(operations, `UPDATE connector_states SET status = 'active', revoked_at = NULL, revoked_by = NULL, updated_at = 1 WHERE connector_id = 'chat-files'`);
    await run(operations, `INSERT INTO password_resets (user_id, token_hash, expires_at, created_by, created_at) VALUES ('cem', 'h1', 9999999999999, 'ana', 1)`);
    await run(operations, `INSERT INTO invites (id, email, role, department, token_hash, expires_at, created_by, created_at) VALUES ('i-1', 'new@example.com', 'standard', 'hr', 'h2', 9999999999999, 'ana', 1)`);

    await run(operations, peopleClose);
    expect(await connectedAppsOn(operations)).toBe(true);
    expect(await loadConnectedPerson(operations, "ca-1")).toBeNull();
    expect(await checkPeople()).toMatchObject({ sessions: 0, reset_links: 0, open_invites: 0, chat_rules: 0 });
    // Brain's job runs while the app is offline: it deletes nothing.
    expect(await deleteQuietChats(operations, Date.now())).toBe(0);
    expect(await list(operations, `SELECT COUNT(*) FROM conversations WHERE id = 'c-old'`)).toEqual([1]);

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
    const { admins: before } = await checkPeople();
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
    expect(await checkPeople()).toMatchObject({ admins: 0, admins_need_link: 0 });
    // Restored again and answered "yes": the admins are back.
    await restored();
    await run(operations, peopleClose);
    await run(operations, people);
    expect((await checkPeople()).admins).toBe(before);
  });

  it("switches off the password of an account that changed since, and leaves every other one working", async () => {
    const [changed, same] = [await seedPasswordUser("dora@example.com", "the older password"), await seedPasswordUser("finn@example.com", "their only password")];
    await run(operations, `INSERT INTO roles (principal_id, role) VALUES ('${changed}', 'admin')`);
    const hash = async (id: string) => (await list(operations, `SELECT password_hash FROM auth_users WHERE id = '${id}'`))[0] as string;
    const older = await hash(changed);
    // Today: Dora has a new password. The restore brings the older one back.
    await run(operations, `UPDATE auth_users SET password_hash = 'pbkdf2$sha256$1$00$00', updated_at = 9 WHERE id = '${changed}'`);
    const people = await save(operations, peopleSave);
    await operations.prepare(`UPDATE auth_users SET password_hash = ?, updated_at = 1 WHERE id = ?`).bind(older, changed).run();
    expect(await verifyPassword("the older password", await hash(changed))).toBe(true);
    const { admins } = await checkPeople();

    await run(operations, peopleClose);
    await run(operations, people);
    expect(await verifyPassword("the older password", await hash(changed))).toBe(false);
    expect(await verifyPassword("their only password", await hash(same))).toBe(true);
    expect(await list(operations, peopleLinks.replace("u.name, ", ""))).toEqual(["dora@example.com"]);
    // Dora doesn't count as an admin who can sign in, and the script gives them a way back.
    expect(await checkPeople()).toMatchObject({ admins: admins - 1, admins_need_link: 1 });
    const link = await createAdminResetLink(operations, { email: "dora@example.com", requestId: "r-1" });
    await acceptResetLink(operations, { token: link!.url.replace("/reset/", ""), password: "a brand new password", requestId: "r-reset" });
    expect(await verifyPassword("a brand new password", await hash(changed))).toBe(true);
    expect(await checkPeople()).toMatchObject({ admins, admins_need_link: 0 });
    // Loading the list again doesn't take the new password away.
    await run(operations, people);
    expect(await verifyPassword("a brand new password", await hash(changed))).toBe(true);
  });

  it("leaves a restored account alone when nothing about it changed since, removed or not", async () => {
    const id = await seedPasswordUser("gil@example.com", "a password of Gil");
    await run(operations, `UPDATE auth_users SET disabled_at = 1, disabled_by = 'ana' WHERE id = '${id}'`);
    const before = await list(operations, `SELECT password_hash FROM auth_users WHERE id = '${id}'`);
    await run(operations, await save(operations, peopleSave));
    expect(await list(operations, `SELECT password_hash FROM auth_users WHERE id = '${id}'`)).toEqual(before);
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

  /** documents.sql as the runbook loads it. */
  const saveDocuments = () => save(corpus, documentsSave);
  const load = (saved: string) => run(corpus, `${saved}\n${documentsNarrow}`);

  beforeEach(async () => {
    await run(corpus, `DROP TABLE IF EXISTS restore_today; DROP TABLE IF EXISTS restore_readers`);
    await seedCorpus();
  });

  it("can't look finished when the list was never loaded", async () => {
    await expect(run(corpus, documentsClose)).rejects.toThrow("no such table: restore_readers");
    await expect(checkDocuments()).rejects.toThrow("no such table: restore_");
  });

  const department = (...names: string[]) => ({ access_scope: "department", allowed_roles: "[]", allowed_departments: JSON.stringify(names) });
  const role = (...names: string[]) => ({ access_scope: "role", allowed_roles: JSON.stringify(names), allowed_departments: "[]" });
  const everyoneReads = { access_scope: "public", allowed_roles: "[]", allowed_departments: "[]" };
  it.each([
    ["everyone since", department("hr"), everyoneReads, "more readers since", department("hr")],
    ["a department more since", department("hr"), department("finance", "hr"), "more readers since", department("hr")],
    ["a department fewer since", department("finance", "hr"), department("hr"), "fewer readers since", department("hr")],
    ["a role fewer since", role("hr", "legal"), role("legal"), "fewer readers since", role("legal")],
    ["nobody since", department("hr"), role(), "fewer readers since", role()],
    ["nobody then", role(), everyoneReads, "more readers since", role()],
    ["another department since", department("hr"), department("finance"), "other readers since", role()],
    ["overlapping departments", department("hr", "legal"), department("finance", "hr"), "other readers since", role()],
    ["a role instead of a department", department("hr"), role("hr"), "other readers since", role()],
  ])("never gives the older text more readers than it had: %s", async (_case, then, today, what, after) => {
    const set = async (readers: typeof then) => {
      const group = await aclGroupKey({
        accessScope: readers.access_scope as "role",
        allowedRoles: JSON.parse(readers.allowed_roles) as string[],
        allowedDepartments: JSON.parse(readers.allowed_departments) as string[],
        ownerUserId: "",
      });
      const values = `access_scope = '${readers.access_scope}', allowed_roles = '${readers.allowed_roles}', allowed_departments = '${readers.allowed_departments}'`;
      const theirs = `WHERE document_id = 'doc-public-handbook' AND generation_id = ${LIVE}`;
      await run(corpus, `UPDATE document_catalog SET ${values} ${theirs}; UPDATE chunks SET ${values}, acl_group = '${group}' ${theirs}`);
    };
    await set(today);
    const saved = await saveDocuments();
    await set(then);
    await load(saved);
    const { results } = await corpus.prepare(documentsCompare).all<{ document_id: string; what: string }>();
    expect(results.map(({ document_id, what: how }) => [document_id, how])).toEqual([["doc-public-handbook", what]]);
    await run(corpus, documentsClose);
    const now = `SELECT DISTINCT access_scope, allowed_roles, allowed_departments FROM`;
    const where = `WHERE document_id = 'doc-public-handbook' AND generation_id = ${LIVE}`;
    expect((await corpus.prepare(`${now} document_catalog ${where}`).all()).results).toEqual([after]);
    expect((await corpus.prepare(`${now} chunks ${where}`).all()).results).toEqual([after]);
    expect(await wholeDraftAclCheck(corpus, (await list(corpus, `SELECT ${LIVE}`))[0] as string)).toMatchObject({ leaks: 0, parityErrors: 0 });
    expect((await checkDocuments()).still_open).toBe(0);
  });

  it("closes what was restricted or deleted since, and leaves the rest alone", async () => {
    const everyone = await countReadableActiveDocuments(corpus, reader([]));
    // Today: the handbook is for engineering only, and Security Basics was deleted.
    const engineering = await aclGroupKey({ accessScope: "department", allowedRoles: [], allowedDepartments: ["engineering"], ownerUserId: "" });
    const saved = (await saveDocuments())
      .split("\n")
      .filter((line) => !line.includes("'doc-public-security'"))
      .map((line) =>
        line.includes("'doc-public-handbook'")
          ? `INSERT INTO restore_today VALUES ('doc-public-handbook', 'department', '[]', '["engineering"]', '${engineering}');`
          : line,
      )
      .join("\n");
    await load(saved);
    const { results } = await corpus.prepare(documentsCompare).all<{ document_id: string; what: string }>();
    expect(results.map(({ document_id, what }) => [document_id, what])).toEqual([
      ["doc-public-security", "deleted since"],
      ["doc-public-handbook", "fewer readers since"],
    ]);

    expect((await checkDocuments()).still_open).toBeGreaterThan(0);
    await run(corpus, documentsClose);
    expect(await countReadableActiveDocuments(corpus, reader([]))).toBe(everyone - 2);
    expect((await checkDocuments()).still_open).toBe(0);
    expect(await readable("doc-public-handbook", reader(["engineering"]))).toBe(true);
    // Every chunk still agrees with its document, the acl_group of the closed one included.
    expect(await wholeDraftAclCheck(corpus, (await list(corpus, `SELECT ${LIVE}`))[0] as string)).toMatchObject({ leaks: 0, parityErrors: 0 });
    // Its rows stay: search refuses an index entry the database doesn't know.
    expect(await list(corpus, `SELECT COUNT(*) > 0 FROM chunks WHERE document_id = 'doc-public-security' AND generation_id = ${LIVE}`)).toEqual([1]);
  });

  it.each([
    ["one that was gone", `document_id IN ('<document_id>', '<document_id>')`, ["doc-public-security"]],
    ["every one with other readers", `what LIKE '%readers since'`, ["doc-public-handbook"]],
    ["every one that was gone", `what = 'deleted since'`, ["doc-public-security", "doc-eng-runbook"]],
  ])("keeps what the restore was for, with the runbook's own command: %s", async (_case, which, kept) => {
    const readableNow = () => list(corpus, `SELECT document_id FROM document_catalog WHERE generation_id = ${LIVE} AND (access_scope <> 'role' OR allowed_roles <> '[]') ORDER BY document_id`);
    const before = await readableNow();
    expect(before).toEqual(expect.arrayContaining(["doc-public-handbook", "doc-public-security", "doc-eng-runbook"]));
    // Today: two documents are gone, and nobody can read the handbook.
    const gone = ["doc-public-security", "doc-eng-runbook"];
    const closed = `'role', '[]', '[]', '${await aclGroupKey({ accessScope: "role", allowedRoles: [], allowedDepartments: [], ownerUserId: "" })}'`;
    const saved = (await saveDocuments())
      .split("\n")
      .filter((line) => !gone.some((id) => line.includes(`'${id}'`)))
      .map((line) => (line.includes("'doc-public-handbook'") ? `INSERT INTO restore_today VALUES ('doc-public-handbook', ${closed});` : line));
    await load(saved.join("\n"));

    const [update, where] = command("UPDATE restore_readers SET what").split(" WHERE ");
    expect(where === which || runbook.includes(`\`WHERE ${which}\``)).toBe(true);
    await run(corpus, `${update} WHERE ${which.replace("<document_id>", "doc-public-security")}`);
    await run(corpus, documentsClose);
    const lost = [...gone, "doc-public-handbook"].filter((id) => !kept.includes(id));
    expect(await readableNow()).toEqual(before.filter((id) => !lost.includes(id as string)));
    expect((await checkDocuments()).still_open).toBe(0);
  });

  it("leaves no draft from before the restore that could bring the old readers back", async () => {
    // Two at once can't be open, so each state is tried in turn. A ready one could be promoted with one click.
    for (const state of ["draft", "indexing", "reconciling", "ready"]) {
      const { draft } = await ensureOpenDraft(corpus, { kind: "upload", createdBy: "ana" });
      const id = draft.generationId;
      await run(corpus, `UPDATE corpus_generations SET state = '${state}' WHERE id = '${id}'`);
      const live = await activeGenerationId(corpus);
      await load(await saveDocuments());
      expect((await checkDocuments()).still_open).toBeGreaterThan(0);
      await run(corpus, documentsClose);
      expect((await checkDocuments()).still_open).toBe(0);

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
    const saved = await saveDocuments();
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

    await load(saved);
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
