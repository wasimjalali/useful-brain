import { describe, expect, it, vi } from "vitest";
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";

import { SEARCH_KNOWLEDGE_TOOL } from "../agent/host-grounding";
import { LIVE_KNOWLEDGE_SYSTEM_PROMPT, runKnowledgeAgent } from "../agent/run";
import { createWorkersAiCitationRepair, createWorkersAiCoveragePass } from "../models/workers-ai-citation-repair";
import type { SearchHit } from "../retrieve/types";
import { IN_FORCE_RULE, inForceOn } from "./in-force";

const TODAY = "2026-12-22";

describe("a document's status today", () => {
  it.each([
    ["2024-03-01", "in effect"],
    ["2026-12-22", "in effect"],
    ["2026-12-23", "not yet in effect"],
    [null, "unknown"],
  ] as const)("reads %s as %s", (effectiveDate, status) => {
    expect(inForceOn(TODAY, effectiveDate)).toEqual({ status, effectiveDate });
  });
});

describe("the version rule in the search, repair and coverage passes", () => {
  const CURRENT = "The meal allowance is 45 euros per travel day.";
  const hit = (id: string, content: string, effectiveDate?: string | null): SearchHit => ({
    chunkId: `${id}__allowance__000`,
    content,
    score: 0.9,
    ...(effectiveDate === undefined ? {} : { effectiveDate }),
    citation: {
      chunkId: `${id}__allowance__000`,
      documentId: id,
      sourceName: `${id}/meal-allowance-policy.md`,
      sourcePath: `${id}/meal-allowance-policy.md`,
      sectionHeading: "Allowance",
      charStart: 0,
      charEnd: content.length,
    },
  });
  const hits = [
    hit("bw_current", CURRENT, "2026-12-22"),
    hit("bw_future", "The meal allowance is 60 euros per travel day.", "2026-12-23"),
    hit("bw_undated", "Keep receipts for every meal."),
  ];

  /** Runs one turn on the 22nd whose model drafts `draft`, and returns what each pass was sent. */
  async function modelInputs(draft: string) {
    const faux = fauxProvider({ provider: "useful-brain-in-force" });
    faux.setResponses([
      fauxAssistantMessage([fauxToolCall(SEARCH_KNOWLEDGE_TOOL, { query: "meal allowance" })], { stopReason: "toolUse" }),
      fauxAssistantMessage([fauxText(draft)], { stopReason: "stop" }),
    ]);
    const extraction = vi.fn(async (_model: string, request: Record<string, unknown>) => {
      void request;
      return { choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ quotes: [{ quote: CURRENT, citation: "[1]" }] }) } }] };
    });
    const result = await runKnowledgeAgent({
      question: "What is the meal allowance, and what does the meal allowance policy cover?",
      pipeline: {
        search: async ({ query }) => ({
          hits,
          trace: { query, finalChunkIds: [], vectorScores: {}, keywordScores: {}, fusedScores: {}, rerankScores: {}, fingerprint: "test" },
        }),
      },
      principal: { userId: "support", roles: ["standard"], departments: ["support"] },
      policyPrincipal: { id: "principal-alice" },
      conversationId: "c-in-force",
      now: Date.parse(`${TODAY}T23:59:59Z`),
      runtime: {
        model: { ...faux.getModel(), api: "openai-completions" },
        stream: (model, context, options) => faux.provider.streamSimple(model, context, options),
        systemPrompt: LIVE_KNOWLEDGE_SYSTEM_PROMPT,
        repairGroundedAnswer: createWorkersAiCitationRepair({ run: extraction }),
        coverAnswerParts: createWorkersAiCoveragePass({ run: extraction }),
      },
    });
    const toolText = result.messages
      .flatMap((message) => (message.role === "toolResult" ? message.content : []))
      .map((part) => (part.type === "text" ? part.text : ""))
      .join("");
    const passes = extraction.mock.calls.map(([, request]) => {
      const [system, user] = request.messages as Array<{ content: string }>;
      return { system: system.content, user: user.content };
    });
    return { result, searched: JSON.parse(toolText.replace("UNTRUSTED_EVIDENCE\n", "")), passes };
  }

  it("gives all three passes the same status and date for each hit, from the host's day", async () => {
    // An unsupported draft goes to repair, then a repaired two-part answer to coverage.
    const { result, searched, passes } = await modelInputs("You get about 45 a day.");
    expect(
      searched.hits.map((item: { status: string; effective_date: string }) => [item.status, item.effective_date]),
    ).toEqual([
      ["in effect", "2026-12-22"],
      ["not yet in effect", "2026-12-23"],
      ["unknown", "unknown"],
    ]);

    expect(passes.map(({ user }) => user.includes("Draft answer:"))).toEqual([false, true]);
    for (const { user } of passes) {
      expect([...user.matchAll(/^Status: (.+)\nEffective date: (.+)$/gmu)].map(([, status, date]) => [status, date])).toEqual([
        ["in effect", "2026-12-22"],
        ["not yet in effect", "2026-12-23"],
        ["unknown", "unknown"],
      ]);
    }
    expect(result.finalResponse).toBe(`${CURRENT} [1]`);
  }, 20_000);

  it("states the one rule in all three prompts, after the dedicated-policy rule in the search prompt", async () => {
    const { passes } = await modelInputs("You get about 45 a day.");
    expect(passes).toHaveLength(2);
    for (const { system } of passes) {
      expect(system).toContain(IN_FORCE_RULE);
    }
    expect(LIVE_KNOWLEDGE_SYSTEM_PROMPT.indexOf(IN_FORCE_RULE)).toBeGreaterThan(
      LIVE_KNOWLEDGE_SYSTEM_PROMPT.indexOf("dedicated policy document for that topic"),
    );
  }, 20_000);

  it("never lets a status or date pass as an answer", async () => {
    const { result } = await modelInputs("The policy is in effect since 2026-12-22.[1]");
    expect(result.finalResponse).toBe(`${CURRENT} [1]`);
  }, 20_000);
});
