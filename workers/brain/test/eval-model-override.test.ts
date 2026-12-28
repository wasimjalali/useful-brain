import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, afterEach, describe, expect, it } from "vitest";

import { CHAT_MODEL_ID } from "../../../src/lib/models/selection";
import worker from "../src";
import { seedChatCorpus } from "./chat-helpers";
import { generateSigning, jwksResponse, signToken } from "./jwt";
import { seedPrincipals } from "./seed";

const IncomingRequest = Request<unknown, IncomingRequestCfProperties>;

let originalFetch: typeof fetch;
let signing: Awaited<ReturnType<typeof generateSigning>>;

beforeAll(async () => {
  signing = await generateSigning();
});

beforeEach(async () => {
  await seedPrincipals();
  originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.includes("/cdn-cgi/access/certs")) {
      return jwksResponse([signing.jwk]);
    }
    return originalFetch(input, init);
  };
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

const loopbackEnv = {
  ...env,
  IDENTITY_MODE: "loopback",
  LOOPBACK_RUNTIME: "true",
  LOOPBACK_SUBJECT: "dev@localhost",
};

async function fetchWorker(request: Request, workerEnv: typeof env = env): Promise<Response> {
  const ctx = createExecutionContext();
  const response = await worker.fetch(request, workerEnv, ctx);
  await waitOnExecutionContext(ctx);
  return response;
}

function turnRequest(body: Record<string, unknown>, headers: Record<string, string> = {}) {
  return new IncomingRequest("https://brain.internal/turns", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

describe("eval-only chat model override on /turns", () => {
  it("fails closed on evalModel outside loopback identity mode", async () => {
    const token = await signToken(signing.privateKey, signing.kid);
    const response = await fetchWorker(
      turnRequest(
        {
          question: "What are the final pay rules?",
          requestId: "turn-eval-model-access",
          evalModel: CHAT_MODEL_ID,
        },
        { "cf-access-jwt-assertion": token },
      ),
    );
    expect(response.status).toBe(403);
  });

  it("rejects an unapproved model id in loopback mode", async () => {
    const unapproved = await fetchWorker(
      turnRequest({
        question: "What are the final pay rules?",
        requestId: "turn-eval-model-invalid-1",
        evalModel: "@cf/openai/gpt-oss-120b",
      }),
      loopbackEnv,
    );
    const nonString = await fetchWorker(
      turnRequest({
        question: "What are the final pay rules?",
        requestId: "turn-eval-model-invalid-2",
        evalModel: 42,
      }),
      loopbackEnv,
    );
    expect(unapproved.status).toBe(400);
    expect(nonString.status).toBe(400);
  });

  it("accepts an approved candidate in loopback mode", async () => {
    // The workerd test env has no AI binding, so the turn answers on the
    // faux provider; which model actually answered is verified fail-closed
    // by the live eval harness against the response's answerModel.
    const response = await fetchWorker(
      turnRequest({
        question: "What are the final pay rules?",
        requestId: "turn-eval-model-valid",
        persistConversation: false,
        evalModel: "@cf/google/gemma-4-26b-a4b-it",
      }),
      loopbackEnv,
    );
    expect(response.status).toBe(200);
  });
});

describe("eval-only reasoning effort on /turns", () => {
  const turn = (requestId: string, extra: Record<string, unknown>) => ({
    question: "What are the final pay rules?",
    requestId,
    persistConversation: false,
    ...extra,
  });

  it("fails closed outside loopback identity mode", async () => {
    const token = await signToken(signing.privateKey, signing.kid);
    const response = await fetchWorker(
      turnRequest(turn("turn-effort-access", { evalReasoningEffort: "low" }), { "cf-access-jwt-assertion": token }),
    );
    expect(response.status).toBe(403);
  });

  it.each([
    ["an effort evals don't run", { evalReasoningEffort: "max" }],
    ["another candidate's model", { evalReasoningEffort: "low", evalModel: "@cf/google/gemma-4-26b-a4b-it" }],
  ])("rejects %s in loopback mode", async (_name, extra) => {
    expect((await fetchWorker(turnRequest(turn("turn-effort-invalid", extra)), loopbackEnv)).status).toBe(400);
  });

  it("reports the effort in the turn's configuration version", async () => {
    const versions: string[] = [];
    for (const extra of [{}, { evalReasoningEffort: "low" }]) {
      const response = await fetchWorker(turnRequest(turn(`turn-effort-${versions.length}`, extra)), loopbackEnv);
      expect(response.status).toBe(200);
      versions.push(((await response.json()) as { retrievalConfigVersion: string }).retrievalConfigVersion);
    }
    expect(versions[0]).toMatch(/\|effort-high$/);
    expect(versions[1]).toMatch(/\|effort-low$/);
  });

  it("sends the effort with the agent loop's calls, and never with the citation repair", async () => {
    await seedChatCorpus();
    const chats: Array<Record<string, unknown>> = [];
    // The model searches once, then writes an uncited draft, which the repair call follows.
    const run = async (_model: string, input: Record<string, unknown>) => {
      if ("contexts" in input) {
        return { response: (input.contexts as unknown[]).map((_, id) => ({ id, score: 0.9 })) };
      }
      chats.push(input);
      const search = { id: "call-1", type: "function", function: { name: "search_knowledge", arguments: '{"query":"leave"}' } };
      const message = chats.length === 1 ? { content: null, tool_calls: [search] } : { content: "The handbook covers leave." };
      return { choices: [{ finish_reason: chats.length === 1 ? "tool_calls" : "stop", message }] };
    };
    const response = await fetchWorker(
      turnRequest(turn("turn-effort-sent", { question: "How does leave work at Brightwell?", evalReasoningEffort: "low" })),
      { ...loopbackEnv, AI: { run } } as unknown as typeof env,
    );
    expect(response.status).toBe(200);
    const loop = chats.filter((input) => "tools" in input);
    const repair = chats.filter((input) => !("tools" in input));
    expect(loop.map((input) => input.reasoning_effort)).toEqual(["low", "low"]);
    expect(repair.length).toBeGreaterThan(0);
    for (const input of repair) {
      expect(input).not.toHaveProperty("reasoning_effort");
      expect(input).toMatchObject({ chat_template_kwargs: { enable_thinking: false } });
    }
  });
});
