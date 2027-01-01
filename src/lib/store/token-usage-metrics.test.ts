import { describe, expect, it } from "vitest";

import { computeOverview } from "./admin-metrics";
import { computeTokenUsage, type TokenUsageRow } from "./token-usage-metrics";

const NOW = Date.UTC(2026, 11, 12, 15, 0, 0);
const DAY = 86_400_000;

const row = (overrides: Partial<TokenUsageRow>): TokenUsageRow => ({
  created_at: NOW - 60_000,
  answer_model: "google/gemini-3.8-flash",
  input_tokens: 1000,
  output_tokens: 100,
  cached_tokens: 200,
  reasoning_tokens: 40,
  cost_usd: 0.25,
  ...overrides,
});

describe("computeTokenUsage", () => {
  it("uses the same seven days as the Overview KPIs", () => {
    expect(computeTokenUsage([], NOW).daily.map((d) => d.day)).toEqual(
      computeOverview([], NOW).daily.map((d) => d.day),
    );
  });

  it("sums tokens per day and per model, most input first", () => {
    const usage = computeTokenUsage(
      [
        row({}),
        row({ created_at: NOW - 2 * DAY, cached_tokens: null, reasoning_tokens: null }),
        row({ answer_model: "@cf/deepseek-ai/deepseek-v4.1-flash-1214", input_tokens: 50, output_tokens: 5, cost_usd: null }),
      ],
      NOW,
    );
    expect(usage.daily[6]).toEqual({
      day: "2026-12-12",
      answers: 2,
      inputTokens: 1050,
      outputTokens: 105,
      cachedTokens: 400,
      reasoningTokens: 80,
      costUsd: 0.25,
    });
    expect(usage.daily[4]).toMatchObject({ day: "2026-12-10", answers: 1, inputTokens: 1000, cachedTokens: 0 });
    expect(usage.byModel.map((m) => [m.model, m.answers, m.inputTokens, m.outputTokens])).toEqual([
      ["google/gemini-3.8-flash", 2, 2000, 200],
      ["@cf/deepseek-ai/deepseek-v4.1-flash-1214", 1, 50, 5],
    ]);
    expect(usage.unreported).toBe(0);
  });

  it("counts answers without usage apart instead of as free, and ignores rows outside the week", () => {
    const usage = computeTokenUsage(
      [
        row({ input_tokens: null, output_tokens: null, cached_tokens: null, reasoning_tokens: null }),
        row({ output_tokens: null }),
        row({ created_at: NOW - 7 * DAY }),
        row({ created_at: NOW + 1 }),
      ],
      NOW,
    );
    expect(usage.unreported).toBe(2);
    expect(usage.byModel).toEqual([]);
    expect(usage.daily.every((d) => d.answers === 0 && d.inputTokens === 0)).toBe(true);
  });
});
