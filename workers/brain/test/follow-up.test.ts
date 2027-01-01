import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";

import worker from "../src";
import { call, seedChatCorpus, sessionEnv } from "./chat-helpers";
import { seedPersonas, seedPrincipals, seedSessionUser } from "./seed";

const loopbackEnv = {
  ...env,
  IDENTITY_MODE: "loopback",
  LOOPBACK_RUNTIME: "true",
  LOOPBACK_SUBJECT: "dev@localhost",
} as typeof env;

/** The only sentence of the Budget Approval Policy, which only the finance_manager role can read. */
const RESTRICTED = "Spend above the limit needs finance approval.";
const FIRST = { question: "How should I store passwords?", query: "password manager", reply: "Use a password manager for every account.[1]" };

let maya: string;
let financeManager: string;

beforeAll(async () => {
  await seedPrincipals();
  maya = (await seedPersonas())["member-maya"];
  financeManager = await seedSessionUser({
    id: "member-follow-up-finance",
    email: "finance.manager@brightwell.example",
    name: "Finance Manager",
    roles: ["finance_manager"],
    departments: ["finance"],
  });
  await seedChatCorpus();
});

/**
 * One /turns request whose model searches `query`, then writes `reply`. `modelInput` is everything the models were sent
 * (chat and rerank) up to the call that writes the reply; `history` is what the answer model's first call held.
 */
async function ask(
  workerEnv: typeof env,
  input: { query: string; reply: string; body: Record<string, unknown>; cookie?: string },
) {
  const calls: Array<Record<string, unknown>> = [];
  let chats = 0;
  let modelInput = "";
  const run = async (_model: string, call: Record<string, unknown>) => {
    calls.push(call);
    if (typeof call.query === "string" && "documents" in call) {
      return { results: (call.documents as unknown[]).map((_, index) => ({ index, relevance_score: 0.9 - index * 0.01 })) };
    }
    if (!("tools" in call)) {
      // The repair and coverage checks find nothing to add.
      return { choices: [{ finish_reason: "stop", message: { content: "null" } }] };
    }
    chats += 1;
    if (chats > 1) {
      modelInput ||= JSON.stringify(calls);
      return { choices: [{ finish_reason: "stop", message: { content: input.reply } }] };
    }
    const search = { name: "search_knowledge", arguments: JSON.stringify({ query: input.query }) };
    return {
      choices: [
        { finish_reason: "tool_calls", message: { content: null, tool_calls: [{ id: "call-1", type: "function", function: search }] } },
      ],
    };
  };
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new Request("https://brain.internal/turns", {
      method: "POST",
      headers: { "content-type": "application/json", ...(input.cookie ? { cookie: input.cookie } : {}) },
      body: JSON.stringify(input.body),
    }),
    { ...workerEnv, MODELS: { run } } as unknown as typeof env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  expect(response.status).toBe(200);
  const body = (await response.json()) as {
    conversationId: string;
    assistantMessageId: string;
    promptVersion?: string;
    structuredAnswer: { answerType: string };
  };
  return { body, history: JSON.stringify(calls[0].messages), modelInput };
}

const first = (workerEnv: typeof env, requestId: string, cookie?: string) =>
  ask(workerEnv, { ...FIRST, body: { question: FIRST.question, requestId }, cookie });

describe("a follow-up in a saved conversation", () => {
  it("gives the model the loopback user's earlier question and answer, and none of them to an assumed person", async () => {
    const opening = await first(loopbackEnv, "follow-up-loopback-1");
    expect(opening.body.structuredAnswer.answerType).toBe("grounded");
    // The follow-up eval pins its Brain build on this.
    expect(opening.body.promptVersion).toBeTruthy();
    const next = { question: "Does that cover shared ones?", conversationId: opening.body.conversationId };

    const followUp = await ask(loopbackEnv, { ...FIRST, body: { ...next, requestId: "follow-up-loopback-2" } });
    expect(followUp.body.conversationId).toBe(opening.body.conversationId);
    expect(followUp.history).toContain(FIRST.question);
    expect(followUp.history).toContain("Use a password manager for every account.");

    const assumed = await ask(loopbackEnv, {
      ...FIRST,
      body: {
        ...next,
        requestId: "follow-up-assumed",
        assumePrincipal: { userId: "eng_ic", roles: ["standard"], departments: ["engineering"] },
      },
    });
    expect(assumed.history).toContain(next.question);
    expect(assumed.history).not.toContain(FIRST.question);
    expect(assumed.history).not.toContain("Use a password manager for every account.");
  });

  it("searches as the asker: a document they can't read reaches no model call, evidence or trace", async () => {
    const askAboutSpend = async (cookie: string, name: string) => {
      const opening = await first(sessionEnv, `follow-up-${name}-1`, cookie);
      const followUp = await ask(sessionEnv, {
        query: "budget approval spend limit",
        reply: `${RESTRICTED}[1]`,
        cookie,
        body: {
          question: "And who approves spend above the limit?",
          requestId: `follow-up-${name}-2`,
          conversationId: opening.body.conversationId,
        },
      });
      const rows = async (sql: string) =>
        JSON.stringify((await env.OPERATIONS_DB.prepare(sql).bind(followUp.body.assistantMessageId).all()).results);
      return {
        answerType: followUp.body.structuredAnswer.answerType,
        response: JSON.stringify(followUp.body),
        reachedModel: followUp.modelInput.includes(RESTRICTED),
        evidence: await rows(`SELECT document_id, text FROM evidence_snapshots WHERE message_id = ?`),
        trace: await rows(`SELECT step, detail_json FROM turn_steps WHERE message_id = ?`),
      };
    };

    // The same follow-up does find the policy for someone who may read it.
    const reader = await askAboutSpend(financeManager, "finance");
    expect(reader).toMatchObject({ answerType: "grounded", reachedModel: true });
    expect(reader.evidence).toContain("doc-finance-policy");

    const denied = await askAboutSpend(maya, "maya");
    expect(denied).toMatchObject({ answerType: "insufficient_evidence", reachedModel: false });
    for (const seen of [denied.response, denied.evidence, denied.trace]) {
      expect(seen).not.toContain("doc-finance-policy");
      expect(seen).not.toContain(RESTRICTED);
    }
  });
});

describe("asking an answered question again, after the chat changed topic", () => {
  const LEAVE = "How much leave do I get?";
  const PART_TIME = "And for part-timers?";
  const TRAVEL = "What can I spend on travel?";
  let turns = 0;

  /** One stored turn of Maya's; `history` is what the model was given before the question. */
  const say = async (body: Record<string, unknown>) =>
    ask(sessionEnv, { ...FIRST, cookie: maya, body: { requestId: `ask-again-${(turns += 1)}`, ...body } });

  async function chatThatMovedOn() {
    const leave = await say({ question: LEAVE });
    const conversationId = leave.body.conversationId;
    const partTime = await say({ question: PART_TIME, conversationId });
    const travel = await say({ question: TRAVEL, conversationId });
    return { conversationId, leave, partTime, travel };
  }
  const again = (conversationId: string, repeatOfMessageId: string) => ({
    question: "text the browser sent",
    conversationId,
    repeatOfMessageId,
  });

  it("reads it against the turns before it, also when the copy is asked again, and the next follow-up against the newest", async () => {
    const { conversationId, partTime } = await chatThatMovedOn();
    const repeated = await say(again(conversationId, partTime.body.assistantMessageId));
    expect(repeated.history).toContain(LEAVE);
    expect(repeated.history).toContain(PART_TIME);
    expect(repeated.history).not.toContain(TRAVEL);
    expect(repeated.history).not.toContain("text the browser sent");

    const copy = await say(again(conversationId, repeated.body.assistantMessageId));
    expect(copy.history).toContain(LEAVE);
    expect(copy.history).not.toContain(TRAVEL);

    const next = await say({ question: "And for interns?", conversationId });
    expect(next.history).toContain(TRAVEL);
    expect(next.history.lastIndexOf(PART_TIME)).toBeGreaterThan(next.history.indexOf(TRAVEL));

    const stored = (await (await call(`/conversations/${conversationId}`, maya)).json()) as { turns: { question: string }[] };
    expect(stored.turns.map((turn) => turn.question)).toEqual([LEAVE, PART_TIME, TRAVEL, PART_TIME, PART_TIME, "And for interns?"]);
  });

  it("keeps the order the questions were asked in when an earlier one was answered late", async () => {
    const { conversationId, leave, partTime } = await chatThatMovedOn();
    // The chat's first question, answered only now.
    await env.OPERATIONS_DB.batch([
      env.OPERATIONS_DB.prepare(
        `INSERT INTO messages (id, conversation_id, role, content, status, created_at, updated_at)
         VALUES ('ask-again-early-q', ?, 'user', 'Who runs payroll?', 'completed', 1, 1)`,
      ).bind(conversationId),
      env.OPERATIONS_DB.prepare(
        `INSERT INTO messages (id, conversation_id, role, content, status, answer_type, parent_user_message_id, created_at, updated_at)
         VALUES ('ask-again-early-a', ?, 'assistant', 'Finance runs payroll.', 'completed', 'grounded', 'ask-again-early-q', ?, 1)`,
      ).bind(conversationId, Date.now() + 1_000),
    ]);
    const { history } = await say(again(conversationId, partTime.body.assistantMessageId));
    expect(history.indexOf("Who runs payroll?")).toBeGreaterThan(-1);
    expect(history.indexOf("Who runs payroll?")).toBeLessThan(history.indexOf(LEAVE));

    // A question with only that one before it.
    const opening = await say(again(conversationId, leave.body.assistantMessageId));
    expect(opening.history).toContain("Who runs payroll?");
    expect(opening.history).not.toContain(PART_TIME);
  });

  /** A turn refused because another answer is running: stored as failed. Its message id. */
  async function refusedAsBusy(conversationId: string, requestId: string, body: Record<string, unknown>) {
    const lock = env.CONVERSATION.getByName(conversationId);
    await lock.acquire("another-run");
    expect((await call("/turns", maya, { json: { ...body, conversationId, requestId } })).status).toBe(429);
    await lock.release("another-run");
    const failed = await env.OPERATIONS_DB.prepare(`SELECT id FROM messages WHERE request_id = ?`).bind(requestId).first<{ id: string }>();
    return failed!.id;
  }

  it("keeps its place in the topic when it was refused behind a running answer and then retried", async () => {
    const { conversationId, partTime } = await chatThatMovedOn();
    const failed = await refusedAsBusy(conversationId, "ask-again-busy", again(conversationId, partTime.body.assistantMessageId));
    const retried = await say({ retryOfMessageId: failed });
    expect(retried.history).toContain(LEAVE);
    expect(retried.history).not.toContain(TRAVEL);
  });

  it.each([
    ["after the chat changed topic", true],
    ["with no turn after it", false],
  ])("reads the retry of a failed follow-up where its question stands, %s", async (_name, movedOn) => {
    const leave = await say({ question: LEAVE });
    const conversationId = leave.body.conversationId;
    const failedRequest = `failed-follow-up-${movedOn}`;
    const failed = await refusedAsBusy(conversationId, failedRequest, { question: PART_TIME });
    if (movedOn) await say({ question: TRAVEL, conversationId });

    const retried = await say({ retryOfMessageId: failed, requestId: `${failedRequest}-retry` });
    expect(retried.history).toContain(LEAVE);
    expect(retried.history).toContain(PART_TIME);
    expect(retried.history).not.toContain(TRAVEL);
    // Its request id is still bound to the question alone, as claims stored before were.
    const claims = await env.OPERATIONS_DB.prepare(`SELECT DISTINCT payload_digest FROM request_id_claims WHERE request_id IN (?, ?)`)
      .bind(failedRequest, `${failedRequest}-retry`)
      .all();
    expect(claims.results).toHaveLength(1);
  });

  it("replays one request id, and refuses that id for another question to repeat", async () => {
    const { conversationId, leave, partTime } = await chatThatMovedOn();
    // The same words, asked in two places.
    const twin = await say({ question: PART_TIME, conversationId });
    const send = (id: string) => call("/turns", maya, { json: { ...again(conversationId, id), requestId: "ask-again-same" } });
    const one = (await (await send(partTime.body.assistantMessageId)).json()) as { assistantMessageId: string };
    const two = (await (await send(partTime.body.assistantMessageId)).json()) as { assistantMessageId: string };
    expect(two.assistantMessageId).toBe(one.assistantMessageId);
    expect((await send(twin.body.assistantMessageId)).ok).toBe(false);
    expect((await send(leave.body.assistantMessageId)).ok).toBe(false);
  });

  it("refuses a message outside this person's conversation, one with no answer and a malformed request, and stores nothing", async () => {
    const { conversationId, partTime } = await chatThatMovedOn();
    const other = await say({ question: LEAVE });
    const count = () => env.OPERATIONS_DB.prepare(`SELECT COUNT(*) AS n FROM messages`).first<{ n: number }>();
    const id = partTime.body.assistantMessageId;
    await env.OPERATIONS_DB.prepare(
      `INSERT INTO messages (id, conversation_id, role, content, status, error_code, parent_user_message_id, created_at, updated_at)
       SELECT 'ask-again-failed', conversation_id, 'assistant', '', 'failed', 'CANCELLED', parent_user_message_id, 1, 1 FROM messages WHERE id = ?`,
    )
      .bind(id)
      .run();
    const before = await count();
    const cases: Array<[number, string, Record<string, unknown>]> = [
      [404, financeManager, again(conversationId, id)],
      [404, maya, again(other.body.conversationId, id)],
      [404, maya, again(conversationId, "m-no-such-message")],
      [400, maya, again(conversationId, "ask-again-failed")],
      [400, maya, { question: "q", repeatOfMessageId: id }],
      [400, maya, { ...again(conversationId, id), repeatOfMessageId: { $ne: 1 } }],
      [400, maya, { ...again(conversationId, id), retryOfMessageId: "ask-again-failed" }],
    ];
    for (const [index, [status, cookie, json]] of cases.entries()) {
      const response = await call("/turns", cookie, { json: { ...json, requestId: `ask-again-refused-${index}` } });
      expect([index, response.status]).toEqual([index, status]);
    }
    expect(await count()).toEqual(before);
  });
});
