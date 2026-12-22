import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";

import worker from "../src";
import { seedChatCorpus, sessionEnv } from "./chat-helpers";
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
 * One /turns request whose model searches `query`, then writes `reply`. `modelInput` is everything Workers AI was sent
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
    if (typeof call.query === "string" && "contexts" in call) {
      return { response: (call.contexts as unknown[]).map((_, id) => ({ id, score: 0.9 - id * 0.01 })) };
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
    { ...workerEnv, AI: { run } } as unknown as typeof env,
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
