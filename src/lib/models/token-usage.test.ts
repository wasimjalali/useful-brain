import { describe, expect, it } from "vitest";

import { toolDeadlineSignal } from "../agent/deadlines";
import { meteredChatRunner, watchedRunner, TokenMeter, UNKNOWN_USAGE, usageFromChatResponse } from "./token-usage";
import { runUntilAborted } from "./workers-ai-chat";

describe("usageFromChatResponse", () => {
  it.each([
    [
      "full OpenAI usage",
      {
        usage: {
          prompt_tokens: 900,
          completion_tokens: 120,
          prompt_tokens_details: { cached_tokens: 300 },
          completion_tokens_details: { reasoning_tokens: 80 },
          cost: 0.00021,
        },
      },
      { inputTokens: 900, outputTokens: 120, cachedTokens: 300, reasoningTokens: 80, costUsd: 0.00021 },
    ],
    [
      "usage without breakdowns or a cost",
      { usage: { prompt_tokens: 50, completion_tokens: 5, total_tokens: 55 } },
      { inputTokens: 50, outputTokens: 5, cachedTokens: null, reasoningTokens: null, costUsd: null },
    ],
    ["no usage at all", { choices: [] }, UNKNOWN_USAGE],
    ["a non-object", "text", UNKNOWN_USAGE],
    [
      "malformed counts",
      { usage: { prompt_tokens: -1, completion_tokens: 1.5, prompt_tokens_details: { cached_tokens: "3" }, cost: -1 } },
      UNKNOWN_USAGE,
    ],
  ])("reads %s", (_name, response, expected) => {
    expect(usageFromChatResponse(response)).toEqual(expected);
  });
});

describe("TokenMeter", () => {
  it("reports nothing for a turn with no model call", () => {
    expect(new TokenMeter().totals()).toEqual(UNKNOWN_USAGE);
  });

  it("sums each figure and keeps it null once any call left it out", () => {
    const meter = new TokenMeter();
    meter.record({ inputTokens: 100, outputTokens: 10, cachedTokens: 40, reasoningTokens: null, costUsd: 0.002 });
    meter.record({ inputTokens: 200, outputTokens: 20, cachedTokens: 0, reasoningTokens: 5, costUsd: 0.001 });
    expect(meter.totals()).toEqual({ inputTokens: 300, outputTokens: 30, cachedTokens: 40, reasoningTokens: null, costUsd: 0.003 });
  });

  it("adds what a search's calls cost, without counting their tokens as the answer's", async () => {
    const meter = new TokenMeter();
    meter.record({ inputTokens: 100, outputTokens: 10, cachedTokens: 0, reasoningTokens: 0, costUsd: 0.002 });
    const replies: unknown[] = [{ data: [], usage: { prompt_tokens: 9, cost: 0.001 } }, { results: [] }];
    const searches = watchedRunner({ run: async () => replies.shift() }, meter);
    await searches.run("m", {});
    expect(meter.totals()).toEqual({ inputTokens: 100, outputTokens: 10, cachedTokens: 0, reasoningTokens: 0, costUsd: 0.003 });
    // One call that doesn't name its cost: the sum would be too low.
    await searches.run("m", {});
    expect(meter.totals()).toMatchObject({ inputTokens: 100, costUsd: null });
  });

  it("records what a metered runner returns, and counts a call that threw as failed", async () => {
    const meter = new TokenMeter();
    const responses: unknown[] = [{ usage: { prompt_tokens: 7, completion_tokens: 3 } }];
    const runner = meteredChatRunner(
      {
        run: async () => {
          const next = responses.shift();
          if (!next) {
            throw new Error("provider down");
          }
          return next;
        },
      },
      meter,
    );
    await expect(runner.run("m", {})).resolves.toEqual({ usage: { prompt_tokens: 7, completion_tokens: 3 } });
    await expect(runner.run("m", {})).rejects.toThrow("provider down");
    expect(meter.totals()).toEqual({ inputTokens: 7, outputTokens: 3, cachedTokens: null, reasoningTokens: null, costUsd: null });
    expect(meter.failedCalls).toBe(1);
    expect(meter.serviceFailures).toBe(1);
  });

  it.each([
    ["the service's refusal", undefined, 1],
    ["our own deadline", new DOMException("deadline", "TimeoutError"), 0],
    ["a person's Stop", new DOMException("stop", "AbortError"), 0],
  ])("on a watched embedding or rerank call, counts %s apart from a chat call", async (_name, reason, expected) => {
    const meter = new TokenMeter();
    const abort = new AbortController();
    if (reason) abort.abort(reason);
    const runner = watchedRunner(
      {
        run: async () => {
          throw new Error("429");
        },
      },
      meter,
    );
    await expect(runner.run("m", {}, { signal: abort.signal })).rejects.toThrow("429");
    expect(meter.serviceFailures).toBe(expected);
    expect([meter.failedCalls, meter.totals()]).toEqual([0, UNKNOWN_USAGE]);
  });

  it.each([
    ["a deadline counts as one failed call", 0, 1],
    ["a person's Stop isn't a failed call", 60_000, 0],
  ])("on a runner that ignores the signal, %s", async (_name, deadlineMs, failed) => {
    const meter = new TokenMeter();
    let settle: (response: unknown) => void = () => {};
    const runner = meteredChatRunner({ run: () => new Promise((resolve) => (settle = resolve)) }, meter);
    const stop = new AbortController();
    const signal = toolDeadlineSignal(deadlineMs, stop.signal);
    // The caller stops waiting on the same signal, as the repair and coverage calls do.
    const call = runUntilAborted(runner.run("m", {}, { signal }), signal);
    if (!failed) stop.abort();
    await expect(call).rejects.toMatchObject({ name: "AbortError" });
    expect(meter.failedCalls).toBe(failed);
    // Stopped or failed, the call was made: its turn shows as one with no recorded usage.
    expect(meter.ran).toBe(true);
    // Neither our own deadline nor a Stop is the service's failure.
    expect(meter.serviceFailures).toBe(0);
    settle({ usage: { prompt_tokens: 7, completion_tokens: 3 } });
    await Promise.resolve();
    expect(meter.failedCalls).toBe(failed);
    expect(meter.totals()).toEqual(UNKNOWN_USAGE);
  });
});
