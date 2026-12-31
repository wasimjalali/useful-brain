import { fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { describe, expect, it, vi } from "vitest";

import type { SearchHit } from "../retrieve/types";
import { AGENT_BUDGETS } from "./budgets";
import { BRAIN_NOT_ENOUGH_EVIDENCE } from "./host-grounding";
import { runKnowledgeAgent, type AgentRuntime, type AnswerCoverage } from "./run";

const PRIMARY = "A page that is not acknowledged is sent to the secondary after 10 minutes.";
const SECONDARY = "If the secondary does not acknowledge within a further 10 minutes, the page goes to the engineering manager.";
const QUESTION = "How many minutes after a page was first sent does it reach the engineering manager, and who gets it before them?";
const CALC = "CALC: 10 minutes [1] + 10 minutes [1]";
const SUM = "Worked out from the figures above: 10 minutes + 10 minutes = 20 minutes.";
const WORKED_OUT = { text: SUM, citations: ["[1]"], kind: "worked_out" };
const BOTH = `${PRIMARY} [1]\n\n${SECONDARY} [1]`;

const hit = (documentId: string, content: string): SearchHit => ({
  chunkId: `${documentId}__body__000`,
  content,
  score: 0.9,
  citation: {
    chunkId: `${documentId}__body__000`,
    documentId,
    sourceName: documentId,
    sourcePath: `${documentId}.md`,
    sectionHeading: "Paging",
    charStart: 0,
    charEnd: content.length,
  },
});
const hits = [hit("on-call", `${PRIMARY} ${SECONDARY}`), hit("incidents", "An incident commander is named for every serious incident.")];

async function ask(
  draft: string,
  options: { searches?: number; failAt?: number; early?: string[]; coverage?: AnswerCoverage | Error; history?: [string, string]; firstSearch?: "host"; hits?: SearchHit[] } = {},
) {
  const faux = fauxProvider({ provider: "worked-out-faux" });
  faux.setResponses([
    ...Array.from({ length: options.searches ?? 1 }, () =>
      fauxAssistantMessage([fauxToolCall("search_knowledge", { query: "paging" })], { stopReason: "toolUse" }),
    ),
    fauxAssistantMessage([fauxText(draft)], { stopReason: "stop" }),
  ]);
  const cover = vi.fn<NonNullable<AgentRuntime["coverAnswerParts"]>>(async () => {
    if (options.coverage instanceof Error) throw options.coverage;
    return options.coverage ?? { additions: null, missing: false, unsure: false, unanswered: 0 };
  });
  let searched = 0;
  const result = await runKnowledgeAgent({
    question: QUESTION,
    pipeline: {
      search: async ({ query }) => {
        searched += 1;
        if (searched === options.failAt) throw new Error("search is down");
        return {
          hits: options.hits ?? hits,
          trace: { query, finalChunkIds: [], vectorScores: {}, keywordScores: {}, fusedScores: {}, rerankScores: {}, fingerprint: "test" },
        };
      },
    },
    principal: { userId: "maya", roles: ["standard"], departments: ["engineering"] },
    policyPrincipal: { id: "maya" },
    conversationId: "c-worked-out",
    firstSearch: options.firstSearch,
    runtime: {
      model: faux.getModel() as AgentRuntime["model"],
      stream: ((model, context, streamOptions) =>
        faux.provider.streamSimple(model, context, streamOptions)) as AgentRuntime["stream"],
      repairGroundedAnswer: async () => null,
      coverAnswerParts: cover,
    },
    priorMessages: options.history && [
      { role: "user", content: options.history[0], timestamp: 0 },
      fauxAssistantMessage([fauxText(options.history[1])], { stopReason: "stop" }),
    ],
    onParagraph: options.early && (({ text }) => options.early!.push(text)),
  });
  return { result, cover };
}

describe("a turn whose draft proposes a sum", () => {
  it("works a sum out from figures the host's own first search found", async () => {
    const { result } = await ask(`${BOTH}\n\n${CALC}`, { firstSearch: "host", searches: 0 });
    expect(result).toMatchObject({ finalResponse: BOTH, workedOut: WORKED_OUT });
  });

  it("hands over the host's sum beside the draft's own paragraphs, without the line", async () => {
    const { result } = await ask(`${BOTH}\n\n${CALC}`);
    expect(result).toMatchObject({ finalResponse: BOTH, workedOut: WORKED_OUT, missingPart: false });
  });

  it("leaves the answer as it stood when the sum fails a check", async () => {
    for (const line of [`${CALC} = 25 minutes`, "CALC: 10 minutes [1] + 15 minutes [1]", `${CALC}\n\n${CALC}`]) {
      const { result } = await ask(`${BOTH}\n\n${line}`);
      expect(result.finalResponse).toBe(BOTH);
      expect(result.workedOut).toBeUndefined();
    }
  });

  it.each([
    ["bold", `**${CALC}**`],
    ["with a full stop", `${CALC}.`],
    ["as a numbered item", `3. ${CALC}`],
    ["in a code fence", `\`\`\`\n${CALC}\n\`\`\``],
    ["on two lines", CALC.replace(": ", ":\n")],
  ])("reads the line written %s, also after the search cap", async (_label, line) => {
    for (const searches of [1, AGENT_BUDGETS.maxSearchKnowledge + 1]) {
      const { result } = await ask(`${BOTH}\n\n${line}`, { searches });
      expect(result).toMatchObject({ finalResponse: BOTH, workedOut: WORKED_OUT });
    }
  });

  it("keeps good quotes beside a line it can't read, also after the search cap", async () => {
    for (const searches of [1, AGENT_BUDGETS.maxSearchKnowledge + 1]) {
      for (const draft of [`${BOTH}\n\nCALC: add the two times`, `${BOTH} CALC 10 + 10`, `${BOTH}\n\n**CALC**\n10 minutes [1] + 10`]) {
        const { result } = await ask(draft, { searches });
        expect(result.finalResponse).toBe(BOTH);
        expect(result.workedOut).toBeUndefined();
      }
    }
  });

  it("drops a result the model wrote as its own paragraph", async () => {
    const { result } = await ask(`${BOTH}\n\n${SUM} [1]`);
    expect(result.finalResponse).not.toContain("20 minutes");
    expect(result.workedOut).toBeUndefined();
  });

  it("shows the quoted paragraphs early and adds the sum to the finished answer only", async () => {
    for (const draft of [`${BOTH}\n\n${CALC}`, `${PRIMARY} [1]\n\n${CALC}\n\n${SECONDARY} [1]`]) {
      const early: string[] = [];
      const { result } = await ask(draft, { early });
      expect(early).toEqual([PRIMARY, SECONDARY]);
      expect(result).toMatchObject({ finalResponse: BOTH, workedOut: WORKED_OUT });
    }
  });

  it("tells the coverage pass about the sum, and works it out from a sentence that pass added", async () => {
    const told = await ask(`${BOTH}\n\n${CALC}`);
    expect(told.cover.mock.calls[0][0].draft).toBe(`${BOTH}\n\n${SUM} [1]`);

    const added = await ask(`${PRIMARY} [1]\n\n${CALC}`, { coverage: { additions: `${SECONDARY} [1]`, missing: false, unsure: false, unanswered: 0 } });
    expect(added.cover.mock.calls[0][0].draft).toBe(`${PRIMARY} [1]`);
    expect(added.result).toMatchObject({ finalResponse: BOTH, workedOut: WORKED_OUT });
  });

  it.each([
    [false, "only the total", 1],
    [true, "the total and another part", 2],
  ])("says a part is missing %s when the coverage pass listed %s before its own quote gave the sum", async (missingPart, _label, unanswered) => {
    const coverage = { additions: `${SECONDARY} [1]`, missing: true, unsure: false, unanswered };
    // The same when the draft itself says a part is missing.
    for (const end of ["", `\n\n${BRAIN_NOT_ENOUGH_EVIDENCE}`]) {
      expect((await ask(`${PRIMARY} [1]\n\n${CALC}${end}`, { coverage })).result).toMatchObject({ workedOut: WORKED_OUT, missingPart });
    }
  });

  it("keeps the draft's own word that a part is missing when no coverage pass called the total open", async () => {
    const draft = `${BOTH}\n\n${CALC}\n\n${BRAIN_NOT_ENOUGH_EVIDENCE}`;
    const oneDocument = await ask(draft, { hits: hits.slice(0, 1) });
    expect(oneDocument.cover).not.toHaveBeenCalled();
    const failed = await ask(draft, { coverage: new Error("the model is down") });
    expect(failed.cover).toHaveBeenCalledTimes(1);
    const added = { additions: `${SECONDARY} [1]`, missing: true };
    const unlisted = await ask(`${PRIMARY} [1]\n\n${CALC}\n\n${BRAIN_NOT_ENOUGH_EVIDENCE}`, { coverage: { ...added, unsure: false, unanswered: 0 } });
    const unsure = await ask(`${PRIMARY} [1]\n\n${CALC}\n\n${BRAIN_NOT_ENOUGH_EVIDENCE}`, { coverage: { ...added, unsure: true, unanswered: 1 } });
    for (const { result } of [oneDocument, failed, unlisted, unsure]) expect(result).toMatchObject({ workedOut: WORKED_OUT, missingPart: true });
  });

  it("says a part is missing when the coverage pass read the sum and still listed one", async () => {
    const coverage = { additions: null, missing: true, unsure: false, unanswered: 1 };
    expect((await ask(`${BOTH}\n\n${CALC}`, { coverage })).result).toMatchObject({ workedOut: WORKED_OUT, missingPart: true });
  });

  it("works after the search cap, also beside a part that's missing", async () => {
    const searches = AGENT_BUDGETS.maxSearchKnowledge + 1;
    expect((await ask(`${BOTH}\n\n${CALC}`, { searches })).result).toMatchObject({ finalResponse: BOTH, workedOut: WORKED_OUT, missingPart: false });
    // Two asked facts, and neither quote alone answers a part of its own: the refusal stays whole.
    const refused = await ask(`${BOTH}\n\n${CALC}\n\n${BRAIN_NOT_ENOUGH_EVIDENCE}`, { searches });
    expect(refused.result.finalResponse).toBe(BRAIN_NOT_ENOUGH_EVIDENCE);
    expect(refused.result.workedOut).toBeUndefined();
    const open = await ask(`${BOTH}\n\n${CALC}\n\n${BRAIN_NOT_ENOUGH_EVIDENCE}`);
    expect(open.result).toMatchObject({ workedOut: WORKED_OUT, missingPart: true });
  });

  it("gives no sum when a search failed, since it may have held the rule that applies", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { result } = await ask(`${BOTH}\n\n${CALC}`, { searches: 2, failAt: 2 });
    warn.mockRestore();
    expect(result).toMatchObject({ finalResponse: BOTH, missingPart: true });
    expect(result.workedOut).toBeUndefined();
  });

  it("never shows a draft that is only the line", async () => {
    const { result } = await ask(CALC);
    expect(result.finalResponse).not.toContain("CALC");
    expect(result.workedOut).toBeUndefined();
  });

  it("doesn't let a follow-up repeat the last answer's sum as its own", async () => {
    const { result } = await ask(`${PRIMARY} [1]\n\n${SUM} [1]`, { history: [QUESTION, `${BOTH}\n\n${SUM} [1]`] });
    expect(result.finalResponse).not.toContain("20 minutes");
    expect(result.workedOut).toBeUndefined();
  });
});
