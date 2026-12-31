import { createExecutionContext, createScheduledController, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { adminChangeSentence } from "../../../src/lib/admin-change-sentence";
import type { AdminChangesResponse } from "../../../src/lib/contracts/admin-changes";
import type { BrainConfig } from "../../../src/lib/contracts/brain-config";
import type { OwnRequestsResponse } from "../../../src/lib/contracts/document-requests";
import type { ShellResponse } from "../../../src/lib/contracts/shell";
import { deleteQuietChats, retentionCutoff } from "../../../src/lib/store/chat-retention";
import worker from "../src";
import { seedTurn } from "./admin-helpers";
import { seedPersonas, seedPrincipals, type PersonaId } from "./seed";

const db = env.OPERATIONS_DB;
const sessionEnv = { ...env, IDENTITY_MODE: "session", LOOPBACK_RUNTIME: "false", LOOPBACK_SUBJECT: "" } as typeof env;
const demoEnv = { ...sessionEnv, DEMO_MODE: "true" } as typeof env;
const NOW = Date.now();
const DAY = 24 * 60 * 60 * 1000;
let cookies: Record<PersonaId, string>;

async function send(method: string, path: string, json?: unknown, who: PersonaId = "member-jordan", workerEnv = sessionEnv) {
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new Request(`https://brain.internal${path}`, {
      method,
      headers: { cookie: cookies[who], "content-type": "application/json" },
      body: json === undefined ? undefined : JSON.stringify(json),
    }) as never,
    workerEnv,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}
const keepFor = (months: unknown, who?: PersonaId, workerEnv?: typeof env) => send("PUT", "/admin/chat-retention", { months }, who, workerEnv);
const chatIds = async () =>
  (await db.prepare(`SELECT id FROM conversations ORDER BY id`).all<{ id: string }>()).results.map(({ id }) => id);

beforeAll(async () => {
  await seedPrincipals();
  cookies = await seedPersonas();
});

beforeEach(async () => {
  for (const table of ["chat_file_quotes", "chat_files", "message_feedback", "document_requests", "evidence_snapshots", "approvals", "agent_runs", "messages", "conversations", "chat_retention", "question_fixes", "question_marks", "dismissed_problems"]) {
    await db.prepare(`DELETE FROM ${table}`).run();
  }
});

describe("the day a chat's time is up", () => {
  it.each([
    ["2026-12-31T10:00:00Z", 3, "2026-09-30T10:00:00Z"],
    ["2027-05-31T10:00:00Z", 3, "2027-02-28T10:00:00Z"],
    ["2027-01-15T00:00:00Z", 12, "2026-01-15T00:00:00Z"],
    ["2028-02-29T00:00:00Z", 12, "2027-02-28T00:00:00Z"],
  ])("%s less %i months is %s", (now, months, expected) => {
    expect(new Date(retentionCutoff(Date.parse(now), months)).toISOString()).toBe(new Date(expected).toISOString());
  });
});

describe("how long chats are kept", () => {
  it("deletes nothing until an admin picks a time", async () => {
    await seedTurn({ id: "ancient", question: "Old?", at: NOW - 2000 * DAY });
    await worker.scheduled(createScheduledController(), sessionEnv);
    expect(await chatIds()).toEqual(["conv-ancient"]);
    expect(((await (await send("GET", "/shell", undefined, "member-maya")).json()) as ShellResponse).keepChats).toBeNull();
  });

  it("says how many chats each choice would delete, then the job deletes those and what's in them", async () => {
    await seedTurn({ id: "old", question: "Old?", at: NOW - 200 * DAY, evidenceDocuments: ["d"], approval: "expired" });
    await seedTurn({ id: "older", owner: "member-priya", question: "Older?", at: NOW - 400 * DAY });
    await seedTurn({ id: "new", question: "New?", at: NOW - 10 * DAY });
    await db.batch([
      db.prepare(`INSERT INTO message_feedback (message_id, principal_id, value, created_at) VALUES ('old', 'member-maya', 'up', 1)`),
      db.prepare(`INSERT INTO document_requests (id, principal_id, message_id, question_normalized, created_at) VALUES ('dr-old', 'member-maya', 'old', 'old?', ?)`).bind(NOW - 100 * DAY),
      db.prepare(`INSERT INTO chat_files (id, owner_principal_id, conversation_id, request_id, file_name, byte_size, state, text, created_at, expires_at) VALUES ('cf-old', 'member-maya', 'conv-old', 'r', 'a.pdf', 1, 'ready', 'words', 1, ?)`).bind(NOW + DAY),
    ]);
    const config = (await (await send("GET", "/config")).json()) as BrainConfig;
    expect(config.chats).toEqual({ months: null, wouldDelete: { 12: { chats: 1, requests: 0 }, 6: { chats: 2, requests: 0 }, 3: { chats: 2, requests: 1 } } });

    expect((await keepFor(6)).status).toBe(200);
    expect(await chatIds()).toHaveLength(3);
    await worker.scheduled(createScheduledController(), sessionEnv);
    expect(await chatIds()).toEqual(["conv-new"]);
    for (const table of ["message_feedback", "evidence_snapshots", "approvals", "agent_runs", "chat_files"]) {
      expect((await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())?.n, table).toBe(0);
    }
    // It's younger than its chat: it stays until its own time is up.
    expect(await db.prepare(`SELECT message_id FROM document_requests WHERE id = 'dr-old'`).first()).toEqual({ message_id: null });
    expect(((await (await send("GET", "/shell", undefined, "member-maya")).json()) as ShellResponse).keepChats).toBe(6);
  });

  it("deletes a request once it's as old as the rule, from when it was asked or got its outcome, whatever its chat", async () => {
    await seedTurn({ id: "live", question: "Parking abroad?", answerType: "insufficient_evidence", at: NOW - 200 * DAY });
    await db.prepare(`UPDATE conversations SET updated_at = ?`).bind(NOW).run();
    const request = (id: string, question: string, asked: number, status = "open", resolved: number | null = null, message: string | null = null) =>
      db
        .prepare(`INSERT INTO document_requests (id, principal_id, message_id, question, question_normalized, created_at, status, resolved_at) VALUES (?, 'member-maya', ?, ?, ?, ?, ?, ?)`)
        .bind(id, message, question, question.toLowerCase(), NOW - asked * DAY, status, resolved === null ? null : NOW - resolved * DAY);
    await db.batch([
      request("open-old", "Parking abroad?", 200, "open", null, "live"),
      request("open-new", "Open new?", 80),
      request("answered-old", "Answered old?", 300, "answered", 100),
      request("answered-new", "Answered new?", 300, "answered", 80),
      request("declined-old", "Declined old?", 300, "declined", 100),
    ]);
    const maya = async (path: string) => (await send("GET", path, undefined, "member-maya")).json();
    const listed = async () => ((await maya("/document-requests")) as OwnRequestsResponse).requests.map(({ id }) => id).sort();
    const toFix = async () => JSON.stringify(await (await send("GET", "/admin/to-fix")).json());

    await worker.scheduled(createScheduledController(), sessionEnv);
    expect(await listed()).toHaveLength(5);
    expect(await toFix()).toContain("Parking abroad?");

    await keepFor(3);
    await worker.scheduled(createScheduledController(), sessionEnv);
    expect(await listed()).toEqual(["answered-new", "open-new"]);
    expect(await toFix()).toContain("Open new?");
    expect(await toFix()).not.toContain("Parking abroad?");
    // The chat goes on, and its refusal offers the request again.
    const chat = (await maya("/conversations/conv-live")) as { turns: Array<{ documentRequested: boolean; requestOutcome?: unknown }> };
    expect(chat.turns).toHaveLength(1);
    expect(chat.turns[0].documentRequested).toBe(false);
    expect(chat.turns[0].requestOutcome).toBeUndefined();
  });

  const settled = (id: string, table: "question_fixes" | "question_marks", days: number | null) =>
    db
      .prepare(
        `INSERT INTO ${table} (id, ${table === "question_marks" ? "file_id, " : ""}question_normalized, generation_id, document_id, status, created_by, created_at, settled_at)
         VALUES (?1, ${table === "question_marks" ? "'f', " : ""}?1, 'g', 'd', ?2, 'member-jordan', 1, ?3)`,
      )
      .bind(id, days === null ? "waiting" : "live", days === null ? null : NOW - days * DAY);
  const dismissed = (kind: "question" | "conflict", key: string, days: number) =>
    db.prepare(`INSERT INTO dismissed_problems VALUES (?, ?, ?, 'member-jordan', ?)`).bind(kind, key, NOW - days * DAY, NOW);
  const idsIn = async (table: string, id = "id") =>
    (await db.prepare(`SELECT ${id} AS id FROM ${table} ORDER BY 1`).all<{ id: string }>()).results.map((row) => row.id);

  it("deletes the words To fix kept of settled and dismissed questions by the same rule, never a fix that waits", async () => {
    await db.batch([
      settled("fix-old", "question_fixes", 100),
      settled("fix-new", "question_fixes", 80),
      settled("fix-waiting", "question_fixes", null),
      settled("mark-old", "question_marks", 100),
      settled("mark-waiting", "question_marks", null),
      dismissed("question", "aside-old", 100),
      dismissed("question", "aside-new", 80),
      dismissed("conflict", "pair-old", 100),
    ]);
    await deleteQuietChats(db, NOW);
    expect(await idsIn("question_fixes")).toHaveLength(3);
    await keepFor(3);
    await deleteQuietChats(db, NOW);
    expect(await idsIn("question_fixes")).toEqual(["fix-new", "fix-waiting"]);
    expect(await idsIn("question_marks")).toEqual(["mark-waiting"]);
    expect(await idsIn("dismissed_problems", "problem_key")).toEqual(["aside-new", "pair-old"]);
  });

  it.each(["question_fixes", "question_marks"] as const)("keeps an open request while a fix in %s waits, in the count too, and lets it go once that's settled", async (table) => {
    const old = NOW - 200 * DAY;
    await db.batch([
      settled("waits?", table, null),
      db.prepare(`INSERT INTO document_requests (id, principal_id, question_normalized, created_at) VALUES ('dr-waits', 'member-maya', 'waits?', ?1), ('dr-not', 'member-maya', 'not?', ?1)`).bind(old),
    ]);
    const config = (await (await send("GET", "/config")).json()) as BrainConfig;
    expect(config.chats?.wouldDelete[3]).toEqual({ chats: 0, requests: 1 });
    await keepFor(3);
    await deleteQuietChats(db, NOW);
    expect(await idsIn("document_requests")).toEqual(["dr-waits"]);
    // Dropped with its draft: nobody was told anything, and nothing is on its way any more.
    await db.prepare(`UPDATE ${table} SET status = 'dropped', settled_at = ?`).bind(NOW).run();
    await deleteQuietChats(db, NOW);
    expect(await idsIn("document_requests")).toEqual([]);
  });

  it("counts an open request from when it was last asked, in the Library or in a chat", async () => {
    await seedTurn({ id: "refused", question: "Asked in a chat?", answerType: "insufficient_evidence", at: NOW - DAY });
    await db.batch(
      ["asked in the library?", "asked in a chat?", "asked once?"].map((question, at) =>
        db.prepare(`INSERT INTO document_requests (id, principal_id, question_normalized, created_at) VALUES (?, 'member-maya', ?, ?)`).bind(`dr-${at}`, question, NOW - 200 * DAY),
      ),
    );
    expect((await send("POST", "/document-requests", { question: "Asked in the Library?" }, "member-maya")).status).toBe(200);
    expect((await send("POST", "/messages/refused/request-document", {}, "member-maya")).status).toBe(200);
    await keepFor(3);
    await deleteQuietChats(db, NOW);
    // The same requests: an admin's open page can still resolve them.
    expect(await idsIn("document_requests")).toEqual(["dr-0", "dr-1"]);
  });

  it("deletes at most 500 of each a run, and none once an admin picked a longer time", async () => {
    const numbers = `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 501)`;
    const old = NOW - 200 * DAY;
    const tables = ["document_requests", "question_fixes", "question_marks", "dismissed_problems"];
    await db.batch([
      db.prepare(`${numbers} INSERT INTO document_requests (id, principal_id, question_normalized, created_at) SELECT 'r-' || i, 'member-maya', 'q' || i, ? FROM n`).bind(old),
      db.prepare(`${numbers} INSERT INTO question_fixes SELECT 'f-' || i, 'q' || i, 'g', 'd', 'live', 'member-jordan', 1, ? FROM n`).bind(old),
      db.prepare(`${numbers} INSERT INTO question_marks SELECT 'm-' || i, 'f', 'q' || i, 'g', 'd', 'dropped', 'member-jordan', 1, ? FROM n`).bind(old),
      db.prepare(`${numbers} INSERT INTO dismissed_problems SELECT 'question', 'q' || i, ?, 'member-jordan', 1 FROM n`).bind(old),
    ]);
    const left = () =>
      Promise.all(tables.map(async (table) => (await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())!.n));
    await keepFor(3);
    // The rule changes after the job read it.
    const interrupted = {
      prepare: (sql: string) => db.prepare(sql),
      batch: async (statements: D1PreparedStatement[]) => {
        await db.prepare(`UPDATE chat_retention SET months = 12`).run();
        return db.batch(statements);
      },
    } as unknown as Parameters<typeof deleteQuietChats>[0];
    await deleteQuietChats(interrupted, NOW);
    expect(await left()).toEqual([501, 501, 501, 501]);
    await keepFor(3);
    await deleteQuietChats(db, NOW);
    expect(await left()).toEqual([1, 1, 1, 1]);
    await deleteQuietChats(db, NOW);
    expect(await left()).toEqual([0, 0, 0, 0]);
  });

  it("keeps a chat with a new message, even one that hasn't moved the chat yet", async () => {
    await seedTurn({ id: "retried", question: "Old?", at: NOW - 200 * DAY });
    await db.prepare(`INSERT INTO messages (id, conversation_id, role, content, status, created_at, updated_at) VALUES ('retry', 'conv-retried', 'assistant', '', 'pending', ?1, ?1)`).bind(NOW).run();
    await keepFor(3);
    expect(await deleteQuietChats(db, NOW)).toBe(0);
    expect(await chatIds()).toEqual(["conv-retried"]);
  });

  it.each([
    ["a message arrives", () => db.prepare(`INSERT INTO messages (id, conversation_id, role, content, status, created_at, updated_at) VALUES ('just-now', 'conv-old', 'user', 'Still here', 'completed', ?1, ?1)`).bind(NOW).run()],
    ["an admin picks a longer time", () => db.prepare(`UPDATE chat_retention SET months = 12`).run()],
    ["an admin picks until deleted", () => db.prepare(`UPDATE chat_retention SET months = NULL`).run()],
  ] as const)("keeps a chat it had already picked when %s before the delete", async (_what, meanwhile) => {
    await seedTurn({ id: "old", question: "Old?", at: NOW - 200 * DAY });
    await keepFor(3);
    let batches = 0;
    const interrupted = {
      prepare: (sql: string) => db.prepare(sql),
      batch: async (statements: D1PreparedStatement[]) => {
        batches += 1;
        // The first batch is the requests' and To fix's, the second is the chat's.
        if (batches === 2) await meanwhile();
        return db.batch(statements);
      },
    } as unknown as Parameters<typeof deleteQuietChats>[0];
    await deleteQuietChats(interrupted, NOW);
    expect(batches).toBeGreaterThan(1);
    expect(await chatIds()).toEqual(["conv-old"]);
    expect((await db.prepare(`SELECT COUNT(*) AS n FROM messages WHERE id IN ('old', 'old-q')`).first<{ n: number }>())?.n).toBe(2);
  });

  it("puts each change in Activity once, and going back to until deleted stops the job", async () => {
    await seedTurn({ id: "old", question: "Old?", at: NOW - 200 * DAY });
    await keepFor(3);
    await keepFor(3);
    await keepFor(null);
    await worker.scheduled(createScheduledController(), sessionEnv);
    expect(await chatIds()).toEqual(["conv-old"]);
    const { changes } = (await (await send("GET", "/admin/changes?kind=settings")).json()) as AdminChangesResponse;
    expect(changes.slice(0, 2).map(adminChangeSentence)).toEqual([
      "Jordan Ellis set chats to be kept until someone deletes them",
      "Jordan Ellis set chats to be deleted 3 months after their last message",
    ]);
  });

  it("refuses a member, the demo and any other time", async () => {
    expect((await keepFor(3, "member-maya")).status).toBe(403);
    expect((await keepFor(3, undefined, demoEnv)).status).toBe(403);
    for (const months of [1, 0, "3", undefined]) {
      expect((await keepFor(months)).status).toBe(400);
    }
    expect(((await (await send("GET", "/config", undefined, undefined, demoEnv)).json()) as BrainConfig).chats).toBeNull();
    expect((await db.prepare(`SELECT COUNT(*) AS n FROM chat_retention`).first<{ n: number }>())?.n).toBe(0);
  });
});
