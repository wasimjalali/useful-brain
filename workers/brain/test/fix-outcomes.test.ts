import { env } from "cloudflare:workers";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { OwnRequestsResponse } from "../../../src/lib/contracts/document-requests";
import type { ShellResponse } from "../../../src/lib/contracts/shell";
import type { RecentChangesResponse, ToFixQuestion, ToFixResponse } from "../../../src/lib/contracts/to-fix";
import { EMBEDDING_MODEL } from "../../../src/lib/embeddings/instructions";
import { draftRevision } from "../../../src/lib/store/drafts";
import { settleQuestionFixes } from "../../../src/lib/store/settle-fixes";
import { recordQuestionFix } from "../../../src/lib/store/to-fix";
import { runSourcesMaintenance } from "../src/routes/admin-sources";
import { personaCookies, seedTurn } from "./admin-helpers";
import { call, sessionEnv } from "./chat-helpers";
import { seedCorpus, type PersonaId } from "./seed";

const QUESTION = "Can contractors take parental leave?";
const HOUR = 3_600_000;
let cookies: Record<PersonaId, string>;
let admin: string;
let activeId: string;
let drafts = 0;

const corpus = (sql: string, ...values: unknown[]) => env.CORPUS_DB.prepare(sql).bind(...values);
const useLiveLibrary = () =>
  env.CORPUS_DB.batch([
    corpus("UPDATE corpus_state SET active_generation_id = ? WHERE singleton = 1", activeId),
    corpus("UPDATE corpus_generations SET state = CASE id WHEN ? THEN 'active' ELSE 'archived' END WHERE state IN ('active', 'archived')", activeId),
    corpus("UPDATE drafts SET closed_at = 1, purged_at = 1"),
  ]);

beforeAll(async () => {
  cookies = await personaCookies();
  admin = cookies["member-jordan"];
  activeId = (await seedCorpus()).generationId;
});
afterAll(useLiveLibrary);
beforeEach(async () => {
  await env.OPERATIONS_DB.batch(
    ["document_requests", "admin_audit", "message_feedback", "evidence_snapshots", "question_fixes", "question_marks", "dismissed_problems", "messages", "conversations"].map(
      (table) => env.OPERATIONS_DB.prepare(`DELETE FROM ${table}`),
    ),
  );
  await useLiveLibrary();
});

let turns = 0;
async function refuse(owner: PersonaId, question = QUESTION, at = Date.now() - HOUR): Promise<string> {
  turns += 1;
  await seedTurn({ id: `fo-${turns}`, owner, question, at, answerType: "insufficient_evidence" });
  return `fo-${turns}`;
}
async function own(person: PersonaId) {
  return ((await (await call("/document-requests", cookies[person])).json()) as OwnRequestsResponse).requests;
}
const unseen = async (person: PersonaId) =>
  ((await (await call("/shell", cookies[person])).json()) as ShellResponse).unseenOutcomeAt;
const question = async () =>
  ((await (await call("/admin/to-fix", admin)).json()) as ToFixResponse).items.find((item): item is ToFixQuestion => item.kind === "question");
const fixStatus = async () =>
  (await env.OPERATIONS_DB.prepare("SELECT status FROM question_fixes UNION ALL SELECT status FROM question_marks").first<{ status: string }>())!.status;
const action = async (path: string) => {
  const revision = await draftRevision(env.CORPUS_DB as never, path.split("/")[3]);
  const response = await call(path, admin, { json: { revision } });
  expect(response.status, await response.clone().text()).toBe(200);
};

/** A draft that passed its checks, holding one document that answers QUESTION for these departments. */
async function draftWithFix(departments: string[], stage: "ready" | "failed" | "parsing" = "ready"): Promise<string> {
  const id = await draftWith(departments, stage);
  await recordQuestionFix(env.OPERATIONS_DB as never, {
    id: `uf-fo-${drafts}`, question: QUESTION, generationId: id, documentId: `upl-fo-${drafts}`, createdBy: "member-jordan", now: Date.now() - 1000,
  });
  return id;
}

/** The same, with nothing tying the document to a question, like one that was synced. */
async function draftWith(departments: string[], stage: "ready" | "failed" | "parsing" = "ready"): Promise<string> {
  drafts += 1;
  const [id, now] = [`g-fo-${drafts}`, Date.now() - 1000];
  const file = `uf-fo-${drafts}`;
  const scope = departments.length > 0 ? "department" : "public";
  await env.CORPUS_DB.batch([
    corpus("INSERT INTO corpus_generations (id, state, embedding_model, created_at, updated_at) VALUES (?, 'ready', ?, ?, ?)", id, EMBEDDING_MODEL, now, now),
    corpus("INSERT INTO drafts (generation_id, kind, created_by, created_at) VALUES (?, 'upload', 'member-jordan', ?)", id, now),
    corpus(
      `INSERT INTO upload_batches (id, generation_id, idempotency_key, access_scope, allowed_roles, allowed_departments, created_by, created_at)
       VALUES (?, ?, ?, ?, '[]', ?, 'member-jordan', ?)`,
      `ub-fo-${drafts}`, id, `key-fo-${drafts}`, scope, JSON.stringify(departments), now,
    ),
    corpus(
      `INSERT INTO upload_files (id, batch_id, file_name, byte_size, document_id, stage, error_code, created_at, updated_at)
       VALUES (?, ?, 'contractor-leave.md', 10, ?, ?, ?, ?, ?)`,
      file, `ub-fo-${drafts}`, `upl-fo-${drafts}`, stage, stage === "failed" ? "PARSE_FAILED" : null, now, now,
    ),
    ...(stage === "ready"
      ? [corpus(
          `INSERT INTO document_catalog (document_id, generation_id, title, access_scope, allowed_departments, chunk_count, file_name, updated_at)
           VALUES (?, ?, 'SECRET TITLE', ?, ?, 1, 'contractor-leave.md', ?)`,
          `upl-fo-${drafts}`, id, scope, JSON.stringify(departments), now,
        ),
        corpus("INSERT INTO document_bodies (document_id, generation_id, body) VALUES (?, ?, 'Contractors can.')", `upl-fo-${drafts}`, id),
        corpus(
          `INSERT INTO chunks (chunk_id, document_id, document_version_id, generation_id, heading, chunk_index, content, start_offset, end_offset,
             content_digest, vector_id, acl_group, access_scope, allowed_departments, created_at)
           VALUES (?, ?, 'dv', ?, 'Leave', 0, 'Contractors can.', 0, 16, 'cd', ?, '0123456789abcdef0123456789abcdef', ?, ?, ?)`,
          `c-fo-${drafts}`, `upl-fo-${drafts}`, id, `v-fo-${drafts}`, scope, JSON.stringify(departments), now,
        )]
      : []),
    corpus("INSERT INTO draft_checks (generation_id, status, reconciled, acl_leaks, started_at) VALUES (?, 'passed', 1, 0, 1)", id),
  ]);
  return id;
}

/** A fix for everyone that went live a second ago, with nobody told yet. */
async function liveFix(): Promise<void> {
  const draft = await draftWithFix([]);
  await env.CORPUS_DB.batch([
    corpus("UPDATE corpus_generations SET state = 'active', promoted_at = ? WHERE id = ?", Date.now() - 1000, draft),
    corpus("UPDATE corpus_state SET active_generation_id = ? WHERE singleton = 1", draft),
  ]);
}

/** The database, with `land` run just before people are told, the first `times` times. */
const landing = (land: () => Promise<unknown>, times: number) => ({
  prepare: (sql: string) => env.OPERATIONS_DB.prepare(sql),
  batch: async (statements: D1PreparedStatement[]) => {
    if (times > 0) {
      times -= 1;
      await land();
    }
    return env.OPERATIONS_DB.batch(statements);
  },
});

describe("when a fix goes live", () => {
  it("tells whoever asked and can read it, in their own words, and leaves the rest to the admin", async () => {
    await refuse("member-maya", "Can CONTRACTORS take parental leave?");
    await refuse("member-priya");
    const draft = await draftWithFix(["engineering"]);
    expect(await question()).toMatchObject({ people: 2, waiting: true });
    await action(`/admin/drafts/${draft}/promote`);

    const [request, ...others] = await own("member-maya");
    expect(others).toEqual([]);
    expect(request).toMatchObject({ question: "Can CONTRACTORS take parental leave?", status: "answered", unseen: true });
    expect(JSON.stringify(request)).not.toMatch(/SECRET TITLE|contractor-leave/);
    expect(await unseen("member-maya")).not.toBeNull();
    // Priya can't read it, so nothing says there's something she can't see, and her question is open again.
    expect(await own("member-priya")).toEqual([]);
    expect(await question()).toMatchObject({ people: 1, waiting: false });

    // Promoting again changes nothing, and what was seen stays seen.
    await call("/document-requests/seen", cookies["member-maya"], { json: { through: request.resolvedAt } });
    await action(`/admin/drafts/${draft}/promote`);
    expect(await own("member-maya")).toEqual([{ ...request, unseen: false }]);
  });

  it("answers an open request in place, and tells who voted the answer down", async () => {
    await call("/document-requests", cookies["member-maya"], { json: { question: QUESTION } });
    const [before] = await own("member-maya");
    turns += 1;
    await seedTurn({ id: `fo-${turns}`, owner: "member-priya", question: QUESTION, at: Date.now() - HOUR });
    await env.OPERATIONS_DB.prepare(
      "INSERT INTO message_feedback (message_id, principal_id, value, reason, created_at) VALUES (?, 'member-priya', 'down', 'wrong', ?)",
    ).bind(`fo-${turns}`, Date.now() - HOUR).run();
    await action(`/admin/drafts/${await draftWithFix([])}/promote`);
    expect(await own("member-maya")).toMatchObject([{ id: before.id, status: "answered", unseen: true }]);
    expect(await own("member-priya")).toMatchObject([{ question: QUESTION, status: "answered", unseen: true }]);
    expect(await question()).toBeUndefined();
  });

  it("replaces an older outcome, but not one given since the person asked", async () => {
    const outcome = (person: PersonaId, at: number) =>
      env.OPERATIONS_DB.prepare(
        `INSERT INTO document_requests (id, principal_id, question, question_normalized, created_at, status, resolved_at, seen_at)
         VALUES (?, ?, ?, ?, 1, 'declined', ?, ?)`,
      ).bind(`dr-${person}`, person, QUESTION, QUESTION.toLowerCase(), at, at).run();
    await refuse("member-maya");
    await outcome("member-maya", Date.now() - 2 * HOUR);
    await refuse("member-priya");
    await outcome("member-priya", Date.now() - 1000);
    await action(`/admin/drafts/${await draftWithFix([])}/promote`);
    expect(await own("member-maya")).toMatchObject([{ status: "answered", unseen: true }]);
    expect(await own("member-priya")).toMatchObject([{ id: "dr-member-priya", status: "declined", unseen: false }]);
  });

  it("doesn't tell someone who asked again after it went live and still got no answer", async () => {
    await refuse("member-maya");
    // Priya had sent a request too: it stays open for the admin.
    await refuse("member-priya");
    await call("/document-requests", cookies["member-priya"], { json: { question: QUESTION } });
    await env.OPERATIONS_DB.prepare("UPDATE document_requests SET created_at = ?").bind(Date.now() - HOUR).run();
    await liveFix();
    await refuse("member-maya", QUESTION, Date.now());
    await refuse("member-priya", QUESTION, Date.now());
    // Her newest event is a late vote on another old answer. The refusal behind it still counts.
    turns += 1;
    await seedTurn({ id: `fo-${turns}`, owner: "member-priya", question: QUESTION, at: Date.now() - 2 * HOUR });
    await env.OPERATIONS_DB.prepare(
      "INSERT INTO message_feedback (message_id, principal_id, value, reason, created_at) VALUES (?, 'member-priya', 'down', 'wrong', ?)",
    ).bind(`fo-${turns}`, Date.now() + 1).run();
    await settleQuestionFixes(env.OPERATIONS_DB as never, env.CORPUS_DB as never, Date.now() + 1);
    expect(await own("member-maya")).toEqual([]);
    expect(await own("member-priya")).toMatchObject([{ status: "open" }]);
    expect(await fixStatus()).toBe("live");
    expect(await question()).toMatchObject({ people: 2, waiting: false });
  });
});

describe("someone who asked about a file of their own", () => {
  const withFile = (turn: string, file = "cf-1") =>
    env.OPERATIONS_DB.prepare("UPDATE messages SET chat_file_id = ? WHERE id = ?").bind(file, `${turn}-q`).run();
  const settle = () => settleQuestionFixes(env.OPERATIONS_DB as never, env.CORPUS_DB as never, Date.now() + 1);

  it("isn't told by a fix for the same words, unless they sent a request or asked without it too", async () => {
    await withFile(await refuse("member-maya"));
    await withFile(await refuse("member-priya"), "cf-2");
    await call("/document-requests", cookies["member-priya"], { json: { question: QUESTION } });
    await env.OPERATIONS_DB.prepare("UPDATE document_requests SET created_at = ?").bind(Date.now() - HOUR).run();
    await refuse("member-jordan");
    await withFile(await refuse("member-jordan", QUESTION, Date.now() - HOUR / 2), "cf-3");
    await liveFix();
    await settle();
    expect(await own("member-maya")).toEqual([]);
    expect(await own("member-priya")).toMatchObject([{ status: "answered" }]);
    expect(await own("member-jordan")).toMatchObject([{ status: "answered" }]);
    expect(await question()).toMatchObject({ people: 1, withFile: 1 });
  });

  it.each([["without the file", false], ["with it", true]])("isn't told after only a part came %s", async (_how, beside) => {
    await refuse("member-maya", QUESTION, Date.now() - 2 * HOUR);
    await withFile(await refuse("member-maya"));
    await liveFix();
    turns += 1;
    await seedTurn({ id: `fo-${turns}`, owner: "member-maya", question: QUESTION, at: Date.now() });
    if (beside) await withFile(`fo-${turns}`);
    await env.OPERATIONS_DB.prepare("UPDATE messages SET structured_paragraphs_json = ? WHERE id = ? AND role = 'assistant'")
      .bind(JSON.stringify([{ text: "Missing.", citations: [], kind: "missing_part" }]), `fo-${turns}`).run();
    await settle();
    expect(await own("member-maya")).toEqual([]);
  });
});

it("leaves out someone refused again while others are being told, however they spelled the question", async () => {
  await refuse("member-maya");
  await refuse("member-priya");
  await refuse("member-jordan");
  await call("/document-requests", cookies["member-priya"], { json: { question: QUESTION } });
  await env.OPERATIONS_DB.prepare("UPDATE document_requests SET created_at = ?").bind(Date.now() - HOUR).run();
  await liveFix();
  const racing = landing(async () => {
    // Two spaces, and a full-width question mark: the same question, but not to SQLite's lower and trim.
    await refuse("member-maya", "Can  contractors take parental leave?", Date.now());
    await refuse("member-priya", "CAN CONTRACTORS TAKE PARENTAL LEAVE\uff1f", Date.now());
    // Another question: it's read again, and Jordan is still told.
    await refuse("member-jordan", "Where is the lunch menu?", Date.now());
  }, 1);
  await settleQuestionFixes(racing as never, env.CORPUS_DB as never, Date.now() + 1);
  expect(await own("member-maya")).toEqual([]);
  expect(await own("member-priya")).toMatchObject([{ status: "open" }]);
  expect(await own("member-jordan")).toMatchObject([{ question: QUESTION, status: "answered" }]);
  expect(await fixStatus()).toBe("live");
});

it("leaves out someone who votes down an answer they got since it went live, while others are being told", async () => {
  await refuse("member-maya");
  await refuse("member-priya");
  await liveFix();
  // Maya asked again and got an answer from the live fix. Her vote lands after the questions were read.
  await seedTurn({ id: "fo-voted", owner: "member-maya", question: QUESTION, at: Date.now() });
  const racing = landing(
    () =>
      env.OPERATIONS_DB.prepare(
        "INSERT INTO message_feedback (message_id, principal_id, value, reason, created_at) VALUES ('fo-voted', 'member-maya', 'down', 'wrong', ?)",
      ).bind(Date.now()).run(),
    1,
  );
  // An open request keeps her among the people to tell, though her refusal has an answer after it.
  await call("/document-requests", cookies["member-maya"], { json: { question: QUESTION } });
  await env.OPERATIONS_DB.prepare("UPDATE document_requests SET created_at = ?").bind(Date.now() - HOUR).run();
  await settleQuestionFixes(racing as never, env.CORPUS_DB as never, Date.now() + 1);
  expect(await own("member-maya")).toMatchObject([{ status: "open" }]);
  expect(await own("member-priya")).toMatchObject([{ question: QUESTION, status: "answered" }]);
  expect(await fixStatus()).toBe("live");
  expect(await question()).toMatchObject({ people: 1, votes: [{ reason: "wrong", people: 1 }] });
});

describe("someone who asked again since it went live and only got a part", () => {
  const partly = async (owner: PersonaId, at = Date.now()) => {
    turns += 1;
    await seedTurn({ id: `fo-${turns}`, owner, question: QUESTION, at });
    await env.OPERATIONS_DB.prepare("UPDATE messages SET structured_paragraphs_json = ? WHERE id = ?")
      .bind(JSON.stringify([{ text: "Found.", citations: ["[1]"] }, { text: "Missing.", citations: [], kind: "missing_part" }]), `fo-${turns}`)
      .run();
  };
  const settle = (db: unknown) => settleQuestionFixes(db as never, env.CORPUS_DB as never, Date.now() + 1);

  it("isn't told it's answered, whether they were refused before or only sent a request", async () => {
    await refuse("member-maya");
    await call("/document-requests", cookies["member-priya"], { json: { question: QUESTION } });
    await env.OPERATIONS_DB.prepare("UPDATE document_requests SET created_at = ?").bind(Date.now() - HOUR).run();
    await refuse("member-jordan");
    await liveFix();
    await partly("member-maya");
    await partly("member-priya");
    await settle(env.OPERATIONS_DB);
    expect(await own("member-maya")).toEqual([]);
    expect(await own("member-priya")).toMatchObject([{ status: "open" }]);
    expect(await own("member-jordan")).toMatchObject([{ status: "answered" }]);
    expect(await question()).toMatchObject({ people: 2 });
  });

  it("is told once a whole answer came after the part, and not when the part came last", async () => {
    const wholly = async (owner: PersonaId, at: number) => {
      turns += 1;
      await seedTurn({ id: `fo-${turns}`, owner, question: QUESTION, at });
    };
    for (const person of ["member-maya", "member-priya"] as const) {
      await call("/document-requests", cookies[person], { json: { question: QUESTION } });
    }
    await env.OPERATIONS_DB.prepare("UPDATE document_requests SET created_at = ?").bind(Date.now() - HOUR).run();
    await liveFix();
    const now = Date.now();
    await partly("member-maya", now - 100);
    await wholly("member-maya", now);
    await wholly("member-priya", now - 100);
    await partly("member-priya", now);
    await settle(env.OPERATIONS_DB);
    expect(await own("member-maya")).toMatchObject([{ status: "answered" }]);
    expect(await own("member-priya")).toMatchObject([{ status: "open" }]);
  });

  it("isn't told either when that lands while others are being told", async () => {
    await refuse("member-maya");
    await refuse("member-jordan");
    await liveFix();
    await settle(landing(() => partly("member-maya"), 1));
    expect(await own("member-maya")).toEqual([]);
    expect(await own("member-jordan")).toMatchObject([{ status: "answered" }]);
  });
});

it("tells nobody while refusals keep landing on someone it would tell, and the next pass finishes", async () => {
  await refuse("member-maya");
  await liveFix();
  const racing = landing(() => refuse("member-maya", "Where is the lunch menu?", Date.now()), Infinity);
  await settleQuestionFixes(racing as never, env.CORPUS_DB as never, Date.now() + 1);
  expect(await own("member-maya")).toEqual([]);
  expect(await fixStatus()).toBe("waiting");
  await settleQuestionFixes(env.OPERATIONS_DB as never, env.CORPUS_DB as never, Date.now() + 1);
  expect(await own("member-maya")).toMatchObject([{ question: QUESTION, status: "answered" }]);
  expect(await fixStatus()).toBe("live");
});

describe("when a fix never goes live", () => {
  it("tells nobody about a discarded draft, and the question needs a fix again", async () => {
    await refuse("member-maya");
    await action(`/admin/drafts/${await draftWithFix([])}/discard`);
    expect(await own("member-maya")).toEqual([]);
    expect(await fixStatus()).toBe("dropped");
    expect(await question()).toMatchObject({ waiting: false });
  });

  it("drops a file that failed while its draft is still open, and leaves one still being read alone", async () => {
    await refuse("member-maya");
    await draftWithFix([], "parsing");
    await runSourcesMaintenance(sessionEnv as never);
    expect(await fixStatus()).toBe("waiting");
    await corpus("UPDATE upload_files SET stage = 'failed', error_code = 'NOT_RECEIVED' WHERE id = ?", `uf-fo-${drafts}`).run();
    await runSourcesMaintenance(sessionEnv as never);
    expect(await fixStatus()).toBe("dropped");
    expect(await own("member-maya")).toEqual([]);
  });

  it("tells nobody when the rest of the draft went live without it", async () => {
    await refuse("member-maya");
    await action(`/admin/drafts/${await draftWithFix([], "failed")}/promote`);
    expect(await own("member-maya")).toEqual([]);
    expect(await fixStatus()).toBe("dropped");
  });
});

describe("a question marked as fixed by a document that changed elsewhere", () => {
  const changesFor = (text = QUESTION, cookie = admin) => call("/admin/to-fix/changes", cookie, { json: { question: text } });
  const changes = async () => (await (await changesFor()).json()) as RecentChangesResponse;
  const mark = (fileId = `uf-fo-${drafts}`, text = QUESTION, cookie = admin) =>
    call("/admin/to-fix/fixed", cookie, { json: { question: text, fileId } });
  const promote = (draft: string) => action(`/admin/drafts/${draft}/promote`);
  const audits = async () =>
    (await env.OPERATIONS_DB.prepare("SELECT admin_principal_id AS admin FROM admin_audit WHERE action = 'question.fixed'").all()).results;

  it("offers what the draft holds, waits for it, then tells whoever asked and can read it", async () => {
    await refuse("member-maya");
    await refuse("member-priya");
    const draft = await draftWith(["engineering", "operations"]);
    expect(await changes()).toEqual({
      people: 2,
      changes: [
        { fileId: `uf-fo-${drafts}`, documentId: `upl-fo-${drafts}`, title: "SECRET TITLE", fileName: "contractor-leave.md", liveAt: null, readable: 1 },
      ],
    });
    expect(await (await mark()).json()).toEqual({ ok: true, live: false });
    expect(await question()).toMatchObject({ waiting: true });
    expect(await own("member-maya")).toEqual([]);
    expect(await audits()).toEqual([{ admin: "member-jordan" }]);

    await promote(draft);
    const [told] = await own("member-maya");
    expect(told).toMatchObject({ status: "answered", unseen: true });
    expect(JSON.stringify(told)).not.toMatch(/SECRET TITLE|contractor-leave/);
    expect(await own("member-priya")).toEqual([]);
    expect(await question()).toMatchObject({ people: 1, waiting: false });
  });

  it("tells people at once when the document is live already", async () => {
    await refuse("member-maya");
    await promote(await draftWith([]));
    expect(await own("member-maya")).toEqual([]);
    expect((await changes()).changes).toMatchObject([{ liveAt: expect.any(Number), readable: 1 }]);
    expect(await (await mark()).json()).toEqual({ ok: true, live: true });
    expect(await own("member-maya")).toMatchObject([{ status: "answered" }]);
    expect(await question()).toBeUndefined();
    // Nothing waits on it now, so there's nobody to tell twice.
    expect((await mark()).status).toBe(409);
  });

  it("lets one document answer two questions", async () => {
    const other = "Do contractors get sick pay?";
    await refuse("member-maya");
    await refuse("member-maya", other);
    const draft = await draftWith([]);
    for (const text of [QUESTION, other]) {
      expect((await mark(undefined, text)).status).toBe(200);
      expect((await mark(undefined, text)).status).toBe(200);
    }
    // Marking twice is one change in the log.
    expect(await audits()).toHaveLength(2);
    await promote(draft);
    expect((await own("member-maya")).map((request) => request.question).sort()).toEqual([QUESTION, other]);
  });

  it("can be marked again once more of the people who asked can read it", async () => {
    await refuse("member-maya");
    await refuse("member-priya");
    await promote(await draftWith(["engineering", "operations"]));
    expect((await mark()).status).toBe(200);
    expect(await own("member-priya")).toEqual([]);
    // Nobody left who asked can read it: marking it would tell nobody.
    expect((await changes()).changes).toMatchObject([{ readable: 0 }]);
    expect((await mark()).status).toBe(409);

    for (const table of ["document_catalog", "chunks"]) {
      await corpus(`UPDATE ${table} SET access_scope = 'public' WHERE document_id = ?`, `upl-fo-${drafts}`).run();
    }
    expect((await mark()).status).toBe(200);
    expect(await own("member-priya")).toMatchObject([{ status: "answered" }]);
  });

  it("offers nothing that can't be the answer: asked again since, rolled back, still being read or failed", async () => {
    await refuse("member-maya");
    const draft = await draftWith([]);
    await corpus("UPDATE upload_files SET stage = 'embedding' WHERE id = ?", `uf-fo-${drafts}`).run();
    expect((await changes()).changes).toEqual([]);
    await corpus("UPDATE upload_files SET stage = 'ready' WHERE id = ?", `uf-fo-${drafts}`).run();
    await promote(draft);
    expect((await changes()).changes).toHaveLength(1);

    // The live library has another version of it now, as after a rollback.
    const file = `upl-fo-${drafts}`;
    for (const table of ["document_catalog", "chunks"]) {
      await corpus(`UPDATE ${table} SET generation_id = ? WHERE document_id = ?`, activeId, file).run();
    }
    await corpus("INSERT INTO document_bodies (document_id, generation_id, body) VALUES (?, ?, 'They can not.')", file, activeId).run();
    await useLiveLibrary();
    expect((await changes()).changes).toEqual([]);
    expect((await mark()).status).toBe(409);
    // Rolled back to a generation that has had this text since before anyone asked: that isn't a change.
    await corpus("UPDATE document_bodies SET body = 'Contractors can.' WHERE document_id = ?", file).run();
    await corpus("UPDATE corpus_generations SET promoted_at = ? WHERE id = ?", Date.now(), draft).run();
    expect((await changes()).changes).toEqual([]);
    await corpus("UPDATE drafts SET closed_at = ? WHERE generation_id = ?", Date.now() - 1000, draft).run();
    expect((await changes()).changes).toHaveLength(1);

    await refuse("member-priya", QUESTION, Date.now());
    expect((await changes()).changes).toEqual([]);
    await env.CORPUS_DB.batch(
      ["document_catalog", "chunks", "document_bodies"].map((table) => corpus(`DELETE FROM ${table} WHERE document_id = ?`, file)),
    );
  });

  it("tells nobody when a rollback took the document's new text away before they were told", async () => {
    await refuse("member-maya");
    const draft = await draftWith([]);
    expect((await mark()).status).toBe(200);
    // Live by itself, then rolled back to a version of the document that says something else, all before the upkeep ran.
    const file = `upl-fo-${drafts}`;
    await env.CORPUS_DB.batch([
      corpus("UPDATE corpus_generations SET state = 'archived', promoted_at = ? WHERE id = ?", Date.now() - 500, draft),
      corpus("UPDATE drafts SET closed_at = 2 WHERE generation_id = ?", draft),
      corpus("UPDATE document_catalog SET generation_id = ? WHERE document_id = ?", activeId, file),
      corpus("INSERT INTO document_bodies (document_id, generation_id, body) VALUES (?, ?, 'They can not.')", file, activeId),
    ]);
    await runSourcesMaintenance(sessionEnv as never);
    expect(await own("member-maya")).toEqual([]);
    expect(await fixStatus()).toBe("dropped");
    expect(await question()).toMatchObject({ waiting: false });
    await env.CORPUS_DB.batch(
      ["document_catalog", "chunks", "document_bodies"].map((table) => corpus(`DELETE FROM ${table} WHERE document_id = ?`, file)),
    );
  });

  it("still offers what's live beside a draft with hundreds of documents", async () => {
    await refuse("member-maya");
    await promote(await draftWith([]));
    const live = `uf-fo-${drafts}`;
    await draftWith([]);
    await corpus(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 600)
       INSERT INTO upload_files (id, batch_id, file_name, byte_size, document_id, stage, created_at, updated_at)
       SELECT id || '-' || i, batch_id, file_name, byte_size, document_id, stage, created_at, updated_at FROM upload_files JOIN n WHERE id = ?`,
      `uf-fo-${drafts}`,
    ).run();
    const offered = (await changes()).changes;
    expect(offered).toHaveLength(501);
    expect(offered.at(-1)).toMatchObject({ fileId: live, liveAt: expect.any(Number) });
  });

  it("never names a document this admin can't read, and only admins may ask", async () => {
    await refuse("member-maya");
    await draftWith(["finance"]);
    expect((await changes()).changes).toEqual([]);
    expect((await mark()).status).toBe(409);
    expect((await changesFor(QUESTION, cookies["member-maya"])).status).toBe(403);
    expect((await mark(undefined, QUESTION, cookies["member-maya"])).status).toBe(403);
    expect((await changesFor("Nobody asked this")).status).toBe(409);
    expect(await audits()).toEqual([]);
  });
});
