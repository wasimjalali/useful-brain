import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { ToFixItem, ToFixOverdue, ToFixQuestion, ToFixResponse, ToFixSummaryResponse } from "../../../src/lib/contracts/to-fix";
import { loadQuestionGroups } from "../../../src/lib/store/to-fix";
import { personaCookies, seedTurn, type SeedMessage } from "./admin-helpers";
import { call } from "./chat-helpers";
import { seedCorpus, type PersonaId } from "./seed";

const DAY = 24 * 3_600_000;
const HANDBOOK = "doc-public-handbook";
const VENDORS = "doc-ops-vendors";
/** Jordan, the admin, can't read these: the role gives no read rights. */
const FINANCE = "doc-finance-policy";
const PRIVATE = "doc-private-maya";
let cookies: Record<PersonaId, string>;
let admin: string;
let activeId: string;

beforeAll(async () => {
  cookies = await personaCookies();
  admin = cookies["member-jordan"];
  await seedCorpus();
  const active = await env.CORPUS_DB.prepare("SELECT active_generation_id AS id FROM corpus_state").first<{ id: string }>();
  activeId = active!.id;
});

beforeEach(async () => {
  await env.OPERATIONS_DB.batch(
    ["document_requests", "admin_audit", "message_feedback", "evidence_snapshots", "question_fixes", "dismissed_problems", "messages", "conversations"].map(
      (table) => env.OPERATIONS_DB.prepare(`DELETE FROM ${table}`),
    ),
  );
  await env.CORPUS_DB.batch([
    env.CORPUS_DB.prepare("UPDATE document_catalog SET review_by = NULL"),
    env.CORPUS_DB.prepare("DELETE FROM draft_actions"),
    env.CORPUS_DB.prepare("DELETE FROM drafts"),
  ]);
});

async function toFix(): Promise<ToFixItem[]> {
  const response = await call("/admin/to-fix", admin);
  expect(response.status).toBe(200);
  return ((await response.json()) as ToFixResponse).items;
}
const questions = async () => (await toFix()).filter((item): item is ToFixQuestion => item.kind === "question");
const overdue = async () => (await toFix()).filter((item): item is ToFixOverdue => item.kind === "overdue");

let turns = 0;
async function asked(owner: PersonaId, question: string, over: Partial<SeedMessage> = {}): Promise<string> {
  turns += 1;
  const id = `tf-${turns}`;
  await seedTurn({ id, owner, question, at: Date.now() - DAY, answerType: "insufficient_evidence", ...over });
  return over.id ?? id;
}
const answered = (owner: PersonaId, question: string, over: Partial<SeedMessage> = {}) =>
  asked(owner, question, { answerType: "grounded", evidenceDocuments: [HANDBOOK], citedLabels: ["[1]"], ...over });
const voteDown = (messageId: string, person: PersonaId, reason: string | null = null) =>
  env.OPERATIONS_DB.prepare(
    "INSERT INTO message_feedback (message_id, principal_id, value, reason, created_at) VALUES (?, ?, 'down', ?, ?)",
  )
    .bind(messageId, person, reason, Date.now() - 1000)
    .run();
const request = (person: PersonaId, question: string) => call("/document-requests", cookies[person], { json: { question } });
const setReviewBy = (id: string, date: string) =>
  env.CORPUS_DB.prepare("UPDATE document_catalog SET review_by = ? WHERE document_id = ? AND generation_id = ?").bind(date, id, activeId).run();
const close = async (item: ToFixQuestion, outcome: string) => {
  const response = await call("/admin/to-fix/close", admin, {
    json: { question: item.wordings[0], requestIds: item.requestIds, outcome, through: item.lastAt },
  });
  expect(response.status).toBe(200);
  return (await response.json()) as { closed: boolean };
};

/** Stops the clock, so a run that starts just before midnight UTC stays on one day. */
const stopClock = () => vi.useFakeTimers({ toFake: ["Date"] });
afterEach(() => {
  vi.useRealTimers();
});

describe("questions to fix", () => {
  it("reads each bad answer's own question, not every answer again", async () => {
    const at = Date.now() - DAY;
    const id = (index: number) => `tf-many-${index}`;
    await Promise.all(Array.from({ length: 200 }, (_, index) => seedTurn({ id: id(index), owner: "member-priya", question: `Answered ${index}`, at })));
    await Promise.all(Array.from({ length: 20 }, (_, index) => asked("member-maya", `Not answered ${index}`)));
    let rowsRead = 0;
    const metered = {
      prepare: (sql: string) => {
        const read = (statement: D1PreparedStatement) => ({
          all: async () => {
            const result = await statement.all();
            rowsRead += result.meta.rows_read;
            return result;
          },
        });
        const statement = env.OPERATIONS_DB.prepare(sql);
        return { ...read(statement), bind: (...params: unknown[]) => read(statement.bind(...params)) };
      },
    };
    expect((await loadQuestionGroups(metered as never, Date.now())).size).toBe(20);
    expect(rowsRead).toBeLessThan(4000);
  });

  it("makes one row of a question asked, requested and voted down, and counts each person once", async () => {
    await asked("member-maya", "Can contractors take  PARENTAL leave?");
    await asked("member-maya", "can contractors take parental leave?");
    await request("member-maya", "Can contractors take parental leave?");
    await voteDown(await answered("member-priya", "can contractors take parental leave?"), "member-priya", "outdated");
    await asked("member-priya", "Is there parking?");

    const items = await questions();
    expect(items.map((item) => [item.people, item.noAnswer, item.requestIds.length, item.votes])).toEqual([
      [2, 1, 1, [{ reason: "outdated", people: 1 }]],
      [1, 1, 0, []],
    ]);
    // The newest wording leads: Maya's request came last.
    expect(items[0].wordings[0]).toBe("Can contractors take parental leave?");
    expect(items[0].document).toMatchObject({ id: HANDBOOK, synced: false, inDraft: false });
  });

  it("drops a question once its asker got an answer to it, unless they voted that down too", async () => {
    await asked("member-maya", "Is there a gym?", { at: Date.now() - 3 * DAY });
    const later = await answered("member-maya", " is there a GYM? ");
    expect(await questions()).toEqual([]);
    await voteDown(later, "member-maya", "wrong");
    expect(await questions()).toMatchObject([{ people: 1, noAnswer: 0, votes: [{ reason: "wrong", people: 1 }] }]);
    // Somebody else's answer settles nothing for them.
    await asked("member-priya", "Is there a gym?", { at: Date.now() - 2 * DAY });
    expect(await questions()).toMatchObject([{ people: 2, noAnswer: 1 }]);
  });

  it("drops a question answered since however it was spelled, and not for an answer from before it was asked", async () => {
    const at = Date.now() - 3 * DAY;
    await asked("member-maya", "Holiday  pay in Zürich?", { at });
    await asked("member-maya", "Is there a gym?", { at });
    await answered("member-maya", "Is there a gym?", { at: at - DAY });
    await answered("member-maya", "Holiday pay in Zürich, for contractors?");
    expect((await questions()).map((item) => item.wordings[0]).sort()).toEqual(["Holiday pay in Zürich?", "Is there a gym?"]);
    // One space, a capital SQLite doesn't lower and a full-width question mark.
    await answered("member-maya", "holiday pay in ZÜRICH\uff1f");
    expect((await questions()).map((item) => item.wordings[0])).toEqual(["Is there a gym?"]);
  });

  it("says a requested question was answered since, only once everyone on it got an answer, and keeps the row", async () => {
    await asked("member-maya", "Can I keep my laptop?", { at: Date.now() - 3 * DAY });
    await request("member-maya", "Can I keep my laptop?");
    await asked("member-priya", "Can I keep my laptop?", { at: Date.now() - 3 * DAY });
    await env.OPERATIONS_DB.prepare("UPDATE document_requests SET created_at = ?").bind(Date.now() - 2 * DAY).run();
    expect(await questions()).toMatchObject([{ answeredSince: false }]);
    await answered("member-maya", "can i keep my laptop?");
    expect(await questions()).toMatchObject([{ answeredSince: false, people: 2 }]);
    await answered("member-priya", "Can I keep my laptop?");
    expect(await questions()).toMatchObject([{ answeredSince: true, people: 1, requestIds: [expect.any(String)] }]);
  });

  it("still says answered since when the answer is older than the 30 days the list looks back", async () => {
    await request("member-maya", "Can I keep my laptop?");
    await env.OPERATIONS_DB.prepare("UPDATE document_requests SET created_at = ?").bind(Date.now() - 45 * DAY).run();
    await answered("member-maya", "Can I keep my laptop?", { at: Date.now() - 31 * DAY });
    expect(await questions()).toMatchObject([{ answeredSince: true }]);
  });

  /** Puts another question into a turn's chat, before or after it. */
  const inChatOf = async (turn: string, id: string, question: string, at: number) => {
    await answered("member-maya", question, { id, at });
    await env.OPERATIONS_DB.prepare("UPDATE messages SET conversation_id = ? WHERE id IN (?, ?)")
      .bind(`conv-${turn}`, id, `${id}-q`)
      .run();
  };
  const requestedFrom = (turn: string) =>
    env.OPERATIONS_DB.prepare("UPDATE document_requests SET message_id = ?, created_at = ?").bind(turn, Date.now() - 2 * DAY).run();

  it("doesn't take the same follow-up words in another chat as the answer, only a later answer in its own chat", async () => {
    const turn = await asked("member-maya", "And in Dublin?", { at: Date.now() - 3 * DAY });
    await inChatOf(turn, "earlier", "What's the daily meal limit?", Date.now() - 4 * DAY);
    await request("member-maya", "And in Dublin?");
    await requestedFrom(turn);
    await answered("member-maya", "And in Dublin?");
    expect(await questions()).toMatchObject([{ answeredSince: false }]);
    await inChatOf(turn, "later", "And in Dublin?", Date.now() - 3_600_000);
    expect(await questions()).toMatchObject([{ answeredSince: true }]);
  });

  it("doesn't take an answer that was a follow-up in another chat", async () => {
    await request("member-maya", "And in Dublin?");
    await env.OPERATIONS_DB.prepare("UPDATE document_requests SET created_at = ?").bind(Date.now() - 2 * DAY).run();
    const other = await answered("member-maya", "Where is the office?", { at: Date.now() - 2 * 3_600_000 });
    await inChatOf(other, "follow", "And in Dublin?", Date.now() - 3_600_000);
    expect(await questions()).toMatchObject([{ answeredSince: false }]);
  });

  it("takes only the same chat's answer for a question asked about one document", async () => {
    const turn = await asked("member-maya", "What's the limit?", { at: Date.now() - 3 * DAY });
    await request("member-maya", "What's the limit?");
    await requestedFrom(turn);
    await env.OPERATIONS_DB.prepare("UPDATE document_requests SET scope_document_id = ?").bind(HANDBOOK).run();
    await answered("member-maya", "What's the limit?");
    expect(await questions()).toMatchObject([{ answeredSince: false }]);
    await inChatOf(turn, "scoped-later", "What's the limit?", Date.now() - 3_600_000);
    expect(await questions()).toMatchObject([{ answeredSince: true }]);
  });

  it("lists an unanswered question asked with a person's own file, which only an answer with that file settles", async () => {
    const withFile = (turn: string, file = "cf-1") => env.OPERATIONS_DB.prepare("UPDATE messages SET chat_file_id = ? WHERE id = ?").bind(file, `${turn}-q`).run();
    const contract = "Does this contract fit?";
    await withFile(await asked("member-maya", contract, { at: Date.now() - 2 * DAY }));
    expect(await questions()).toMatchObject([{ wordings: [contract], people: 1, noAnswer: 1, withFile: 1 }]);
    await answered("member-maya", contract);
    await withFile(await answered("member-maya", contract), "cf-2");
    expect(await questions()).toMatchObject([{ wordings: [contract] }]);
    await withFile(await answered("member-maya", contract));
    expect(await questions()).toEqual([]);
    // A down vote can be about what the file said, which no admin sees.
    const voted = await answered("member-maya", "Is this clause usual?");
    await voteDown(voted, "member-maya", "wrong");
    expect(await questions()).toMatchObject([{ wordings: ["Is this clause usual?"] }]);
    await withFile(voted);
    expect(await questions()).toEqual([]);
  });

  it("settles no other question and answers no request with an answer beside a person's own file", async () => {
    const withFile = (turn: string) => env.OPERATIONS_DB.prepare("UPDATE messages SET chat_file_id = 'cf-1' WHERE id = ?").bind(`${turn}-q`).run();

    await asked("member-maya", "Is there a gym?", { at: Date.now() - 2 * DAY });
    const beside = await answered("member-maya", "Is there a gym?");
    expect(await questions()).toEqual([]);
    await withFile(beside);
    expect(await questions()).toMatchObject([{ wordings: ["Is there a gym?"] }]);

    await request("member-maya", "Can I keep my laptop?");
    await env.OPERATIONS_DB.prepare("UPDATE document_requests SET created_at = ?").bind(Date.now() - 2 * DAY).run();
    const laptop = async () => (await questions()).find(({ wordings }) => wordings[0] === "Can I keep my laptop?");
    const answer = await answered("member-maya", "Can I keep my laptop?");
    expect(await laptop()).toMatchObject({ answeredSince: true });
    await withFile(answer);
    expect(await laptop()).toMatchObject({ answeredSince: false });
  });

  it("keeps a refusal when a later answer or a retry only found a part", async () => {
    const part = JSON.stringify([{ text: "Found.", citations: ["[1]"] }, { text: "Missing.", citations: [], kind: "missing_part" }]);
    const makePartial = (id: string) =>
      env.OPERATIONS_DB.prepare("UPDATE messages SET structured_paragraphs_json = ? WHERE id = ? AND role = 'assistant'").bind(part, id).run();
    await asked("member-maya", "Asked again?", { at: Date.now() - 3 * DAY });
    const later = await answered("member-maya", "Asked again?");
    expect(await questions()).toEqual([]);
    expect((await makePartial(later)).meta.changes).toBe(1);
    expect((await questions()).map((q) => q.wordings[0])).toEqual(["Asked again?"]);

    const refused = await asked("member-maya", "Retried?", { at: Date.now() - 3 * DAY });
    const retry = await answered("member-maya", "Other words");
    await env.OPERATIONS_DB.prepare(
      "UPDATE messages SET parent_user_message_id = (SELECT parent_user_message_id FROM messages WHERE id = ?) WHERE id = ?",
    ).bind(refused, retry).run();
    expect((await questions()).map((q) => q.wordings[0])).toEqual(["Asked again?"]);
    await makePartial(retry);
    expect((await questions()).map((q) => q.wordings[0]).sort()).toEqual(["Asked again?", "Retried?"]);
  });

  it("looks back 30 days for asks, and keeps an open request however old", async () => {
    await asked("member-maya", "Asked long ago", { at: Date.now() - 31 * DAY });
    await asked("member-maya", "Asked last month", { at: Date.now() - 29 * DAY });
    await asked("member-maya", "Failed", { status: "failed" });
    await answered("member-maya", "Answered well");
    await request("member-maya", "Old request");
    await env.OPERATIONS_DB.prepare("UPDATE document_requests SET created_at = 5").run();
    expect((await questions()).map((item) => item.wordings[0])).toEqual(["Asked last month", "Old request"]);
  });

  it("names a cited document only when this admin can read it, and never for a missing source", async () => {
    await voteDown(await answered("member-maya", "Finance?", { evidenceDocuments: [FINANCE] }), "member-maya", "wrong");
    await voteDown(await answered("member-maya", "Private?", { evidenceDocuments: [PRIVATE] }), "member-maya", "wrong");
    await voteDown(await answered("member-maya", "No source?"), "member-maya", "missing_source");
    // Retrieved, not cited.
    await voteDown(await answered("member-maya", "Uncited?", { citedLabels: [] }), "member-maya", "wrong");
    await voteDown(
      await answered("member-maya", "Both?", { evidenceDocuments: [FINANCE, VENDORS], citedLabels: ["[1]", "[2]"] }),
      "member-maya",
    );
    const response = await call("/admin/to-fix", admin);
    const text = await response.text();
    const items = (JSON.parse(text) as ToFixResponse).items as ToFixQuestion[];
    expect(Object.fromEntries(items.map((item) => [item.wordings[0], item.document?.id ?? null]))).toEqual({
      "Finance?": null,
      "Private?": null,
      "No source?": null,
      "Uncited?": null,
      "Both?": VENDORS,
    });
    expect(text).not.toContain(FINANCE);
    expect(text).not.toContain(PRIVATE);
  });

  it("puts a question aside until someone asks it again", async () => {
    await asked("member-maya", "Is there a cat?", { at: Date.now() - 2 * DAY });
    const [item] = await questions();
    expect(await close(item, "dismissed")).toEqual({ closed: true });
    expect(await questions()).toEqual([]);
    expect(await env.OPERATIONS_DB.prepare("SELECT action, target_id FROM admin_audit").all()).toMatchObject({
      results: [{ action: "question.dismiss", target_id: item.id }],
    });
    await asked("member-priya", "is there a cat?");
    expect(await questions()).toMatchObject([{ people: 1 }]);
  });

  it("closing a requested question clears the people who only asked, and one who asks later is a new problem", async () => {
    await asked("member-maya", "Is there parking?");
    await request("member-priya", "Is there parking?");
    const [item] = await questions();
    expect(item).toMatchObject({ people: 2, requestIds: [expect.any(String)] });
    expect(await close(item, "declined")).toEqual({ closed: true });
    expect(await questions()).toEqual([]);
    expect(await close(item, "answered")).toEqual({ closed: false });
  });

  it("lists a question whose fix waits in the draft last, and doesn't count it", async () => {
    await asked("member-maya", "Waiting?");
    await asked("member-priya", "Waiting?");
    await asked("member-maya", "Open?");
    await env.OPERATIONS_DB.prepare(
      `INSERT INTO question_fixes (id, question_normalized, generation_id, document_id, created_by, created_at)
       VALUES ('uf-1', 'waiting?', 'g-x', 'upl-x', 'member-jordan', 1)`,
    ).run();
    expect((await questions()).map((item) => [item.wordings[0], item.waiting])).toEqual([
      ["Open?", false],
      ["Waiting?", true],
    ]);
    const summary = (await (await call("/admin/to-fix/summary", admin)).json()) as ToFixSummaryResponse;
    expect(summary).toEqual({ questions: 1, documents: 0, conflicts: 0 });
  });
});

describe("overdue documents", () => {
  it("lists the ones this admin can read, the most cited first, and says which the draft already changes", async () => {
    for (const id of [HANDBOOK, VENDORS, FINANCE, PRIVATE]) {
      await setReviewBy(id, "2026-01-31");
    }
    await answered("member-maya", "What are the core hours?", { evidenceDocuments: [VENDORS] });
    await answered("member-priya", "Which vendors?", { evidenceDocuments: [VENDORS] });
    await answered("member-priya", "Core hours?");
    expect((await overdue()).map((item) => [item.id, item.people, item.document.inDraft])).toEqual([
      [VENDORS, 2, false],
      [HANDBOOK, 1, false],
    ]);
    const summary = (await (await call("/admin/to-fix/summary", admin)).json()) as ToFixSummaryResponse;
    expect(summary).toEqual({ questions: 0, documents: 2, conflicts: 0 });
    // Due today isn't overdue.
    stopClock();
    await setReviewBy(HANDBOOK, new Date().toISOString().slice(0, 10));
    expect((await overdue()).map((item) => item.id)).toEqual([VENDORS]);

    await env.CORPUS_DB.batch([
      env.CORPUS_DB.prepare("INSERT OR IGNORE INTO corpus_generations (id, state, created_at, updated_at) VALUES ('g-tf', 'indexing', 1, 1)"),
      env.CORPUS_DB.prepare("INSERT INTO drafts (generation_id, kind, created_by, created_at) VALUES ('g-tf', 'upload', 'member-jordan', 1)"),
      env.CORPUS_DB.prepare(
        `INSERT INTO draft_actions (id, generation_id, kind, document_id, status, requested_by, created_at)
         VALUES ('da-tf', 'g-tf', 'remove', ?, 'pending', 'member-jordan', 1)`,
      ).bind(VENDORS),
    ]);
    expect((await overdue())[0].document.inDraft).toBe(true);

    // Only a new version of its text can be the fix for a bad answer that cited it.
    await voteDown(await answered("member-priya", "Which vendors?", { evidenceDocuments: [VENDORS] }), "member-priya", "wrong");
    expect((await questions())[0]).toMatchObject({ document: { id: VENDORS, inDraft: true }, rewritten: false });
    await env.CORPUS_DB.batch([
      env.CORPUS_DB.prepare(
        `INSERT INTO upload_batches (id, generation_id, idempotency_key, access_scope, created_by, created_at)
         VALUES ('ub-tf', 'g-tf', 'key-tf', 'public', 'member-jordan', 1)`,
      ),
      env.CORPUS_DB.prepare(
        `INSERT INTO upload_files (id, batch_id, file_name, byte_size, document_id, stage, created_at, updated_at)
         VALUES ('uf-tf', 'ub-tf', 'vendor-list.md', 1, ?, 'ready', 1, 1)`,
      ).bind(VENDORS),
    ]);
    expect((await questions())[0]).toMatchObject({ rewritten: true });
  });
});
