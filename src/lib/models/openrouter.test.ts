import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { readImageText } from "../ingest/vision";
import { MODELS, routeOf } from "./models";
import { createOpenRouterRunner, OpenRouterError, waitingOutLimits } from "./openrouter";
import { withStreamedChat } from "./streamed-chat";
import { usageFromChatResponse } from "./token-usage";
import { parseWorkersAiChatMessage } from "./workers-ai-chat";

const KEY = "made-up-key-for-this-test";
const QUESTION = "How long is Brightwell's parental leave?";
const CHAT = { messages: [{ role: "user", content: QUESTION }] };

type Sent = { url: string; init: RequestInit; headers: Headers; body: Record<string, unknown> };

/** OpenRouter answering with one reply, and what it was sent. */
function openRouter(reply: () => Response | Promise<Response>) {
  const sent: Sent[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    sent.push({ url, init, headers: new Headers(init.headers), body: JSON.parse(String(init.body)) as Record<string, unknown> });
    return reply();
  }) as unknown as typeof fetch;
  return { sent, runner: createOpenRouterRunner({ apiKey: KEY, fetch: fetchImpl }) };
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
const sse = (text: string) => new Response(text, { headers: { "content-type": "text/event-stream" } });
const answered = () => json({ choices: [{ finish_reason: "stop", message: { role: "assistant", content: "16 weeks." } }] });

const failure = async (reply: () => Response, request: Record<string, unknown> = CHAT) =>
  openRouter(reply).runner.run(MODELS.answer.id, request).then(
    () => expect.fail("the call should have failed"),
    (error: unknown) => error as OpenRouterError,
  );

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("a request to OpenRouter", () => {
  it.each([
    ["/chat/completions", MODELS.answer, CHAT],
    ["/embeddings", MODELS.embedding, { input: ["Leave policy"] }],
    ["/rerank", MODELS.rerank, { query: QUESTION, documents: ["Leave policy"] }],
  ])("to %s for %o may only go to our providers, and to none that keeps it", async (path, model, request) => {
    const { sent, runner } = openRouter(answered);
    await runner.run(model.id, request);
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toBe(`https://openrouter.ai/api/v1${path}`);
    expect(sent[0].body).toMatchObject({ ...request, model: model.id, provider: { ...routeOf(model.id), only: model.providers, zdr: true, data_collection: "deny" } });
  });

  it("reads a picture as it was tested, and only where it was", async () => {
    const { sent, runner } = openRouter(answered);
    expect(await readImageText(runner, "image/png", new Uint8Array([1, 2, 3]))).toBe("16 weeks.");
    const { body } = sent[0];
    expect(body).toMatchObject({ model: MODELS.pictures.id, temperature: 0, max_tokens: 4_096, reasoning: { effort: "none" } });
    expect(body).not.toHaveProperty("max_completion_tokens");
    expect(body.provider).toMatchObject({ only: ["friendli", "crusoe/fp8"], order: ["friendli", "crusoe/fp8"], zdr: true, data_collection: "deny" });
  });

  it("turns every plugin off in a chat call, also when a caller asks for one", async () => {
    const off = ["web", "file-parser", "response-healing", "context-compression", "armor"].map((id) => ({ id, enabled: false }));
    const { sent, runner } = openRouter(answered);
    for (const model of [MODELS.answer.id, MODELS.pictures.id, "somebody/else"]) {
      await runner.run(model, { ...CHAT, plugins: [{ id: "web" }] });
    }
    for (const { body } of sent) expect(body.plugins).toEqual(off);
  });

  it("never reaches a spot or fast version of a provider it allows", async () => {
    const { sent, runner } = openRouter(answered);
    await runner.run(MODELS.answer.id, CHAT);
    expect(sent[0].body).toMatchObject({ provider: { ignore: ["together/spot"] }, service_tier: "default" });
  });

  it("lets a caller narrow the providers, and never lift the privacy rules", async () => {
    const { sent, runner } = openRouter(answered);
    await runner.run(MODELS.answer.id, { ...CHAT, provider: { only: ["deepinfra/fp8"], zdr: false, data_collection: "allow" } });
    await runner.run("somebody/else", CHAT);
    expect(sent[0].body.provider).toEqual({ ...routeOf(MODELS.answer.id), only: ["deepinfra/fp8"], zdr: true, data_collection: "deny" });
    expect(sent[1].body.provider).toEqual({ zdr: true, data_collection: "deny" });
  });

  it("carries the key in one header and names no person, company or app", async () => {
    const { sent, runner } = openRouter(answered);
    await runner.run(MODELS.answer.id, { ...CHAT, reasoning: { effort: "high" } });
    expect([...sent[0].headers]).toEqual([["authorization", `Bearer ${KEY}`], ["content-type", "application/json"]]);
    expect(Object.keys(sent[0].body).sort()).toEqual(["messages", "model", "plugins", "provider", "reasoning", "service_tier"]);
    expect(sent[0].body).toMatchObject({ reasoning: { effort: "high", exclude: true }, service_tier: "default" });
    expect(sent[0].init.redirect).toBe("manual");
  });
});

describe("a failed call", () => {
  const error = (code: number, limit_source?: string) => json({ error: { code, message: `about "${QUESTION}"`, metadata: { limit_source } } }, code);

  it.each([
    ["a refused key", error(401), "key_refused"],
    ["no credits", error(402, "openrouter_credits"), "credits_used_up"],
    ["a 402 that only waits for running calls", error(402, "openrouter_in_flight_budget"), "rate_limited"],
    ["the key's own limit", error(403, "openrouter_key_limit"), "credits_used_up"],
    ["a request it won't serve", error(403), "request_refused"],
    ["no provider under our rules", error(404), "no_provider"],
    ["every provider busy", error(503), "no_provider"],
    ["too many requests", error(429), "rate_limited"],
    ["a provider that took too long", error(504), "timeout"],
    ["a page that isn't JSON", new Response("<html>Bad gateway</html>", { status: 502 }), "last_call_failed"],
    ["a redirect", new Response(null, { status: 307, headers: { location: "https://example.com" } }), "last_call_failed"],
    ["an error in a 200", json({ error: { code: 429, message: QUESTION } }), "rate_limited"],
    ["an error beside half an answer", json({ choices: [{ finish_reason: "error", error: { code: 502, message: QUESTION }, message: { content: "16" } }] }), "last_call_failed"],
    ["a reply cut in the middle", new Response(`{"choices":[{"message":{"content":"${QUESTION}`), "last_call_failed"],
  ])("tells %s apart, and never repeats the request or the key", async (_name, reply, code) => {
    const failed = await failure(() => reply);
    expect(failed).toBeInstanceOf(OpenRouterError);
    expect(failed.code).toBe(code);
    const lines = logged.mock.calls.flat().map(String).join(" ");
    expect(lines).toContain(`"code":"${code}"`);
    for (const text of [lines, failed.message, String(failed.cause)]) {
      expect(text).not.toContain("parental");
      expect(text).not.toContain(KEY);
    }
  });

  it.each([
    [
      "our own time limit",
      "timeout",
      (runner: ReturnType<typeof openRouter>["runner"]) => {
        vi.spyOn(AbortSignal, "timeout").mockReturnValue(AbortSignal.abort(new DOMException("too slow", "TimeoutError")));
        return runner.run(MODELS.answer.id, CHAT);
      },
    ],
    [
      "a key that can't go in a header",
      "last_call_failed",
      () => createOpenRouterRunner({ apiKey: `${KEY}\nx` }).run(MODELS.answer.id, CHAT),
    ],
  ] as const)("keeps the key out of the log and the error on %s", async (_name, code, call) => {
    // The worst a platform could say: the whole request.
    const { runner } = openRouter(() => Promise.reject(new TypeError(`fetch failed: ${KEY} ${QUESTION}`)));
    const failed = await call(runner).then(
      () => expect.fail("the call should have failed"),
      (error: unknown) => error as Error,
    );
    const lines = logged.mock.calls.flat().map(String).join(" ");
    expect(lines).toContain(`"code":"${code}"`);
    for (const text of [lines, String(failed.stack), JSON.stringify(failed), String(failed.cause)]) expect(text).not.toContain(KEY);
  });

  it("says how long to wait when OpenRouter does", async () => {
    expect((await failure(() => json({ error: { code: 429 } }, 429, { "retry-after": "30" }))).retryAfterSeconds).toBe(30);
    expect((await failure(() => json({ error: { code: 429 } }, 429))).retryAfterSeconds).toBeNull();
  });

  it("is asked for once", async () => {
    const { sent, runner } = openRouter(() => json({ error: { code: 503 } }, 503));
    await expect(runner.run(MODELS.answer.id, CHAT)).rejects.toThrow("openrouter no_provider");
    expect(sent).toHaveLength(1);
  });

  it("is a failed call when the network is down", async () => {
    const { runner } = openRouter(() => Promise.reject(new TypeError("Network connection lost.")));
    await expect(runner.run(MODELS.answer.id, CHAT)).rejects.toMatchObject({ code: "last_call_failed", status: null });
  });

  it("keeps the caller's own reason when they stopped it, and logs nothing", async () => {
    const stop = new AbortController();
    const { runner } = openRouter(() => {
      stop.abort();
      return Promise.reject(new TypeError("aborted"));
    });
    await expect(runner.run(MODELS.answer.id, CHAT, { signal: stop.signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(logged).not.toHaveBeenCalled();
  });
});

describe("a streamed answer", () => {
  const event = (value: unknown) => `data: ${JSON.stringify(value)}\n\n`;
  const delta = (part: unknown, finish_reason: string | null = null) => event({ choices: [{ index: 0, delta: part, finish_reason }] });
  /** As the docs show the last event: the finish comes again, with the usage. */
  const usage = { prompt_tokens: 900, completion_tokens: 40, cost: 0.00021, prompt_tokens_details: { cached_tokens: 200 }, completion_tokens_details: { reasoning_tokens: 25 } };
  const end = (finish: string) =>
    delta({ content: "", role: "assistant" }, finish) + event({ choices: [{ index: 0, delta: { content: "", role: "assistant" }, finish_reason: finish }], usage }) + "data: [DONE]\n\n";

  const stream = (text: string, seen: string[] = []) => {
    const { sent, runner } = openRouter(() => sse(text));
    return { sent, seen, reply: withStreamedChat(runner).run(MODELS.answer.id, { ...CHAT, stream: false }, { onText: (piece) => seen.push(piece) }) };
  };

  it("arrives piece by piece, past the comments that keep it open, and ends with its usage", async () => {
    const first = event({ provider: "DeepInfra", choices: [{ index: 0, delta: { role: "assistant", content: "" }, finish_reason: null }] });
    const { sent, seen, reply } = stream(`${first}: OPENROUTER PROCESSING\n\n${delta({ content: "16 " })}: OPENROUTER PROCESSING\n\n${delta({ content: "weeks." })}${end("stop")}`);
    const body = await reply;
    expect(sent[0].body.stream).toBe(true);
    expect(body).toMatchObject({ provider: "DeepInfra" });
    expect(seen).toEqual(["16 ", "weeks."]);
    expect(parseWorkersAiChatMessage(body, "m")).toMatchObject({ content: [{ type: "text", text: "16 weeks." }], stopReason: "stop" });
    expect(usageFromChatResponse(body)).toMatchObject({ inputTokens: 900, outputTokens: 40, cachedTokens: 200, reasoningTokens: 25 });
  });

  it("puts a tool call back together from its pieces", async () => {
    const call = (part: unknown) => delta({ role: "assistant", content: null, tool_calls: [{ index: 0, ...(part as object) }] });
    const { reply } = stream(
      call({ id: "call_1", type: "function", function: { name: "search_knowledge", arguments: "" } }) +
        call({ function: { arguments: '{"query":"parental' } }) +
        call({ function: { arguments: ' leave"}' } }) +
        end("tool_calls"),
    );
    expect(parseWorkersAiChatMessage(await reply, "m")).toMatchObject({
      stopReason: "toolUse",
      content: [{ type: "toolCall", id: "call_1", name: "search_knowledge", arguments: { query: "parental leave" } }],
    });
  });

  it("fails with OpenRouter's code when the provider breaks off in the middle", async () => {
    const { reply } = stream(
      delta({ content: "16 " }) + event({ error: { code: 429, message: QUESTION, metadata: { error_type: "rate_limit_exceeded" } }, choices: [{ index: 0, delta: { content: "" }, finish_reason: "error" }] }),
    );
    await expect(reply).rejects.toMatchObject({ code: "rate_limited" });
    expect(logged.mock.calls.flat().map(String).join(" ")).toContain('"code":"rate_limited"');
  });

  it.each([
    ["is cut between two pieces", delta({ content: "16 " })],
    ["is cut inside a piece", `${delta({ content: "16 " })}data: {"choices":[{"delta":{"content":"${QUESTION}`],
  ])("fails when it %s, and never quotes it", async (_name, text) => {
    const error = await stream(text).reply.then(() => expect.fail("the stream should have failed"), (failed: unknown) => failed as Error);
    expect(error.message).toMatch(/^chat stream/);
    expect(error.message).not.toContain("parental");
  });

  it("fails with its status when it never starts", async () => {
    const { runner } = openRouter(() => json({ error: { code: 402, message: "Insufficient credits" } }, 402));
    await expect(withStreamedChat(runner).run(MODELS.answer.id, CHAT, { onText: () => undefined })).rejects.toMatchObject({ code: "credits_used_up" });
  });
});

describe("waitingOutLimits", () => {
  const waits = async (error: unknown) => {
    const waited: number[] = [];
    const runner = waitingOutLimits({ run: async () => Promise.reject(error) }, async (ms) => void waited.push(ms));
    await expect(runner.run("m", {})).rejects.toBe(error);
    return waited;
  };

  it("fails only once OpenRouter takes calls again, and never waits longer than a minute", async () => {
    expect(await waits(new OpenRouterError("rate_limited", 429, 12))).toEqual([12_000]);
    expect(await waits(new OpenRouterError("rate_limited", 429, 600))).toEqual([]);
    expect(await waits(new OpenRouterError("key_refused", 401))).toEqual([]);
    expect(await waits(new Error("down"))).toEqual([]);
  });
});
