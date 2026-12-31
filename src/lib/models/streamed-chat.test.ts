import { describe, expect, it } from "vitest";

import { withStreamedChat } from "./streamed-chat";
import { usageFromChatResponse } from "./token-usage";
import { createWorkersAiChatStream, parseWorkersAiChatMessage } from "./workers-ai-chat";
import { workersAiChatModel } from "./workers-ai-chat-model";

const chunk = (delta: unknown, finish: string | null = null) => ({ choices: [{ index: 0, delta, finish_reason: finish }] });

/** The chunks as server-sent events, cut every `size` bytes. */
function body(chunks: unknown[], { size = 11, done = true } = {}): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(
    [...chunks.map((data) => `data: ${JSON.stringify(data)}\n\n`), ...(done ? ["data: [DONE]\n\n"] : [])].join(""),
  );
  let at = 0;
  return new ReadableStream({
    pull(controller) {
      if (at >= bytes.length) return controller.close();
      controller.enqueue(bytes.slice(at, (at += size)));
    },
  });
}

function runner(answer: unknown) {
  const calls: Array<{ input: Record<string, unknown>; options: unknown }> = [];
  return {
    calls,
    ai: withStreamedChat({
      run: async (_model, input, options) => {
        calls.push({ input, options });
        return answer;
      },
    }),
  };
}

describe("withStreamedChat", () => {
  it("hands over the text as it arrives and resolves with the whole message and its usage", async () => {
    const usage = { prompt_tokens: 12, completion_tokens: 5 };
    const { ai, calls } = runner(
      body([chunk({ role: "assistant", content: "" }), chunk({ reasoning_content: "hm" }), chunk({ content: "Größe " }), chunk({ content: "zählt." }), chunk({}, "stop"), { choices: [], usage }], { size: 3 }),
    );
    const seen: string[] = [];
    const response = await ai.run("m", { messages: [], stream: false }, { onText: (delta) => seen.push(delta) });
    expect(seen).toEqual(["Größe ", "zählt."]);
    expect(parseWorkersAiChatMessage(response, "m")).toMatchObject({ content: [{ type: "text", text: "Größe zählt." }], stopReason: "stop" });
    expect(usageFromChatResponse(response)).toMatchObject({ inputTokens: 12, outputTokens: 5 });
    expect(calls[0].input).toMatchObject({ stream: true, stream_options: { include_usage: true } });
    expect(calls[0].options).toEqual({});
  });

  it("puts tool calls that arrive in parts back together", async () => {
    const part = (index: number, id: string | undefined, name: string | undefined, args: string) =>
      chunk({ tool_calls: [{ index, ...(id ? { id } : {}), function: { ...(name ? { name } : {}), arguments: args } }] });
    const { ai } = runner(
      body([part(0, "a", "search_knowledge", ""), part(0, undefined, undefined, '{"query":'), part(0, undefined, undefined, '"leave"}'), part(1, "b", "search_knowledge", '{"query":"pay"}'), chunk({}, "tool_calls")]),
    );
    const message = parseWorkersAiChatMessage(await ai.run("m", {}, { onText: () => undefined }), "m");
    expect(message.stopReason).toBe("toolUse");
    expect(message.content).toEqual([
      { type: "toolCall", id: "a", name: "search_knowledge", arguments: { query: "leave" } },
      { type: "toolCall", id: "b", name: "search_knowledge", arguments: { query: "pay" } },
    ]);
  });

  it.each([
    ["ends without its end mark", body([chunk({ content: "Leave lasts" }, "stop")], { done: false })],
    ["ends before the model finished", body([chunk({ content: "Leave lasts" })])],
    ["reports an error", body([chunk({ content: "Leave" }), { error: { message: "overloaded" } }])],
  ])("fails when the stream %s", async (_label, answer) => {
    await expect(runner(answer).ai.run("m", {}, { onText: () => undefined })).rejects.toThrow(/chat stream|openrouter/);
  });

  it("stops reading on abort", async () => {
    const abort = new AbortController();
    let cancelled = false;
    const endless = new ReadableStream<Uint8Array>({
      pull: (controller) => controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(chunk({ content: "a" }))}\n\n`)),
      cancel: () => {
        cancelled = true;
      },
    });
    const seen: string[] = [];
    const call = runner(endless).ai.run("m", {}, {
      signal: abort.signal,
      onText: (delta) => {
        seen.push(delta);
        if (seen.length === 3) abort.abort();
      },
    });
    await expect(call).rejects.toThrow();
    expect(cancelled).toBe(true);
    expect(seen).toHaveLength(3);
  });

  it("cancels the model's stream without reading it when the signal is already aborted", async () => {
    const abort = new AbortController();
    abort.abort();
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      pull() {
        throw new Error("read past an aborted signal");
      },
      cancel: () => {
        cancelled = true;
      },
    }, { highWaterMark: 0 });
    await expect(
      runner(stream).ai.run("m", {}, { signal: abort.signal, onText: () => undefined }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(cancelled).toBe(true);
  });

  it("closes the model's stream when it can't be read on", async () => {
    let cancelled = false;
    const open = new ReadableStream<Uint8Array>({
      start: (controller) => controller.enqueue(new TextEncoder().encode('data: {"error":{"message":"overloaded"}}\n\n')),
      cancel: () => {
        cancelled = true;
      },
    });
    await expect(runner(open).ai.run("m", {}, { onText: () => undefined })).rejects.toThrow("openrouter last_call_failed");
    expect(cancelled).toBe(true);
  });

  it("leaves a call that doesn't ask for its text as it was", async () => {
    const { ai, calls } = runner({ data: [[1]] });
    const options = { signal: new AbortController().signal };
    expect(await ai.run("m", { text: ["a"] }, options)).toEqual({ data: [[1]] });
    expect(calls).toEqual([{ input: { text: ["a"] }, options }]);
  });
});

describe("a streamed chat model", () => {
  const events = async (streamText: boolean) => {
    const { ai, calls } = runner(streamText ? body([chunk({ content: "Leave " }), chunk({ content: "lasts." }, "stop")]) : { choices: [{ finish_reason: "stop", message: { content: "Leave lasts." } }] });
    const stream = createWorkersAiChatStream(ai, undefined, streamText)(workersAiChatModel("m"), { messages: [] });
    const kinds: string[] = [];
    for await (const event of stream) kinds.push(event.type === "text_delta" ? event.delta : event.type);
    return { kinds, message: await stream.result(), calls };
  };

  it("sends its text in order, then the same message as without streaming", async () => {
    const on = await events(true);
    const off = await events(false);
    expect(on.kinds).toEqual(["start", "text_start", "Leave ", "lasts.", "text_end", "done"]);
    expect(off.kinds).toEqual(["start", "done"]);
    expect(off.calls[0].input.stream).toBe(false);
    expect({ ...on.message, timestamp: 0 }).toEqual({ ...off.message, timestamp: 0 });
  });
});
