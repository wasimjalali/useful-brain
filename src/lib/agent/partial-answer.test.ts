import { fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { describe, expect, it, vi } from "vitest";

import { BRIGHTWELL_TUNING_FILE, BRIGHTWELL_TWO_DOCUMENT_FILE, loadBrightwellQuestions } from "../eval/brightwell-questions";
import type { SearchHit } from "../retrieve/types";
import { AGENT_BUDGETS } from "./budgets";
import { BRAIN_KNOWLEDGE_UNAVAILABLE, BRAIN_NOT_ENOUGH_EVIDENCE } from "./host-grounding";
import { askedFactCount } from "./partial-answer";
import { runKnowledgeAgent, type AgentRuntime } from "./run";

const NDA = "An NDA must be signed before any confidential information is shared with an outside party.";
const TERM = "Each NDA has a fixed term of three years from signature.";
const NOT_COVERED = "This document does not cover requests from partners.";
const FAQ = "How long does an NDA run?";
const LEAD_IN = "An NDA is needed before any of these:";
const BULLET = "Sharing a roadmap with a partner.";
const PASSAGES = [`${NDA} ${NOT_COVERED}`, TERM, `${NDA} This holds for resellers too.`, `${FAQ} ${TERM}\n\n${LEAD_IN}\n\n- ${BULLET}`];
const THREE_PARTS = "Do they need to sign an NDA first, how long does it run, and how quickly does Legal answer on the press release?";

const hits: SearchHit[] = PASSAGES.map((content, index) => ({
  chunkId: `nda__body__00${index}`,
  content,
  score: 0.9,
  citation: {
    chunkId: `nda__body__00${index}`,
    documentId: `nda-${index}`,
    sourceName: "NDA Policy",
    sourcePath: "nda-policy.md",
    sectionHeading: "How Long an NDA Runs",
    charStart: 0,
    charEnd: content.length,
  },
}));

async function ask(draft: string, options: { question?: string; searches?: number; failAt?: number; early?: string[] } = {}) {
  const faux = fauxProvider({ provider: "partial-answer-faux" });
  faux.setResponses([
    ...Array.from({ length: options.searches ?? AGENT_BUDGETS.maxSearchKnowledge + 1 }, (_, index) =>
      fauxAssistantMessage([fauxToolCall("search_knowledge", { query: `press release ${index}` })], { stopReason: "toolUse" }),
    ),
    fauxAssistantMessage([fauxText(draft)], { stopReason: "stop" }),
  ]);
  const hostPass = vi.fn().mockResolvedValue(`${NDA}[1]`);
  let searched = 0;
  const result = await runKnowledgeAgent({
    question: options.question ?? THREE_PARTS,
    pipeline: {
      search: async ({ query }) => {
        searched += 1;
        if (searched === options.failAt) throw new Error("search is down");
        return {
          hits,
          trace: { query, finalChunkIds: [], vectorScores: {}, keywordScores: {}, fusedScores: {}, rerankScores: {}, fingerprint: "test" },
        };
      },
    },
    principal: { userId: "maya", roles: ["standard"], departments: ["legal"] },
    policyPrincipal: { id: "maya" },
    conversationId: "c-partial",
    runtime: {
      model: faux.getModel() as AgentRuntime["model"],
      stream: ((model, context, streamOptions) =>
        faux.provider.streamSimple(model, context, streamOptions)) as AgentRuntime["stream"],
      repairGroundedAnswer: hostPass,
      coverAnswerParts: hostPass,
    },
    onParagraph: options.early && (({ text }) => options.early!.push(text)),
  });
  return { result, hostPass };
}

describe("a capped turn that found part of the question", () => {
  it("keeps the model's cited paragraphs as written and says a part is missing", async () => {
    const { result, hostPass } = await ask(`${NDA} [1]\n\n${TERM} [2]\n\n${BRAIN_NOT_ENOUGH_EVIDENCE}`);
    expect(result.finalResponse).toBe(`${NDA} [1]\n\n${TERM} [2]`);
    expect(result.missingPart).toBe(true);
    expect(result.refusalReason).toBeUndefined();
    expect(hostPass).not.toHaveBeenCalled();
  });

  it("leaves out a paragraph that fails grounding when two others hold", async () => {
    const { result } = await ask(`${NDA} [1]\n\nIt covers roadmaps too. [1]\n\n${TERM} [2]\n\n${BRAIN_NOT_ENOUGH_EVIDENCE}`);
    expect(result.finalResponse).toBe(`${NDA} [1]\n\n${TERM} [2]`);
    expect(result.missingPart).toBe(true);
  });

  it("shows a lead-in above two found facts, which would read differently without it", async () => {
    const { result } = await ask(`${LEAD_IN} [4]\n\n- ${BULLET} [4]\n\n${TERM} [2]\n\n${BRAIN_NOT_ENOUGH_EVIDENCE}`);
    expect(result.finalResponse).toBe(`${LEAD_IN} [4]\n\n- ${BULLET} [4]\n\n${TERM} [2]`);
    expect(result.missingPart).toBe(true);
  });

  it.each([
    ["only a refusal", BRAIN_NOT_ENOUGH_EVIDENCE],
    ["one found paragraph, which may as well be off topic", `${NDA} [1]\n\n${BRAIN_NOT_ENOUGH_EVIDENCE}`],
    ["the same paragraph twice", `${NDA} [1]\n\n${NDA} [1]\n\n${BRAIN_NOT_ENOUGH_EVIDENCE}`],
    ["the same sentence under two citations", `${NDA} [1]\n\n${NDA} [3]\n\n${BRAIN_NOT_ENOUGH_EVIDENCE}`],
    ["the same sentence in other spacing and bold", `${NDA} [1]\n\n**${NDA.replace(" must", "  must")}** [1]\n\n${BRAIN_NOT_ENOUGH_EVIDENCE}`],
    ["a sentence and a piece of it", `${NDA} [1]\n\nAn NDA must be signed [1]\n\n${BRAIN_NOT_ENOUGH_EVIDENCE}`],
    ["one found paragraph and its section's heading", `How Long an NDA Runs [2]\n\n${TERM} [2]\n\n${BRAIN_NOT_ENOUGH_EVIDENCE}`],
    ["a quoted question and its answer", `**${FAQ}** [4]\n\n${TERM} [4]\n\n${BRAIN_NOT_ENOUGH_EVIDENCE}`],
    ["a lead-in and one bullet", `${LEAD_IN} [4]\n\n- ${BULLET} [4]\n\n${BRAIN_NOT_ENOUGH_EVIDENCE}`],
    ["one found paragraph and an empty one", `${NDA} [1]\n\n(empty)\n\n${BRAIN_NOT_ENOUGH_EVIDENCE}`],
    ["a refusal that then quotes related text", `${BRAIN_NOT_ENOUGH_EVIDENCE}\n\n${NDA} [1]\n\n${TERM} [2]`],
    ["a refusal in the same paragraph as a quote", `${NDA} [1]\n\n${TERM} [2] ${BRAIN_NOT_ENOUGH_EVIDENCE}`],
    ["a refusal in the model's own words", `${NDA} [1]\n\n${TERM} [2]\n\nThe documents do not mention press releases.`],
    ["a quote saying what a document leaves out", `${NDA} [1]\n\n${NOT_COVERED} [1]\n\n${BRAIN_NOT_ENOUGH_EVIDENCE}`],
    ["one exact paragraph and one paraphrase", `${NDA} [1]\n\nNDAs last about three years. [2]\n\n${BRAIN_NOT_ENOUGH_EVIDENCE}`],
    ["one exact paragraph and one without a citation", `${NDA} [1]\n\n${TERM}\n\n${BRAIN_NOT_ENOUGH_EVIDENCE}`],
    ["one exact paragraph and one with the wrong citation", `${NDA} [1]\n\n${TERM} [1]\n\n${BRAIN_NOT_ENOUGH_EVIDENCE}`],
  ])("still refuses the whole answer for %s", async (_label, draft) => {
    const { result, hostPass } = await ask(draft);
    expect(result.finalResponse).toBe(BRAIN_NOT_ENOUGH_EVIDENCE);
    expect(result.missingPart).toBe(false);
    expect(hostPass).not.toHaveBeenCalled();
  });

  it("still refuses when the question asks fewer than three facts", async () => {
    const { result } = await ask(`${NDA} [1]\n\n${TERM} [2]\n\n${BRAIN_NOT_ENOUGH_EVIDENCE}`, {
      question: "How much is the referral payout and when is it paid?",
    });
    expect(result.finalResponse).toBe(BRAIN_NOT_ENOUGH_EVIDENCE);
    expect(result.missingPart).toBe(false);
  });

  it("is unavailable, not a refusal, when one of its searches failed and too little was found", async () => {
    const { result } = await ask(`${NDA} [1]\n\n${BRAIN_NOT_ENOUGH_EVIDENCE}`, { failAt: 2 });
    expect(result.finalResponse).toBe(BRAIN_KNOWLEDGE_UNAVAILABLE);
    expect(result.missingPart).toBe(false);
  });

  it("names no missing part on a turn that never met the cap", async () => {
    const { result } = await ask(`${NDA} [1]\n\n${TERM} [2]`, { searches: 1 });
    expect(result.missingPart).toBe(false);
  });

  it("shows early only the paragraphs it keeps", async () => {
    const early: string[] = [];
    const { result } = await ask(`${NDA} [1]\n\n${TERM} [2]\n\n${BRAIN_NOT_ENOUGH_EVIDENCE}`, { early });
    expect(early).toEqual([NDA, TERM]);
    expect(result.earlyParagraphs).toBe(2);
    expect(result.missingPart).toBe(true);
  });
});

describe("a turn with one failed search beside others that worked", () => {
  const failed = { searches: 2, failAt: 2 };

  it.each([
    ["a finished draft", `${NDA} [1]\n\n${TERM} [2]`, `${NDA} [1]\n\n${TERM} [2]`],
    ["a draft that lost its citations", TERM, `${TERM}[2][4]`],
    ["a found fact before a refusal", `${TERM} [2]\n\n${BRAIN_NOT_ENOUGH_EVIDENCE}`, `${TERM}[2][4]`],
  ])("keeps the cited facts of %s and says a part is missing, without a model pass", async (_label, draft, kept) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { result, hostPass } = await ask(draft, failed);
    expect(warn.mock.calls).toEqual([["facts_kept_beside_failed_search"]]);
    warn.mockRestore();
    expect(result.finalResponse).toBe(kept);
    expect(result.missingPart).toBe(true);
    expect(result.aborted).toBe(false);
    expect(result.refusalReason).toBeUndefined();
    expect(hostPass).not.toHaveBeenCalled();
  });

  it.each([
    ["a refusal", BRAIN_NOT_ENOUGH_EVIDENCE],
    ["a paraphrase", "NDAs last about three years. [2]"],
    ["only a section's heading", "How Long an NDA Runs [2]"],
    ["only a lead-in", `${LEAD_IN} [4]`],
  ])("is unavailable, never a refusal, for %s", async (_label, draft) => {
    const { result, hostPass } = await ask(draft, failed);
    expect(result.finalResponse).toBe(BRAIN_KNOWLEDGE_UNAVAILABLE);
    expect(result.missingPart).toBe(false);
    expect(result.refusalReason).toBeUndefined();
    expect(hostPass).not.toHaveBeenCalled();
  });
});

describe("askedFactCount", () => {
  it("finds three or more facts in exactly the tuning questions that ask for them", () => {
    const questions = [BRIGHTWELL_TWO_DOCUMENT_FILE, BRIGHTWELL_TUNING_FILE].flatMap((file) => loadBrightwellQuestions(file).questions);
    const three = questions.filter((question) => (question.expectedFacts?.length ?? 0) >= 3);
    expect(three.length).toBeGreaterThan(5);
    expect(questions.filter((question) => askedFactCount(question.query) >= 3)).toEqual(three);
  });

  it.each([
    [2, "When a customer asks for a refund, who approves it and how long does it take?"],
    [2, "When I leave the company, is my unused leave paid out and how soon?"],
    [2, "When I travel to Dublin, how much is the hotel limit, and do I need approval?"],
    [2, "Can my manager, who is away, approve my leave, and how long does it take?"],
    [2, "When I write to Sam, who is away, who answers and how soon?"],
    [2, "Does the Dublin office, which we share, have parking, and how do I book it?"],
    [2, "Can you help me? How long does an NDA run and who signs it?"],
    [2, "Hi, how are you? Who signs an NDA and how long does it run?"],
    [2, "Can you tell me: what is the hotel limit, and who approves more?"],
    [1, "Is the limit 5 days, is it 10 days, or is it something else?"],
    [3, "When I leave the company, who approves it, how long does it take, and what do I get?"],
    [3, "When does leave start, where do I ask for it, and who approves it?"],
    [3, "How often are laptops replaced, who approves an early one, and what do I pay for the old one?"],
  ])("counts %i in %s", (facts, question) => {
    expect(askedFactCount(question)).toBe(facts);
  });

  it("counts no clause that asks nothing", () => {
    expect(askedFactCount("Who is told on the day when an agent who left returns what they borrowed?")).toBe(1);
    expect(askedFactCount("Tell me how leave works, what it pays and when it starts.")).toBe(0);
  });
});
