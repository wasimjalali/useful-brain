import { env } from "cloudflare:workers";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { executeTurn } from "../../../src/lib/brain/execute-turn";
import { WorkerCancelledError } from "../../../src/lib/cf/worker-errors";
import { createPendingTurn, failTurn, recordStoppedTurnUsage } from "../../../src/lib/store/conversations";
import { loadTokenUsage } from "../../../src/lib/store/token-usage-metrics";
import { aborted } from "./aborted";
import { MAYA, PRIYA, recordingLock, seedChatCorpus } from "./chat-helpers";
import { seedPersonas, seedPrincipals } from "./seed";

// Each answer stores the tokens its turn spent over every chat call (the
// agent loop, citation repair and coverage): a figure the provider didn't
// report stays NULL, never 0.

beforeAll(async () => {
  await seedPrincipals();
  await seedPersonas();
  await seedChatCorpus();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

type Usage = Record<string, unknown> | undefined;

/** A chat reply: one search first, then `final` on every later chat call. */
function chatReply(call: number, usage: Usage, final = "The handbook covers leave.") {
  const message =
    call === 1
      ? {
          content: null,
          tool_calls: [
            {
              id: "call-1",
              type: "function",
              function: { name: "search_knowledge", arguments: '{"query":"leave"}' },
            },
          ],
        }
      : { content: final };
  return {
    choices: [{ finish_reason: call === 1 ? "tool_calls" : "stop", message }],
    ...(usage ? { usage } : {}),
  };
}

/** Workers AI: the reranker answers; every chat-shaped call is counted and replied to. */
function workersAi(usage: Usage) {
  let chatCalls = 0;
  const run = vi.fn(async (_model: string, input: Record<string, unknown>) => {
    if (typeof input.query === "string" && "contexts" in input) {
      const contexts = input.contexts as unknown[];
      return { response: contexts.map((_, id) => ({ id, score: 0.9 })) };
    }
    if ("messages" in input) {
      chatCalls += 1;
      return chatReply(chatCalls, usage);
    }
    throw new Error("unexpected Workers AI call");
  });
  return { run, chatCalls: () => chatCalls };
}

async function storedUsage(assistantMessageId: string) {
  return env.OPERATIONS_DB.prepare(
    `SELECT answer_model, input_tokens, output_tokens, cached_tokens, reasoning_tokens FROM messages WHERE id = ?`,
  )
    .bind(assistantMessageId)
    .first();
}

function turn(requestId: string, extra: Partial<Parameters<typeof executeTurn>[0]>) {
  return executeTurn({
    operations: env.OPERATIONS_DB,
    corpus: env.CORPUS_DB,
    lockFor: recordingLock([]),
    principal: MAYA,
    question: "How does leave work at Brightwell?",
    requestId,
    ...extra,
  });
}

describe("token usage per answer", () => {
  it("sums every chat call of the turn on Workers AI", async () => {
    const ai = workersAi({
      prompt_tokens: 100,
      completion_tokens: 10,
      prompt_tokens_details: { cached_tokens: 30 },
      completion_tokens_details: { reasoning_tokens: 4 },
    });
    const answer = await turn("tokens-workers-ai", { ai });
    const calls = ai.chatCalls();
    expect(calls).toBeGreaterThanOrEqual(2);
    expect(await storedUsage(answer.assistantMessageId!)).toEqual({
      answer_model: "@cf/deepseek-ai/deepseek-v4.1-flash-1214",
      input_tokens: 100 * calls,
      output_tokens: 10 * calls,
      cached_tokens: 30 * calls,
      reasoning_tokens: 4 * calls,
    });
  });

  it.each([
    ["an unsaved", false],
    ["a saved", true],
  ])("reports a repair call that failed behind %s answer, which would otherwise look like a weak answer", async (_name, persistConversation) => {
    const ai = workersAi(undefined);
    const run = vi.fn(async (model: string, input: Record<string, unknown>) => {
      // The third chat call is the citation repair of the uncited draft.
      if ("messages" in input && ai.chatCalls() === 2) {
        throw new Error("3040: Capacity temporarily exceeded, please try again.");
      }
      return ai.run(model, input);
    });
    const answer = await turn(`failed-repair-${persistConversation}`, { ai: { run }, persistConversation });
    expect(answer.failedModelCalls).toBe(1);
    expect(
      await turn(`no-failed-call-${persistConversation}`, { ai: workersAi(undefined), persistConversation }),
    ).not.toHaveProperty("failedModelCalls");
  });

  it("stores NULL, never 0, for figures the provider didn't report", async () => {
    const partial = await turn("tokens-partial", {
      ai: workersAi({ prompt_tokens: 100, completion_tokens: 10 }),
    });
    expect(await storedUsage(partial.assistantMessageId!)).toMatchObject({
      cached_tokens: null,
      reasoning_tokens: null,
    });
    const none = await turn("tokens-none", { ai: workersAi(undefined) });
    expect(await storedUsage(none.assistantMessageId!)).toMatchObject({
      input_tokens: null,
      output_tokens: null,
      cached_tokens: null,
      reasoning_tokens: null,
    });
    // No model at all (the scripted or faux runtime): nothing to report.
    const faux = await turn("tokens-faux", {});
    expect(await storedUsage(faux.assistantMessageId!)).toMatchObject({
      input_tokens: null,
      output_tokens: null,
    });
  });

  it("keeps the tokens of a turn that failed after a model call, and nothing for one that failed before", async () => {
    const usageNow = () => loadTokenUsage(env.OPERATIONS_DB, Date.now(), MAYA.id);
    const before = await usageNow();

    // The turn lock is taken, so this one fails before any model call.
    const busy = () => ({
      acquire: async () => ({ ok: false as const }),
      cancelled: async () => false,
      release: async () => ({ ok: true as const }),
    });
    await expect(
      turn("tokens-failed-before", { ai: workersAi(undefined), lockFor: busy as never }),
    ).rejects.toThrow();
    expect(await usageNow()).toEqual(before);

    // The first call searches; the drafting call after it fails.
    const ai = workersAi({ prompt_tokens: 100, completion_tokens: 10 });
    const run = async (model: string, input: Record<string, unknown>) => {
      if ("messages" in input && ai.chatCalls() === 1) {
        throw new Error("3040: Capacity temporarily exceeded, please try again.");
      }
      return ai.run(model, input);
    };
    await expect(turn("tokens-failed-after", { ai: { run } })).rejects.toThrow();
    const after = await usageNow();
    const model = "@cf/deepseek-ai/deepseek-v4.1-flash-1214";
    const inputOf = (usage: typeof after) => usage.byModel.find((row) => row.model === model)?.inputTokens ?? 0;
    expect(inputOf(after) - inputOf(before)).toBe(100);
    expect(after.unreported).toBe(before.unreported);
  });

  it("counts a turn whose model calls all errored as unreported, never as free", async () => {
    const usageNow = () => loadTokenUsage(env.OPERATIONS_DB, Date.now(), MAYA.id);
    const before = await usageNow();
    const ai = workersAi(undefined);
    const run = async (model: string, input: Record<string, unknown>) => {
      if ("messages" in input) {
        throw new Error("3040: Capacity temporarily exceeded, please try again.");
      }
      return ai.run(model, input);
    };
    await expect(turn("tokens-all-calls-errored", { ai: { run } })).rejects.toThrow();
    const after = await usageNow();
    expect(after.unreported).toBe(before.unreported + 1);
    expect(after.byModel).toEqual(before.byModel);
  });

  describe("an answer someone stopped", () => {
    const MODEL = "@cf/deepseek-ai/deepseek-v4.1-flash-1214";
    const usageNow = () => loadTokenUsage(env.OPERATIONS_DB, Date.now(), MAYA.id);
    const storedRow = (requestId: string) =>
      env.OPERATIONS_DB.prepare(`SELECT * FROM messages WHERE request_id = ? AND role = 'assistant'`)
        .bind(requestId)
        .first<Record<string, unknown> & { id: string; conversation_id: string }>();

    /** What Brain's cancel route does: marks the turn failed at once, then tells the lock. Returns the row it left. */
    async function stop(requestId: string) {
      const { id, conversation_id } = (await storedRow(requestId))!;
      await failTurn(env.OPERATIONS_DB, {
        assistantMessageId: id,
        ownerPrincipalId: MAYA.id,
        errorCode: "CANCELLED",
        now: 1_000,
      });
      const row = await storedRow(requestId);
      await env.CONVERSATION.getByName(conversation_id).cancel(id);
      return row;
    }

    /** Runs a turn that is stopped while its model call number `during` is out. */
    async function stoppedTurn(requestId: string, during: number, operations = env.OPERATIONS_DB) {
      const ai = workersAi({ prompt_tokens: 100, completion_tokens: 10 });
      let atStop: Awaited<ReturnType<typeof stop>> = null;
      const run = async (model: string, input: Record<string, unknown>, options?: { signal?: AbortSignal }) => {
        if ("messages" in input && ai.chatCalls() === during - 1) {
          atStop = await stop(requestId);
          await aborted(options?.signal);
        }
        return ai.run(model, input);
      };
      await expect(turn(requestId, { ai: { run }, operations })).rejects.toBeInstanceOf(WorkerCancelledError);
      return { atStop, after: await storedRow(requestId) };
    }

    it("keeps the tokens of the calls that answered, and changes nothing else on the turn", async () => {
      const before = await usageNow();
      const { atStop, after } = await stoppedTurn("tokens-stopped-second-call", 2);
      expect(after).toEqual({ ...atStop, answer_model: MODEL, input_tokens: 100, output_tokens: 10 });
      expect(after).toMatchObject({ status: "failed", error_code: "CANCELLED" });
      const usage = await usageNow();
      const inputOf = (read: typeof usage) => read.byModel.find((row) => row.model === MODEL)?.inputTokens ?? 0;
      expect(inputOf(usage) - inputOf(before)).toBe(100);
      expect(usage.unreported).toBe(before.unreported);
    });

    it("counts as unreported when the first call was stopped", async () => {
      const before = await usageNow();
      await stoppedTurn("tokens-stopped-first-call", 1);
      const usage = await usageNow();
      expect(usage.unreported).toBe(before.unreported + 1);
      expect(usage.byModel).toEqual(before.byModel);
    });

    it("logs a failed usage write and still ends as stopped", async () => {
      const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
      const operations = new Proxy(env.OPERATIONS_DB, {
        get(db, key) {
          if (key === "prepare") {
            return (sql: string) => {
              if (sql.includes("error_code = 'CANCELLED'") && sql.startsWith("UPDATE messages")) {
                throw new Error("D1 is down");
              }
              return db.prepare(sql);
            };
          }
          const value = Reflect.get(db, key);
          return typeof value === "function" ? value.bind(db) : value;
        },
      });
      try {
        const { atStop, after } = await stoppedTurn("tokens-stopped-write-fails", 2, operations);
        expect(after).toEqual(atStop);
        expect(logged).toHaveBeenCalledWith("stopped_turn_usage_write_failed");
      } finally {
        logged.mockRestore();
      }
    });

    it("writes once, only to the owner's own stopped turn", async () => {
      const record = (assistantMessageId: string, inputTokens: number, ownerPrincipalId = MAYA.id) =>
        recordStoppedTurnUsage(env.OPERATIONS_DB, {
          assistantMessageId,
          ownerPrincipalId,
          modelRun: {
            answerModel: MODEL,
            tokenUsage: { inputTokens, outputTokens: 1, cachedTokens: null, reasoningTokens: null },
          },
        });
      const start = async (requestId: string, errorCode?: string) => {
        const { assistantMessageId } = await createPendingTurn(env.OPERATIONS_DB, {
          ownerPrincipalId: MAYA.id,
          requestId,
          question: "How does leave work at Brightwell?",
          now: Date.now(),
        });
        if (errorCode) {
          await failTurn(env.OPERATIONS_DB, { assistantMessageId, ownerPrincipalId: MAYA.id, errorCode, now: Date.now() });
        }
        return assistantMessageId;
      };
      for (const [requestId, errorCode] of [["usage-pending"], ["usage-other-failure", "INTERNAL_ERROR"]]) {
        const id = await start(requestId, errorCode);
        const row = await storedRow(requestId);
        await record(id, 5);
        expect(await storedRow(requestId)).toEqual(row);
      }
      const id = await start("usage-stopped", "CANCELLED");
      await record(id, 5, PRIYA.id);
      expect(await storedUsage(id)).toMatchObject({ answer_model: null, input_tokens: null });
      await record(id, 5);
      await record(id, 9);
      expect(await storedUsage(id)).toMatchObject({ answer_model: MODEL, input_tokens: 5 });
    });
  });

  it("answers through the gateway on vertex-gateway, with Workers AI left to retrieval", async () => {
    let chatCalls = 0;
    const requests: Array<{ url: string; model: unknown }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body)) as { model: unknown };
        requests.push({ url: String(url), model: body.model });
        chatCalls += 1;
        return Response.json(
          chatReply(chatCalls, {
            prompt_tokens: 1000,
            completion_tokens: 50,
            prompt_tokens_details: { cached_tokens: 0 },
            completion_tokens_details: { reasoning_tokens: 20 },
          }),
        );
      }),
    );
    const ai = workersAi(undefined);
    const answer = await turn("tokens-vertex", {
      ai,
      chatBackend: {
        backend: "vertex-gateway",
        gateway: {
          accountId: "0123456789abcdef0123456789abcdef",
          gatewayId: "useful-brain",
          projectId: "brightwell-brain",
          location: "global",
          token: "gateway-run-token",
        },
      },
    });
    expect(ai.chatCalls()).toBe(0);
    expect(ai.run).toHaveBeenCalled();
    expect(chatCalls).toBeGreaterThanOrEqual(2);
    expect(new Set(requests.map((request) => request.model))).toEqual(new Set(["google/gemini-3.8-flash"]));
    expect(requests.every((request) => request.url.includes("/google-vertex-ai/v1/projects/brightwell-brain/"))).toBe(
      true,
    );
    expect(answer.answerModel).toBe("google/gemini-3.8-flash");
    expect(await storedUsage(answer.assistantMessageId!)).toEqual({
      answer_model: "google/gemini-3.8-flash",
      input_tokens: 1000 * chatCalls,
      output_tokens: 50 * chatCalls,
      cached_tokens: 0,
      reasoning_tokens: 20 * chatCalls,
    });
  });
});
