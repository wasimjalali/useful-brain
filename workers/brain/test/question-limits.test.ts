import { createExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import worker from "../src";
import { advanceEvalRun, type EvalRunMessage } from "../../../src/lib/brain/eval-run";
import type { ConnectedAppsResponse } from "../../../src/lib/contracts/connected-apps";
import type { EvalRunStartResponse, OverviewResponse } from "../../../src/lib/contracts/admin-metrics";
import { QUESTIONS_PER_COMPANY, QUESTIONS_PER_PERSON } from "../../../src/lib/contracts/question-limits";
import { createDemoRuntime } from "../../../src/lib/demo/demo-runtime";
import { deleteConversation } from "../../../src/lib/store/conversation-queries";
import { createPendingTurn, failTurn } from "../../../src/lib/store/conversations";
import { countQuestion } from "../../../src/lib/store/question-counts";
import { call, MAYA, seedChatCorpus, sessionEnv } from "./chat-helpers";
import { seedPersonas, seedPrincipals, type PersonaId } from "./seed";

const DAY_MS = 86_400_000;
const NOON = Date.UTC(2026, 11, 31, 12);
const TODAY = Math.floor(NOON / DAY_MS);
const MIDNIGHT = (TODAY + 1) * DAY_MS;
const QUESTION = "How does leave work at Brightwell?";

let cookies: Record<PersonaId, string>;
let maya: string;

beforeAll(async () => {
  await seedPrincipals();
  cookies = await seedPersonas();
  maya = cookies["member-maya"];
  await seedChatCorpus();
});

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOON });
  await env.OPERATIONS_DB.prepare(`DELETE FROM question_counts`).run();
  // The personas' sessions were made on the real clock.
  await env.OPERATIONS_DB.prepare(`UPDATE auth_sessions SET expires_at = ?`).bind(NOON + 30 * DAY_MS).run();
});
afterEach(() => vi.useRealTimers());

const used = (principalId: string, questions: number, evalQuestions = 0, day = TODAY) =>
  env.OPERATIONS_DB.prepare(`INSERT INTO question_counts (day, principal_id, questions, eval_questions) VALUES (?, ?, ?, ?)`)
    .bind(day, principalId, questions, evalQuestions)
    .run();
const counts = async () =>
  (
    await env.OPERATIONS_DB.prepare(`SELECT principal_id AS id, questions, eval_questions AS evals FROM question_counts ORDER BY id`)
      .all<{ id: string; questions: number; evals: number }>()
  ).results;
const total = async (table: string) =>
  (await env.OPERATIONS_DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())!.n;
const ask = (requestId: string, more: object = {}, cookie = maya) =>
  call("/turns", cookie, { json: { question: QUESTION, requestId, ...more } });

describe("the daily question limits", () => {
  it("count a question once, however often its request is sent, and still give its answer when the day is full", async () => {
    const [first, again] = await Promise.all([ask("ql-once"), ask("ql-once")]);
    expect([first.status, again.status]).toContain(200);
    expect(await counts()).toEqual([{ id: "member-maya", questions: 1, evals: 0 }]);
    await env.OPERATIONS_DB.prepare(`UPDATE question_counts SET questions = ?`).bind(QUESTIONS_PER_PERSON).run();
    expect((await ask("ql-once")).status).toBe(200);
    expect((await counts())[0].questions).toBe(QUESTIONS_PER_PERSON);
  });

  it.each([
    ["person", "member-maya", QUESTIONS_PER_PERSON, 0, "You've used your 200 questions for today."],
    ["company", "member-priya", QUESTIONS_PER_COMPANY - 5, 5, "Your company has used its 2,000 questions for today."],
  ])("refuse a question over the %s's limit, store nothing and count nothing", async (scope, who, questions, evals, message) => {
    await used(who, questions, evals);
    const before = [await counts(), await total("conversations"), await total("request_id_claims")];
    for (const more of [{}, { persistConversation: false }]) {
      const refused = await ask(`ql-over-${scope}`, more);
      expect(refused.status).toBe(429);
      expect(await refused.json()).toMatchObject({ code: "DAILY_LIMIT", retryable: false, message, limit: { scope, opensAt: MIDNIGHT } });
    }
    expect([await counts(), await total("conversations"), await total("request_id_claims")]).toEqual(before);
    // The same request goes through once the next day starts.
    vi.setSystemTime(MIDNIGHT);
    expect((await ask(`ql-over-${scope}`)).status).toBe(200);
  });

  it("give the last place to one of many questions sent at once", async () => {
    await used("member-maya", QUESTIONS_PER_PERSON - 1);
    const statuses = await Promise.all([1, 2, 3, 4].map(async (n) => (await ask(`ql-race-${n}`)).status));
    expect(statuses.sort()).toEqual([200, 429, 429, 429]);
    expect((await counts())[0].questions).toBe(QUESTIONS_PER_PERSON);
  });

  it("count on the step-by-step path too, for an id that isn't in its exact form", async () => {
    const { conversationId } = (await (await ask("ql-slow-first")).json()) as { conversationId: string };
    const user = await env.OPERATIONS_DB.prepare(`SELECT id FROM messages WHERE conversation_id = ? AND role = 'user'`)
      .bind(conversationId)
      .first<{ id: string }>();
    const next = (requestId: string) =>
      createPendingTurn(env.OPERATIONS_DB, {
        ownerPrincipalId: MAYA.id, conversationId, reuseUserMessageId: ` ${user!.id} `, requestId, question: QUESTION, now: NOON,
      });
    await next("ql-slow");
    expect((await counts())[0].questions).toBe(2);
    await env.OPERATIONS_DB.prepare(`UPDATE question_counts SET questions = ?`).bind(QUESTIONS_PER_PERSON).run();
    await expect(next("ql-slow-over")).rejects.toMatchObject({ limit: { scope: "person" } });
  });

  it("count a retry, asking again and an unsaved turn, and keep the count when the chat is deleted", async () => {
    const failed = await createPendingTurn(env.OPERATIONS_DB, { ownerPrincipalId: MAYA.id, requestId: "ql-failed", question: QUESTION, now: NOON });
    await failTurn(env.OPERATIONS_DB, { assistantMessageId: failed.assistantMessageId, ownerPrincipalId: MAYA.id, errorCode: "CANCELLED", now: NOON });
    const retried = (await (await ask("ql-retry", { retryOfMessageId: failed.assistantMessageId })).json()) as { assistantMessageId: string };
    expect((await ask("ql-repeat", { repeatOfMessageId: retried.assistantMessageId, conversationId: failed.conversationId })).status).toBe(200);
    expect((await ask("ql-unsaved", { persistConversation: false })).status).toBe(200);
    await deleteConversation(env.OPERATIONS_DB, failed.conversationId, MAYA.id);
    expect(await counts()).toEqual([{ id: "member-maya", questions: 4, evals: 0 }]);
  });

  it("count View as for the admin who asks", async () => {
    const viewAs = (requestId: string) => ask(requestId, { assumePrincipalId: "member-priya" }, cookies["member-jordan"]);
    expect((await viewAs("ql-view")).status).toBe(200);
    expect(await counts()).toEqual([{ id: "member-jordan", questions: 1, evals: 0 }]);
    await env.OPERATIONS_DB.prepare(`UPDATE question_counts SET questions = ?`).bind(QUESTIONS_PER_PERSON).run();
    expect((await viewAs("ql-view-over")).status).toBe(429);
  });

  it.each([
    ["the demo, which has no model", { DEMO_MODE: "true" }, () => maya],
    ["a local run", { IDENTITY_MODE: "loopback", LOOPBACK_RUNTIME: "true", LOOPBACK_SUBJECT: "dev@localhost" }, () => ""],
  ])("don't hold on %s", async (name, over, cookie) => {
    await used("member-priya", QUESTIONS_PER_COMPANY);
    const before = await counts();
    for (const persistConversation of [true, false]) {
      const response = await worker.fetch(
        new Request("https://brain.internal/turns", {
          method: "POST",
          headers: { cookie: cookie(), "content-type": "application/json" },
          body: JSON.stringify({ question: QUESTION, requestId: `ql-off-${name.length}-${persistConversation}`, persistConversation }),
        }),
        { ...sessionEnv, ...over } as never,
      );
      expect(response.status).toBe(200);
    }
    expect(await counts()).toEqual(before);
  });

  it("count an eval's question for the company only", async () => {
    await used("member-jordan", QUESTIONS_PER_PERSON);
    const evalQuestion = () => countQuestion(env.OPERATIONS_DB, { principalId: "member-jordan", now: NOON, isEval: true });
    expect(await evalQuestion()).toBe(true);
    expect(await counts()).toEqual([{ id: "member-jordan", questions: QUESTIONS_PER_PERSON, evals: 1 }]);
    await used("member-priya", QUESTIONS_PER_COMPANY - QUESTIONS_PER_PERSON - 1);
    expect(await evalQuestion()).toBe(false);
  });

  it("start no eval run without room for all of it, and stop one that runs out", async () => {
    const sent: EvalRunMessage[] = [];
    const queue = { send: async (message: EvalRunMessage) => void sent.push(message) };
    const start = () =>
      worker.fetch(
        new Request("https://brain.internal/admin/evals/runs", { method: "POST", headers: { cookie: cookies["member-jordan"] } }),
        { ...sessionEnv, APPROVAL_RESUME_QUEUE: queue } as never,
      );
    await used("member-priya", QUESTIONS_PER_COMPANY - 1);
    const refused = await start();
    expect(refused.status).toBe(429);
    expect(await refused.json()).toMatchObject({ message: expect.stringContaining("today's 2,000 questions") });
    expect(sent).toEqual([]);

    const set = (questions: number) => env.OPERATIONS_DB.prepare(`UPDATE question_counts SET questions = ?`).bind(questions).run();
    await set(0);
    const first = await start();
    expect(first.status).toBe(202);
    const { total: asks } = ((await first.json()) as EvalRunStartResponse).run;
    await env.OPERATIONS_DB.prepare(`DELETE FROM eval_runs`).run();
    sent.length = 0;
    // One question short, then an exact fit.
    await set(QUESTIONS_PER_COMPANY - asks + 1);
    expect((await start()).status).toBe(429);
    await set(QUESTIONS_PER_COMPANY - asks);
    expect((await start()).status).toBe(202);
    await env.OPERATIONS_DB.prepare(`UPDATE question_counts SET questions = ?`).bind(QUESTIONS_PER_COMPANY).run();
    await advanceEvalRun({
      operations: env.OPERATIONS_DB, corpus: env.CORPUS_DB, runId: sent[0].runId, index: 0, attempt: 1, queue,
      turn: { corpus: env.CORPUS_DB as never, runtime: createDemoRuntime(), lockFor: (id) => env.CONVERSATION.getByName(id) },
    });
    const run = await env.OPERATIONS_DB.prepare(`SELECT status, results_json FROM eval_runs WHERE id = ?`).bind(sent[0].runId).first();
    expect(run).toEqual({ status: "interrupted", results_json: "[]" });
  });

  it("tell a person in Settings what they asked today: their own questions, not an eval's, another day's or anyone else's", async () => {
    const today = async (cookie: string, workerEnv = sessionEnv) => {
      const response = await worker.fetch(
        new Request("https://brain.internal/connected-apps", { headers: { cookie } }) as never,
        workerEnv as never,
        createExecutionContext(),
      );
      return ((await response.json()) as ConnectedAppsResponse).questions;
    };
    expect(await today(maya)).toEqual({ asked: 0, limit: QUESTIONS_PER_PERSON });
    await used("member-maya", 90, 0, TODAY - 1);
    await used("member-jordan", 7, 12);
    expect((await ask("ql-settings")).status).toBe(200);
    expect(await today(maya)).toEqual({ asked: 1, limit: QUESTIONS_PER_PERSON });
    expect(await today(cookies["member-jordan"])).toEqual({ asked: 7, limit: QUESTIONS_PER_PERSON });
    // The demo has no limit.
    expect(await today(maya, { ...sessionEnv, DEMO_MODE: "true" } as never)).toBeNull();
  });

  it("show an admin today's use, evals included, and drop earlier days", async () => {
    await used("member-maya", 7);
    await used("member-jordan", 1, 12);
    await used("member-maya", 90, 0, TODAY - 1);
    const overview = await call("/admin/overview?range=7d", cookies["member-jordan"]);
    expect(((await overview.json()) as OverviewResponse).questionsToday).toBe(20);
    // The demo has no limit, so it shows no count.
    const demo = await worker.fetch(
      new Request("https://brain.internal/admin/overview?range=7d", { headers: { cookie: cookies["member-jordan"] } }) as never,
      { ...sessionEnv, DEMO_MODE: "true" } as never,
      createExecutionContext(),
    );
    expect(((await demo.json()) as OverviewResponse).questionsToday).toBeUndefined();
    await worker.scheduled({}, { ...sessionEnv, CORPUS_DB: undefined, APPROVAL_RESUME_QUEUE: undefined } as never);
    expect(await counts()).toEqual([
      { id: "member-jordan", questions: 1, evals: 12 },
      { id: "member-maya", questions: 7, evals: 0 },
    ]);
  });
});
