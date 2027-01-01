import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { mapTokenUsage } from "@/app/(app)/admin/overview/token-usage-mapper";
import type { OverviewTokenUsage } from "@/lib/contracts/admin-metrics";

import { TokenUsage } from "./token-usage";

const zero = { answers: 0, inputTokens: 0, outputTokens: 0, cachedTokens: 0, reasoningTokens: 0, costUsd: 0 };
const days = ["06", "07", "08", "09", "10", "11", "12"].map((d) => ({ day: `2026-12-${d}`, ...zero }));

const usage = (overrides: Partial<OverviewTokenUsage>): OverviewTokenUsage => ({
  daily: days,
  byModel: [],
  unreported: 0,
  ...overrides,
});

describe("mapTokenUsage", () => {
  it("shows no row until an answer this week recorded usage, as on the scripted demo", () => {
    expect(mapTokenUsage(undefined)).toBeNull();
    expect(mapTokenUsage(usage({ unreported: 12 }))).toBeNull();
  });

  it("names each model, then today, in compact counts", () => {
    const view = mapTokenUsage(
      usage({
        daily: [...days.slice(0, 6), { day: "2026-12-12", ...zero, answers: 3, inputTokens: 18_400, outputTokens: 950 }],
        byModel: [
          { model: "google/gemini-3.8-flash", ...zero, answers: 40, inputTokens: 1_234_000, outputTokens: 41_200 },
          { model: "@cf/acme/other", ...zero, answers: 1, inputTokens: 900, outputTokens: 12 },
        ],
        unreported: 1,
      }),
    );
    expect(view).toEqual({
      rows: [
        { id: "google/gemini-3.8-flash", name: "Gemini 3.8 Flash", detail: "1.2M in · 41.2K out" },
        { id: "@cf/acme/other", name: "@cf/acme/other", detail: "900 in · 12 out" },
        { id: "today", name: "Today", detail: "18.4K in · 950 out" },
      ],
      note: "1 answer has no recorded usage.",
    });
    expect(mapTokenUsage(usage({ byModel: [{ model: "m", ...zero, answers: 1 }], unreported: 2 }))?.note).toBe(
      "2 answers have no recorded usage.",
    );
  });
});

describe("mapTokenUsage with costs", () => {
  it("ends each row with what it cost, and leaves that out where no answer named one", () => {
    const model = (id: string, costUsd: number) => ({ model: id, ...zero, answers: 1, inputTokens: 1000, outputTokens: 10, costUsd });
    const view = mapTokenUsage(usage({ byModel: [model("a", 3.456), model("b", 0.0021), model("c", 0)] }));
    expect(view?.rows.slice(0, 3).map((row) => row.detail)).toEqual(["1K in · 10 out · $3.46", "1K in · 10 out · under $0.01", "1K in · 10 out"]);
    expect(view?.note).toBe("Costs are for answers only. OpenRouter shows the whole bill.");
    expect(mapTokenUsage(usage({ byModel: [model("c", 0)], unreported: 2 }))?.note).toBe("2 answers have no recorded usage.");
    expect(mapTokenUsage(usage({ byModel: [model("a", 1)], unreported: 1 }))?.note).toBe("1 answer has no recorded usage. Costs are for answers only. OpenRouter shows the whole bill.");
  });

  it("adds the costs of two ids with one name", () => {
    const row = { ...zero, answers: 1, inputTokens: 1000, outputTokens: 10, costUsd: 0.5 };
    const view = mapTokenUsage(usage({ byModel: [{ model: "deepseek/deepseek-v4.1-flash-1214", ...row }, { model: "@cf/deepseek-ai/deepseek-v4.1-flash-1214", ...row }] }));
    expect(view?.rows[0]).toMatchObject({ name: "DeepSeek V4.1 Flash", detail: "2K in · 20 out · $1.00" });
  });
});

describe("mapTokenUsage with today's questions", () => {
  it("ends with them against the company's daily limit", () => {
    const view = mapTokenUsage(usage({ byModel: [{ model: "m", ...zero, answers: 1 }] }), 1143);
    expect(view?.rows.at(-1)).toEqual({ id: "questions", name: "Questions today", detail: "1,143 of 2,000" });
  });
});

describe("mapTokenUsage with no model listed", () => {
  it("still shows today's questions where a daily limit holds", () => {
    const row = { id: "questions", name: "Questions today", detail: "3 of 2,000" };
    expect(mapTokenUsage(usage({}), 3)).toEqual({ rows: [row] });
    expect(mapTokenUsage(undefined, 3)).toEqual({ rows: [row] });
  });
});

describe("mapTokenUsage with renamed models", () => {
  it("shows one row for two model ids with one name, numbers added and re-sorted", () => {
    const view = mapTokenUsage(
      usage({
        byModel: [
          { model: "google/gemini-3.8-flash", ...zero, answers: 2, inputTokens: 1500, outputTokens: 30 },
          { model: "@cf/deepseek-ai/deepseek-v4.1-flash-1214", ...zero, answers: 1, inputTokens: 1000, outputTokens: 10 },
          { model: "@cf/deepseek-ai/deepseek-v4.1-flash-1017", ...zero, answers: 1, inputTokens: 900, outputTokens: 5 },
        ],
      }),
    );
    expect(view?.rows.slice(0, -1).map((row) => [row.name, row.detail])).toEqual([
      ["DeepSeek V4.1 Flash", "1.9K in · 15 out"],
      ["Gemini 3.8 Flash", "1.5K in · 30 out"],
    ]);
  });
});

describe("TokenUsage", () => {
  it("lists each row with its counts and the note", () => {
    render(
      <TokenUsage
        usage={{
          rows: [
            { id: "g", name: "Gemini 3.8 Flash", detail: "1.2M in · 41.2K out" },
            { id: "today", name: "Today", detail: "18.4K in · 950 out" },
          ],
          note: "1 answer has no recorded usage.",
        }}
      />,
    );
    const section = screen.getByRole("region", { name: "Usage" });
    const rows = within(section).getAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toEqual([
      "Gemini 3.8 Flash1.2M in · 41.2K out",
      "Today18.4K in · 950 out",
    ]);
    expect(within(section).getByText("This week")).toBeInTheDocument();
    expect(within(section).getByText("1 answer has no recorded usage.")).toBeInTheDocument();
  });
});
