import { createExecutionContext, createScheduledController, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { REMOVED_PERSON, type PeopleResponse } from "../../../src/lib/contracts/people";
import type { AdminChangesResponse } from "../../../src/lib/contracts/admin-changes";
import type { ActivityResponse } from "../../../src/lib/contracts/admin-metrics";
import { adminChangeSentence } from "../../../src/lib/admin-change-sentence";
import { CHAT_BATCHES_PER_RUN, CHATS_PER_BATCH } from "../../../src/lib/store/chat-retention";
import { startConnection } from "../../../src/lib/store/connected-apps";
import { erasePerson, finishErases, withoutPerson } from "../../../src/lib/store/erase-person";
import { pruneQuestionWords } from "../../../src/lib/store/to-fix";
import worker from "../src";
import { CORPUS_TABLES, OPERATIONS_TABLES } from "./person-data";
import { seedTurn } from "./admin-helpers";
import { seedCorpus, seedPersonas, seedPrincipals, seedSessionUser, type PersonaId } from "./seed";

const db = env.OPERATIONS_DB;
const sessionEnv = { ...env, IDENTITY_MODE: "session", LOOPBACK_RUNTIME: "false", LOOPBACK_SUBJECT: "" } as typeof env;
const demoEnv = { ...sessionEnv, DEMO_MODE: "true" } as typeof env;
let cookies: Record<PersonaId, string>;

async function send(method: string, path: string, json?: unknown, cookie = cookies["member-jordan"], workerEnv = sessionEnv) {
  const ctx = createExecutionContext();
  const body = json === undefined ? undefined : JSON.stringify(json);
  const response = await worker.fetch(
    new Request(`https://brain.internal${path}`, {
      method,
      headers: { cookie, ...(body === undefined ? {} : { "content-type": "application/json" }) },
      body,
    }) as never,
    workerEnv,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}

const erase = (id: string, cookie?: string, workerEnv?: typeof env) => send("POST", `/admin/people/${id}/erase`, {}, cookie, workerEnv);
const remove = (id: string) => send("POST", `/admin/people/${id}/remove`, {});
const runSchedule = () => worker.scheduled(createScheduledController(), sessionEnv);

let made = 0;
async function newPerson(name?: string) {
  made += 1;
  const id = `erase-${made}`;
  const person = { id, email: `erase${made}@brightwell.example`, name: name ?? `Zebulon Quartz ${made}` };
  return { ...person, cookie: await seedSessionUser({ ...person, roles: ["standard"], departments: ["engineering"] }) };
}

const run = (sql: string, ...params: unknown[]) => db.prepare(sql).bind(...params).run();
const countOf = async (sql: string, ...params: unknown[]) => (await db.prepare(sql).bind(...params).first<{ n: number }>())!.n;

type Database = typeof env.OPERATIONS_DB;
async function tablesOf(database: Database): Promise<string[]> {
  const { results } = await database
    .prepare(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'
         AND name <> 'd1_migrations'`,
    )
    .all<{ name: string }>();
  // A search index repeats its table.
  return results.map(({ name }) => name).filter((name) => !name.includes("_fts"));
}

/** Every row of every table as text, so nothing a person left can hide in a column nobody thought of. */
async function everything(database: Database): Promise<Array<{ table: string; row: string }>> {
  const rows: Array<{ table: string; row: string }> = [];
  for (const table of await tablesOf(database)) {
    const { results } = await database.prepare(`SELECT * FROM "${table}"`).all();
    rows.push(...results.map((row) => ({ table, row: JSON.stringify(row).toLowerCase() })));
  }
  return rows;
}

const QUESTION = "Can zebulonword take leave in Dublin?";
const NORMALIZED = QUESTION.toLowerCase();

/** One chat with everything a chat can hold, and one row in every other table that can hold something of a person. */
async function leaveTraces({ id, name, email }: { id: string; name: string; email: string }): Promise<void> {
  const [chat, asked, answer, runId, file, key] = ["c", "q", "a", "r", "f", "k"].map((kind) => `${kind}-${id}`);
  await db.batch([
    db.prepare(`INSERT INTO conversations VALUES (?, ?, ?, 1, 1)`).bind(chat, id, `${name} asks`),
    db.prepare(`INSERT INTO messages (id, conversation_id, role, content, status, created_at, updated_at, chat_file_id) VALUES (?, ?, 'user', ?, 'completed', 1, 1, ?)`).bind(asked, chat, QUESTION, file),
    db.prepare(`INSERT INTO messages (id, conversation_id, role, content, status, answer_type, parent_user_message_id, created_at, updated_at) VALUES (?, ?, 'assistant', ?, 'completed', 'grounded', ?, 2, 2)`).bind(answer, chat, `Yes, ${name}.`, asked),
    db.prepare(`INSERT INTO evidence_snapshots (message_id, rank, score, chunk_id, source, section, text, token_estimate, citation_label) VALUES (?, 1, 1, 'x', 's', 's', 't', 1, '[1]')`).bind(answer),
    db.prepare(`INSERT INTO turn_completion_claims VALUES (?, ?, 1)`).bind(answer, `done-${id}`),
    db.prepare(`INSERT INTO turn_steps VALUES (?, 1, 'retrieve', '{}', 1)`).bind(answer),
    db.prepare(`INSERT INTO message_feedback (message_id, principal_id, value, created_at) VALUES (?, ?, 'down', 1)`).bind(answer, id),
    db.prepare(`INSERT INTO agent_runs (id, conversation_id, principal_id, status, evidence_message_id, created_at, updated_at) VALUES (?, ?, ?, 'pending_approval', ?, 1, 1)`).bind(runId, chat, id, answer),
    db.prepare(`INSERT INTO tool_calls (id, run_id, tool, argument_fingerprint, status, created_at) VALUES (?, ?, 'create_ticket', 'fp', 'pending_approval', 1)`).bind(`t-${id}`, runId),
    db.prepare(`INSERT INTO approvals (idempotency_key, principal_id, conversation_id, tool, argument_fingerprint, expires_at, status, created_at, run_id, display_arguments_json) VALUES (?, ?, ?, 'create_ticket', 'fp', ?, 'approved', 1, ?, ?)`).bind(key, id, chat, Date.now() + 900_000, runId, JSON.stringify({ customer: name })),
    db.prepare(`INSERT INTO request_id_claims (request_id, conversation_id, user_message_id, assistant_message_id, owner_principal_id, created_at) VALUES (?, ?, ?, ?, ?, 1)`).bind(`rq-${id}`, chat, asked, answer, id),
    db.prepare(`INSERT INTO chat_files (id, owner_principal_id, conversation_id, request_id, file_name, byte_size, state, text, created_at, expires_at) VALUES (?, ?, ?, 'r', ?, 1, 'ready', ?, 1, ?)`).bind(file, id, chat, `${name}.pdf`, `About ${name}`, Date.now() + 900_000),
    db.prepare(`INSERT INTO chat_file_quotes VALUES (?, 1, ?, ?)`).bind(answer, file, `About ${name}`),
    db.prepare(`INSERT INTO chat_file_people (principal_id, day, files, turned_away) VALUES (?, 1, 1, 0)`).bind(id),
    db.prepare(`INSERT INTO document_requests (id, principal_id, message_id, question, question_normalized, created_at) VALUES (?, ?, ?, ?, ?, 1)`).bind(`dr-${id}`, id, answer, QUESTION, NORMALIZED),
    db.prepare(`INSERT INTO question_fixes VALUES (?, ?, 'g', 'd', 'live', 'member-jordan', 1, 1)`).bind(`fix-${id}`, NORMALIZED),
    db.prepare(`INSERT INTO question_marks VALUES (?, 'f', ?, 'g', 'd', 'waiting', 'member-jordan', 1, NULL)`).bind(`mark-${id}`, NORMALIZED),
    db.prepare(`INSERT INTO dismissed_problems VALUES ('question', ?, 1, 'member-jordan', 1)`).bind(NORMALIZED),
    db.prepare(`INSERT INTO question_counts VALUES (1, ?, 3, 0)`).bind(id),
    db.prepare(`INSERT INTO connected_app_events (id, action, connection_id, principal_id, client_id, client_name, redirect_host, created_at) VALUES (?1, 'connect', ?1, ?2, 'c', 'Claude', 'claude.ai', 1)`).bind(`ca-${id}`, id),
    db.prepare(`INSERT INTO auth_login_attempts VALUES (?, 1)`).bind(email),
    db.prepare(`INSERT INTO password_resets VALUES (?, ?, 1, 'member-jordan', 1)`).bind(id, `reset-${id}`),
    db.prepare(`INSERT INTO invites (id, email, role, department, token_hash, expires_at, accepted_at, created_by, created_at) VALUES (?, ?, 'standard', 'sales', ?, 1, 1, 'member-jordan', 1)`).bind(`i-${id}`, email, `invite-${id}`),
    db.prepare(`INSERT INTO invites (id, email, role, department, token_hash, expires_at, accepted_at, created_by, created_at) VALUES (?, ?, 'standard', 'sales', ?, 1, 1, ?, 1)`).bind(`sent-${id}`, `else-${id}@brightwell.example`, `sent-${id}`, id),
    db.prepare(`INSERT INTO tickets (idempotency_key, run_id, principal_id, desk, priority, customer, subject, created_at) VALUES (?, ?, ?, 'Support', 'P2', 'Acme', ?, 1)`).bind(key, runId, id, `Call ${name.toUpperCase()} or ${email} back`),
    db.prepare(`INSERT INTO admin_audit VALUES (?, 'member-jordan', 'invite.create', 'invite', ?, NULL, ?, 'r1', 1)`).bind(`aa1-${id}`, `i-${id}`, JSON.stringify({ email, role: "standard", department: "sales" })),
    db.prepare(`INSERT INTO admin_audit VALUES (?, 'member-jordan', 'invite.revoke', 'invite', 'x', ?, 'null', 'r2', 1)`).bind(`aa2-${id}`, JSON.stringify({ email })),
    db.prepare(`INSERT INTO admin_audit VALUES (?, ?, 'workspace.rename', 'workspace', 'workspace', '{}', '{"companyName":"Brightwell"}', 'r3', 1)`).bind(`aa3-${id}`, id),
    db.prepare(`INSERT INTO view_as_audits (id, request_id, admin_principal_id, assumed_principal_id, question_sha256, created_at) VALUES (?1, ?1, 'member-jordan', ?2, 'sha', 1)`).bind(`va-${id}`, id),
    db.prepare(`INSERT INTO eval_runs (id, owner_principal_id, status, total, started_at) VALUES (?, ?, 'completed', 1, 1)`).bind(`ev-${id}`, id),
  ]);
}

beforeAll(async () => {
  await seedPrincipals();
  cookies = await seedPersonas();
  await seedCorpus();
});

describe("the list of what an erase does to each table", () => {
  /** A column named like these holds a person, whatever the table. */
  const NAMES_A_PERSON = /(^|_)(principal_id|user_id|by|email|subject)$/;
  /** Not a person: what a ticket is about, and the date a document is due for review. */
  const NOT_A_PERSON = /^tickets\.subject$|\.review_by$/;

  it.each([
    ["operations", env.OPERATIONS_DB, OPERATIONS_TABLES],
    ["corpus", env.CORPUS_DB, CORPUS_TABLES],
  ] as const)("names every %s table and every column of it", async (_name, database, list) => {
    expect((await tablesOf(database)).sort()).toEqual(Object.keys(list).sort());
    for (const [table, entry] of Object.entries<(typeof list)[string]>(list)) {
      const { who, words = [], rest = "" } = typeof entry === "string" ? { who: [], rest: entry } : entry;
      const { results: columns } = await database.prepare(`SELECT name FROM pragma_table_info(?)`).bind(table).all<{ name: string }>();
      const { results: links } = await database
        .prepare(`SELECT "from" AS name FROM pragma_foreign_key_list(?) WHERE "table" IN ('principals', 'auth_users')`)
        .bind(table)
        .all<{ name: string }>();
      const people = new Set([
        ...columns.map(({ name }) => name).filter((name) => NAMES_A_PERSON.test(name) && !NOT_A_PERSON.test(`${table}.${name}`)),
        ...links.map(({ name }) => name),
      ]);
      expect([...people].filter((name) => !who.includes(name)), table).toEqual([]);
      const listed = [...who, ...words, ...rest.split(" ").filter(Boolean)];
      expect(listed.sort(), table).toEqual(columns.map(({ name }) => name).sort());
    }
  });
});

describe("erasing a removed person", () => {
  it("leaves no name, email or words of theirs anywhere, and keeps the nameless records", async () => {
    const person = await newPerson("Zebulon O'Quartz");
    await leaveTraces(person);
    await remove(person.id);
    // Jordan named them in the audit trail, and in the corpus they once promoted.
    await env.CORPUS_DB.prepare(`INSERT INTO corpus_generations (id, state, created_at, updated_at, promoted_at, promoted_by) VALUES ('g-erase', 'archived', 1, 1, 1, ?)`).bind(person.id).run();

    const response = await erase(person.id);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ changed: true, finished: true });

    const left = [...(await everything(db)), ...(await everything(env.CORPUS_DB))];
    for (const words of ["zebulon", person.email]) {
      expect(left.filter(({ row }) => row.includes(words))).toEqual([]);
    }
    const stillTheirs = new Set(left.filter(({ row }) => new RegExp(`"${person.id}"`).test(row)).map(({ table }) => table));
    const listed = { ...OPERATIONS_TABLES, ...CORPUS_TABLES };
    expect(
      [...stillTheirs].filter((table) => {
        const entry = listed[table];
        return (typeof entry === "string" || entry.erase !== "kept") && table !== "invites";
      }),
    ).toEqual([]);
    expect([...stillTheirs]).toEqual(expect.arrayContaining(["auth_users", "principals", "tickets", "admin_audit", "eval_runs", "view_as_audits", "corpus_generations"]));
    expect(await db.prepare(`SELECT subject FROM tickets WHERE principal_id = ?`).bind(person.id).first()).toEqual({
      subject: `Call ${REMOVED_PERSON} or ${REMOVED_PERSON} back`,
    });
    expect(await countOf(`SELECT COUNT(*) AS n FROM pragma_foreign_key_check`)).toBe(0);
  });

  it("leaves none of their words when the rule for chats had deleted their chats and requests first", async () => {
    const person = await newPerson("Zebulon O'Quartz");
    await leaveTraces(person);
    await run(`UPDATE question_marks SET status = 'live', settled_at = 1 WHERE id = ?`, `mark-${person.id}`);
    await run(`INSERT INTO chat_retention VALUES (1, 3, 1, 'member-jordan')`);
    await runSchedule();
    await run(`DELETE FROM chat_retention`);
    expect(await countOf(`SELECT COUNT(*) AS n FROM document_requests WHERE principal_id = ?`, person.id)).toBe(0);
    await remove(person.id);
    expect(await (await erase(person.id)).json()).toEqual({ changed: true, finished: true });
    const left = await everything(db);
    for (const words of ["zebulon", person.email]) {
      expect(left.filter(({ row }) => row.includes(words))).toEqual([]);
    }
  });

  it("is gone from People, and reads as a removed person in Activity and Sources history", async () => {
    const person = await newPerson();
    await leaveTraces(person);
    await remove(person.id);
    await env.CORPUS_DB.prepare(`UPDATE corpus_generations SET promoted_by = ? WHERE id = 'g-erase'`).bind(person.id).run();
    const before = (await (await send("GET", "/admin/people")).json()) as PeopleResponse;
    await erase(person.id);

    const after = (await (await send("GET", "/admin/people")).json()) as PeopleResponse;
    expect(after.total).toBe(before.total - 1);
    expect(after.people.map(({ id }) => id)).not.toContain(person.id);
    const log = (await (await send("GET", "/admin/changes")).json()) as AdminChangesResponse;
    expect(log.people.map(({ id }) => id)).not.toContain(person.id);
    expect(adminChangeSentence(log.changes[0])).toBe("Jordan Ellis erased a removed person's data");
    expect(adminChangeSentence(log.changes[1])).toBe("Jordan Ellis removed someone");
    expect(log.changes.filter(({ actor }) => actor === REMOVED_PERSON).length).toBeGreaterThan(0);
    const activity = (await (await send("GET", "/admin/activity")).json()) as ActivityResponse;
    expect(JSON.stringify(activity)).not.toContain(person.name);
    const sources = (await (await send("GET", "/admin/sources")).json()) as { pastGenerations: Array<{ id: string; promotedBy: string | null }> };
    expect(sources.pastGenerations.find(({ id }) => id === "g-erase")?.promotedBy).toBe(REMOVED_PERSON);
  });

  it("frees the email for a new invite, and the old account never comes back", async () => {
    const person = await newPerson();
    await remove(person.id);
    await erase(person.id);
    expect((await send("POST", `/admin/people/${person.id}/reenable`, {})).status).toBe(404);
    expect((await send("GET", `/chat?viewAs=${person.id}`, undefined, person.cookie)).status).toBe(401);
    expect((await send("POST", "/admin/invites", { email: person.email, role: "standard", department: "sales" })).status).toBe(201);
  });

  it("never lets an app that was approved before the erase connect, during it or after", async () => {
    const person = await newPerson();
    await run(`UPDATE connector_states SET status = 'active', revoked_at = NULL, revoked_by = NULL, updated_at = 1 WHERE connector_id = 'connected-apps'`);
    const approve = (connectionId: string, approvedAt: number) =>
      startConnection(
        db,
        { connectionId, principalId: person.id, clientId: "c", clientName: "Claude", redirectHost: "claude.ai", approvedAt } as Parameters<typeof startConnection>[1],
        Date.now(),
      );
    const stamp = async () => (await db.prepare(`SELECT updated_at AS at FROM auth_users WHERE id = ?`).bind(person.id).first<{ at: number }>())!.at;
    expect(await approve("before-removal", (await stamp()) + 1)).toBe(true);
    await remove(person.id);
    const removedAt = await stamp();
    await erase(person.id);
    expect(await stamp()).toBeGreaterThanOrEqual(removedAt);
    // Even an approval newer than the erase: the account stays disabled.
    expect(await approve("old", removedAt - 1)).toBe(false);
    expect(await approve("newer", Date.now() + 60_000)).toBe(false);
    expect(await countOf(`SELECT COUNT(*) AS n FROM connected_app_events WHERE principal_id = ?`, person.id)).toBe(0);
  });

  it("refuses someone who isn't removed, yourself, a member and the demo, and changes nothing", async () => {
    const person = await newPerson();
    const refused = await erase(person.id);
    expect([refused.status, ((await refused.json()) as { reason: string }).reason]).toEqual([409, "not_removed"]);
    expect((await erase("member-jordan")).status).toBe(409);
    expect((await erase("nobody-here")).status).toBe(404);
    await remove(person.id);
    expect((await erase(person.id, cookies["member-maya"])).status).toBe(403);
    expect((await erase(person.id, undefined, demoEnv)).status).toBe(403);
    expect(await db.prepare(`SELECT name FROM auth_users WHERE id = ?`).bind(person.id).first()).toEqual({ name: person.name });
  });

  it("changes nothing at all when the one asking isn't an admin any more by the time it's written", async () => {
    const person = await newPerson();
    await leaveTraces(person);
    await remove(person.id);
    const before = await everything(db);
    // Straight to the store: the route's own check has passed, and the role went in between.
    expect(await erasePerson(db, person.id, { actorId: "member-maya", requestId: "r-demoted" })).toEqual({
      outcome: { status: "forbidden" },
      finished: false,
    });
    expect(await everything(db)).toEqual(before);
  });

  it("does a large account in bounded steps that the scheduled job finishes, and can be asked twice", async () => {
    const person = await newPerson();
    const chats = CHAT_BATCHES_PER_RUN * CHATS_PER_BATCH + 1;
    await run(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
       INSERT INTO conversations SELECT 'big-' || i, ?, 'Big', 1, 1 FROM n`,
      chats,
      person.id,
    );
    await remove(person.id);
    const left = () => countOf(`SELECT COUNT(*) AS n FROM conversations WHERE owner_principal_id = ?`, person.id);

    expect(await (await erase(person.id)).json()).toEqual({ changed: true, finished: false });
    expect(await left()).toBe(1);
    await runSchedule();
    expect(await left()).toBe(0);
    expect(await (await erase(person.id)).json()).toEqual({ changed: false, finished: true });
    expect(await countOf(`SELECT COUNT(*) AS n FROM admin_audit WHERE action = 'person.erase' AND target_id = ?`, person.id)).toBe(1);
  });

  it("says it isn't finished when deleting chats fails after the name went, and the job finishes it", async () => {
    const person = await newPerson();
    await run(`INSERT INTO conversations VALUES ('kept-by-failure', ?, 'Mine', 1, 1)`, person.id);
    await remove(person.id);
    const failing = {
      prepare: (sql: string) => {
        if (sql.includes("FROM conversations WHERE owner_principal_id = ? LIMIT")) throw new Error("D1 is busy");
        return db.prepare(sql);
      },
      batch: (statements: D1PreparedStatement[]) => db.batch(statements),
    } as unknown as Parameters<typeof erasePerson>[0];
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await erasePerson(failing, person.id, { actorId: "member-jordan", requestId: "r-fail" })).toEqual({
      outcome: { status: "changed" },
      finished: false,
    });
    expect(logged).toHaveBeenCalledWith("erase_finish_failed", "D1 is busy");
    logged.mockRestore();
    await runSchedule();
    expect(await countOf(`SELECT COUNT(*) AS n FROM conversations WHERE owner_principal_id = ?`, person.id)).toBe(0);
  });

  it("deletes what an answer that was still running wrote after the erase", async () => {
    const person = await newPerson();
    await remove(person.id);
    await erase(person.id);
    await run(`INSERT INTO conversations VALUES ('late-chat', ?, 'Late', 1, 1)`, person.id);
    await runSchedule();
    expect(await countOf(`SELECT COUNT(*) AS n FROM conversations WHERE id = 'late-chat'`)).toBe(0);
  });

  it("repeats its deletes for an hour, for a late row that no chat or request gives away", async () => {
    const person = await newPerson();
    await remove(person.id);
    await erase(person.id);
    const late = () => run(`INSERT INTO question_counts VALUES (99999999, ?, 1, 0)`, person.id);
    const left = () => countOf(`SELECT COUNT(*) AS n FROM question_counts WHERE principal_id = ?`, person.id);
    // Only this person: earlier tests' erases would fill the run.
    await run(`UPDATE auth_users SET erased_at = 1 WHERE erased_at IS NOT NULL AND id <> ?`, person.id);
    const { at } = (await db.prepare(`SELECT erased_at AS at FROM auth_users WHERE id = ?`).bind(person.id).first<{ at: number }>())!;
    await late();
    await finishErases(db, at + 59 * 60_000);
    expect(await left()).toBe(0);
    await late();
    await finishErases(db, at + 61 * 60_000);
    expect(await left()).toBe(1);
  });

  it("keeps a waiting fix that someone else's open question needs, and everyone else's chats", async () => {
    const [person, other] = [await newPerson(), await newPerson()];
    for (const { id } of [person, other]) {
      await run(`INSERT INTO document_requests (id, principal_id, question, question_normalized, created_at) VALUES (?, ?, 'Shared?', 'shared?', 1)`, `shared-${id}`, id);
    }
    await run(`INSERT INTO conversations VALUES ('other-chat', ?, 'Other', 1, 1)`, other.id);
    await run(`INSERT INTO question_fixes VALUES ('fix-shared', 'shared?', 'g', 'd', 'waiting', 'member-jordan', 1, NULL)`);
    await remove(person.id);
    await erase(person.id);
    expect(await countOf(`SELECT COUNT(*) AS n FROM question_fixes WHERE id = 'fix-shared'`)).toBe(1);
    expect(await countOf(`SELECT COUNT(*) AS n FROM document_requests WHERE question_normalized = 'shared?'`)).toBe(1);
    expect(await countOf(`SELECT COUNT(*) AS n FROM conversations WHERE id = 'other-chat'`)).toBe(1);
  });
});

describe("a question an admin put aside", () => {
  const QUESTION_ASIDE = "Parking code?";
  const listed = async () => JSON.stringify(await (await send("GET", "/admin/to-fix")).json()).includes(QUESTION_ASIDE);
  const aside = () => countOf(`SELECT COUNT(*) AS n FROM dismissed_problems WHERE problem_key = 'parking code?'`);

  it("stays aside while someone else asked it too, and goes with the last one who did", async () => {
    const people = [await newPerson(), await newPerson()];
    const at = Date.now() - 60_000;
    for (const { id } of people) {
      await seedTurn({ id: `aside-${id}`, owner: id, question: QUESTION_ASIDE, answerType: "insufficient_evidence", at });
    }
    expect(await listed()).toBe(true);
    await run(`INSERT INTO dismissed_problems VALUES ('question', 'parking code?', ?, 'member-jordan', 1)`, Date.now());
    expect(await listed()).toBe(false);

    await remove(people[0].id);
    await erase(people[0].id);
    expect(await aside()).toBe(1);
    expect(await listed()).toBe(false);

    await remove(people[1].id);
    await erase(people[1].id);
    expect(await aside()).toBe(0);
    expect(await listed()).toBe(false);
  });
});

describe("the words of settled and dismissed questions", () => {
  const DAY = 24 * 60 * 60_000;
  const NOW = Date.now();
  const fix = (question: string, table: "question_fixes" | "question_marks", days: number | null) =>
    run(
      `INSERT INTO ${table} (id, ${table === "question_marks" ? "file_id, " : ""}question_normalized, generation_id, document_id, status, created_by, created_at, settled_at)
       VALUES (?1, ${table === "question_marks" ? "'f', " : ""}?1, 'g', 'd', ?2, 'member-jordan', 1, ?3)`,
      question,
      days === null ? "waiting" : "live",
      days === null ? null : NOW - days * DAY,
    );
  const aside = (question: string, days: number, kind = "question") =>
    run(`INSERT INTO dismissed_problems VALUES (?, ?, ?, 'member-jordan', 1)`, kind, question, NOW - days * DAY);
  const kept = async () => {
    const { results } = await db
      .prepare(
        `SELECT question_normalized AS words FROM question_fixes UNION ALL SELECT question_normalized FROM question_marks
         UNION ALL SELECT problem_key FROM dismissed_problems ORDER BY 1`,
      )
      .all<{ words: string }>();
    return results.map(({ words }) => words);
  };

  beforeEach(async () => {
    for (const table of ["question_fixes", "question_marks", "dismissed_problems"]) await run(`DELETE FROM ${table}`);
  });

  it("go with no rule set, also when the person had deleted the chat themselves before the erase", async () => {
    const person = await newPerson();
    const words = "gazebo in a deleted chat?";
    await seedTurn({ id: "own-delete", owner: person.id as PersonaId, question: words, answerType: "insufficient_evidence", at: NOW - DAY });
    await fix(words, "question_fixes", 1);
    await fix(words, "question_marks", 1);
    await aside(words, 1);
    expect((await send("DELETE", "/conversations/conv-own-delete", undefined, person.cookie)).status).toBe(200);
    await remove(person.id);
    await erase(person.id);
    // Nothing leads from the person to them any more, so they go by their own age.
    await pruneQuestionWords(db, NOW + 60 * DAY);
    expect((await everything(db)).filter(({ row }) => row.includes("gazebo"))).toEqual([]);
  });

  it("go after 60 days by the scheduled job, never one that waits in a draft, and never a conflict", async () => {
    await fix("fix old", "question_fixes", 61);
    await fix("fix new", "question_fixes", 59);
    await fix("fix waiting", "question_fixes", null);
    await fix("mark old", "question_marks", 61);
    await fix("mark waiting", "question_marks", null);
    await aside("aside old", 61);
    await aside("aside new", 59);
    await aside("pair old", 61, "conflict");
    await runSchedule();
    expect(await kept()).toEqual(["aside new", "fix new", "fix waiting", "mark waiting", "pair old"]);
  });

  it("change nothing on To fix when they go", async () => {
    const toFix = async () => (await (await send("GET", "/admin/to-fix")).json()) as { items: Array<{ kind: string; wordings?: string[] }> };
    const listed = async () => (await toFix()).items.flatMap(({ wordings = [] }) => wordings);
    // Asked inside the look-back: put aside a while ago and asked since, put aside after it, or only fixed long ago.
    for (const [id, question] of [["back", "Back again?"], ["still", "Still aside?"], ["fixed", "Fixed long ago?"]]) {
      await seedTurn({ id: `words-${id}`, question, answerType: "insufficient_evidence", at: NOW - 29 * DAY });
    }
    await run(`INSERT INTO document_requests (id, principal_id, question, question_normalized, created_at) VALUES ('words-open', 'member-maya', 'Open for long?', 'open for long?', ?)`, NOW - 300 * DAY);
    await aside("back again?", 61);
    await aside("still aside?", 28);
    await aside("open for long?", 300);
    await fix("fixed long ago?", "question_fixes", 61);
    await fix("open for long?", "question_marks", 61);
    const { items: before } = await toFix();
    expect(await listed()).toEqual(expect.arrayContaining(["Back again?", "Fixed long ago?", "Open for long?"]));
    expect(await listed()).not.toContain("Still aside?");
    await pruneQuestionWords(db, NOW);
    expect(await kept()).toEqual(["still aside?"]);
    expect((await toFix()).items).toEqual(before);
  });

  it("go at most 500 a run from each table", async () => {
    const numbers = `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 501)`;
    await run(`${numbers} INSERT INTO question_fixes SELECT 'f-' || i, 'q' || i, 'g', 'd', 'live', 'member-jordan', 1, 1 FROM n`);
    await run(`${numbers} INSERT INTO question_marks SELECT 'm-' || i, 'f', 'q' || i, 'g', 'd', 'dropped', 'member-jordan', 1, 1 FROM n`);
    await run(`${numbers} INSERT INTO dismissed_problems SELECT 'question', 'q' || i, 1, 'member-jordan', 1 FROM n`);
    await pruneQuestionWords(db, NOW);
    expect(await kept()).toHaveLength(3);
    await pruneQuestionWords(db, NOW);
    expect(await kept()).toEqual([]);
  });
});

describe("sign-in attempts", () => {
  it("are deleted by the scheduled job once they no longer count, and the ones that do stay", async () => {
    const minutesAgo = (minutes: number) => Date.now() - minutes * 60_000;
    await run(`INSERT INTO auth_login_attempts VALUES ('old@brightwell.example', ?), ('new@brightwell.example', ?)`, minutesAgo(16), minutesAgo(5));
    await runSchedule();
    const { results } = await db.prepare(`SELECT email FROM auth_login_attempts WHERE email LIKE '%@brightwell.example' ORDER BY email`).all<{ email: string }>();
    expect(results).toEqual([{ email: "new@brightwell.example" }]);
  });
});

describe("a person's name in a ticket's text", () => {
  it.each([
    ["Also call Al.", { name: "Al", email: "al@brightwell.example" }, `Also call ${REMOVED_PERSON}.`],
    ["ÉLISE  Roux's laptop", { name: "Élise Roux", email: "e@brightwell.example" }, `${REMOVED_PERSON}'s laptop`],
    ["mail a.b@x.example, not a-b@x.example", { name: "A (B)", email: "a.b@x.example" }, `mail ${REMOVED_PERSON}, not a-b@x.example`],
  ])("%s", (text, person, expected) => {
    expect(withoutPerson(text, person)).toBe(expected);
  });
});
