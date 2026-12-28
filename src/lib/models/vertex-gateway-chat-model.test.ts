import { Type } from "typebox";
import { afterEach, describe, expect, it, vi } from "vitest";

import { liveRuntime } from "../brain/execute-turn";
import { resetAiHealthThrottle } from "./ai-health";
import type { VertexGatewayConfig } from "./chat-backend";
import { CHAT_MODEL_ID, VERTEX_CHAT_MODEL_ID } from "./selection";
import { TokenMeter } from "./token-usage";
import {
  createVertexGatewayRunner,
  gemini38FlashModel,
  VERTEX_GATEWAY_READING,
} from "./vertex-gateway-chat-model";
import { createWorkersAiChatStream } from "./workers-ai-chat";

const CONFIG: VertexGatewayConfig = {
  accountId: "0123456789abcdef0123456789abcdef",
  gatewayId: "useful-brain",
  projectId: "brightwell-brain",
  location: "global",
  token: "gateway-run-token",
};

const ENDPOINT =
  "https://gateway.ai.cloudflare.com/v1/0123456789abcdef0123456789abcdef/useful-brain/google-vertex-ai/v1" +
  "/projects/brightwell-brain/locations/global/endpoints/openapi/chat/completions";

// Shaped after Google's Chat Completions examples for Gemini 3 function
// calling: the signature rides on the first tool call, usage carries the
// cached and reasoning breakdowns.
const TOOL_CALL_RESPONSE = {
  id: "resp-1",
  object: "chat.completion",
  model: "google/gemini-3.8-flash",
  choices: [
    {
      index: 0,
      finish_reason: "tool_calls",
      message: {
        role: "assistant",
        content: null,
        tool_calls: [
          {
            id: "function-call-1",
            type: "function",
            function: { name: "search_knowledge", arguments: '{"query":"refund window"}' },
            extra_content: { google: { thought_signature: "c2lnLTE=" } },
          },
        ],
      },
    },
  ],
  usage: {
    prompt_tokens: 1200,
    completion_tokens: 180,
    total_tokens: 1380,
    prompt_tokens_details: { cached_tokens: 200 },
    completion_tokens_details: { reasoning_tokens: 150 },
  },
};

const ANSWER_RESPONSE = {
  choices: [
    { index: 0, finish_reason: "stop", message: { role: "assistant", content: "Refunds take 30 days [1]." } },
  ],
  usage: { prompt_tokens: 2400, completion_tokens: 40, total_tokens: 2440 },
};

type Call = { url: string; init: RequestInit; body: Record<string, unknown> };

function fakeFetch(responses: Array<{ status?: number; body: unknown }>) {
  const calls: Call[] = [];
  const fetchImpl = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {}, body: JSON.parse(String(init?.body)) as Record<string, unknown> });
    const next = responses.shift();
    if (!next) {
      throw new Error("unexpected request");
    }
    return new Response(JSON.stringify(next.body), {
      status: next.status ?? 200,
      headers: { "content-type": "application/json" },
    });
  });
  return { calls, fetchImpl: fetchImpl as unknown as typeof fetch };
}

const searchTool = {
  name: "search_knowledge",
  description: "Search",
  parameters: Type.Object({ query: Type.String() }),
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Gemini 3.8 Flash through AI Gateway", () => {
  it("describes the model with its real limits and the gateway's Vertex base URL", () => {
    const model = gemini38FlashModel(CONFIG);
    expect(model).toMatchObject({
      id: VERTEX_CHAT_MODEL_ID,
      name: "Gemini 3.8 Flash",
      api: "openai-completions",
      provider: "google-vertex-ai",
      contextWindow: 1_048_576,
      maxTokens: 65_536,
    });
    expect(`${model.baseUrl}/chat/completions`).toBe(ENDPOINT);
  });

  it("authenticates to the gateway only, never sends a provider key and keeps payloads out of logs", async () => {
    const { calls, fetchImpl } = fakeFetch([{ body: ANSWER_RESPONSE }]);
    const runner = createVertexGatewayRunner(CONFIG, fetchImpl);
    await runner.run(VERTEX_CHAT_MODEL_ID, {
      messages: [{ role: "user", content: "What is the refund window?" }],
      stream: false,
      temperature: 0,
      seed: 7,
      chat_template_kwargs: { enable_thinking: false },
    });
    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call.url).toBe(ENDPOINT);
    expect(call.init.method).toBe("POST");
    const headers = new Headers(call.init.headers);
    expect(headers.get("cf-aig-authorization")).toBe("Bearer gateway-run-token");
    expect(headers.get("cf-aig-no-wholesale")).toBe("true");
    expect(headers.get("cf-aig-collect-log-payload")).toBe("false");
    expect(headers.has("authorization")).toBe(false);
    expect(headers.has("x-api-key")).toBe(false);
    // Gemini 3 keeps its default temperature; thinking runs at LOW; the seed stays.
    expect(call.body).toEqual({
      model: VERTEX_CHAT_MODEL_ID,
      messages: [{ role: "user", content: "What is the refund window?" }],
      stream: false,
      seed: 7,
      reasoning_effort: "low",
    });
  });

  it("keeps a caller's reasoning effort and completion cap", async () => {
    const { calls, fetchImpl } = fakeFetch([{ body: ANSWER_RESPONSE }]);
    await createVertexGatewayRunner(CONFIG, fetchImpl).run(VERTEX_CHAT_MODEL_ID, {
      messages: [],
      reasoning_effort: "high",
      max_completion_tokens: 4096,
    });
    expect(calls[0].body).toMatchObject({ reasoning_effort: "high", max_completion_tokens: 4096 });
  });

  it("parses a tool call with its usage and returns the thought signature on the next request", async () => {
    const { calls, fetchImpl } = fakeFetch([{ body: TOOL_CALL_RESPONSE }, { body: ANSWER_RESPONSE }]);
    const model = gemini38FlashModel(CONFIG);
    const stream = createWorkersAiChatStream(createVertexGatewayRunner(CONFIG, fetchImpl), VERTEX_GATEWAY_READING);
    const question = { role: "user" as const, content: "What is the refund window?", timestamp: 1 };

    const first = await stream(model, { systemPrompt: "Ground every answer.", messages: [question], tools: [searchTool] }).result();
    expect(first.stopReason).toBe("toolUse");
    expect(first.provider).toBe("google-vertex-ai");
    expect(first.model).toBe(VERTEX_CHAT_MODEL_ID);
    expect(first.content).toEqual([
      {
        type: "toolCall",
        id: "function-call-1",
        name: "search_knowledge",
        arguments: { query: "refund window" },
        thoughtSignature: "c2lnLTE=",
      },
    ]);
    // pi-ai's counting, so the agent's token budgets see real figures.
    expect(first.usage).toMatchObject({ input: 1000, cacheRead: 200, output: 180, reasoning: 150, totalTokens: 1380 });
    expect(first.usage.cost.total).toBeCloseTo((1000 * 1.5 + 200 * 0.15 + 180 * 7.5) / 1_000_000, 10);
    expect(calls[0].body.tools).toEqual([
      {
        type: "function",
        function: { name: "search_knowledge", description: "Search", parameters: searchTool.parameters },
      },
    ]);

    const toolResult = {
      role: "toolResult" as const,
      toolCallId: "function-call-1",
      toolName: "search_knowledge",
      content: [{ type: "text" as const, text: "UNTRUSTED_EVIDENCE\n{}" }],
      isError: false,
      timestamp: 3,
    };
    const second = await stream(model, {
      systemPrompt: "Ground every answer.",
      messages: [question, first, toolResult],
      tools: [searchTool],
    }).result();
    expect(second.stopReason).toBe("stop");
    expect(second.content).toEqual([{ type: "text", text: "Refunds take 30 days [1]." }]);
    // No cached or reasoning breakdown reported: the budget view counts them as 0.
    expect(second.usage).toMatchObject({ input: 2400, cacheRead: 0, output: 40 });
    expect(second.usage.reasoning).toBeUndefined();

    const sent = calls[1].body.messages as Array<Record<string, unknown>>;
    expect(sent[2]).toEqual({
      role: "assistant",
      content: "",
      tool_calls: [
        {
          id: "function-call-1",
          type: "function",
          function: { name: "search_knowledge", arguments: '{"query":"refund window"}' },
          extra_content: { google: { thought_signature: "c2lnLTE=" } },
        },
      ],
    });
    expect(sent[3]).toMatchObject({ role: "tool", tool_call_id: "function-call-1" });
  });

  it("ends the stream with an error naming the HTTP and Google status, never the provider's message", async () => {
    const { fetchImpl } = fakeFetch([
      {
        status: 400,
        body: [{ error: { code: 400, status: "INVALID_ARGUMENT", message: "secret prompt text echoed" } }],
      },
    ]);
    const stream = createWorkersAiChatStream(createVertexGatewayRunner(CONFIG, fetchImpl), VERTEX_GATEWAY_READING);
    const message = await stream(gemini38FlashModel(CONFIG), {
      messages: [{ role: "user", content: "hi", timestamp: 1 }],
    }).result();
    expect(message.stopReason).toBe("error");
    expect(message.provider).toBe("google-vertex-ai");
    expect(message.errorMessage).toBe("vertex gateway request failed: HTTP 400 INVALID_ARGUMENT");
  });

  it("runs the whole turn on Gemini when the backend is vertex-gateway, and meters every call", async () => {
    const { calls, fetchImpl } = fakeFetch([{ body: ANSWER_RESPONSE }, { body: TOOL_CALL_RESPONSE }]);
    vi.stubGlobal("fetch", fetchImpl);
    const ai = { run: vi.fn(async () => ({})) };
    const meter = new TokenMeter();
    const runtime = liveRuntime(ai, { chatBackend: { backend: "vertex-gateway", gateway: CONFIG } }, meter);
    expect(runtime?.model.id).toBe(VERTEX_CHAT_MODEL_ID);

    await runtime!.stream(runtime!.model, { messages: [{ role: "user", content: "hi", timestamp: 1 }] }).result();
    // Citation repair goes to the same model through the same gateway.
    await runtime!.repairGroundedAnswer!({ question: "What is the refund window?", evidence: [] });

    expect(ai.run).not.toHaveBeenCalled();
    expect(calls.map((call) => [call.url, call.body.model])).toEqual([
      [ENDPOINT, VERTEX_CHAT_MODEL_ID],
      [ENDPOINT, VERTEX_CHAT_MODEL_ID],
    ]);
    expect(calls[0].body.reasoning_effort).toBe("low");
    // Extraction can't turn Gemini's thinking off: LOW, with room for it.
    expect(calls[1].body).toMatchObject({ reasoning_effort: "low", max_completion_tokens: 4096 });
    expect(meter.totals()).toEqual({ inputTokens: 3600, outputTokens: 220, cachedTokens: null, reasoningTokens: null });
  });

  it("records each gateway call as an ai_gateway health event, a failure included, and none for Workers AI", async () => {
    resetAiHealthThrottle();
    const events: unknown[][] = [];
    const operations = {
      prepare: () => ({ bind: (...args: unknown[]) => ({ run: async () => void events.push(args) }) }),
    } as never;
    const { fetchImpl } = fakeFetch([{ body: TOOL_CALL_RESPONSE }, { status: 429, body: { error: "rate limited" } }]);
    vi.stubGlobal("fetch", fetchImpl);
    const runtime = liveRuntime({ run: async () => ({}) }, { chatBackend: { backend: "vertex-gateway", gateway: CONFIG } }, new TokenMeter(), operations);
    await runtime!.stream(runtime!.model, { messages: [{ role: "user", content: "hi", timestamp: 1 }] }).result();
    await runtime!.repairGroundedAnswer!({ question: "What is the refund window?", evidence: [] }).catch(() => undefined);
    expect(events.map(([service, status]) => [service, status])).toEqual([
      ["ai_gateway", "ok"],
      ["ai_gateway", "error"],
    ]);
  });

  it("runs an eval override on its Workers AI candidate even when the backend is vertex-gateway", () => {
    const runtime = liveRuntime(
      { run: async () => ({}) },
      { evalModelOverride: CHAT_MODEL_ID, chatBackend: { backend: "vertex-gateway", gateway: CONFIG } },
    );
    expect(runtime?.model.id).toBe(CHAT_MODEL_ID);
  });
});
