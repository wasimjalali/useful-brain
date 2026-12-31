import { fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { describe, expect, it, vi } from "vitest";

import { loadBrightwellCorpus } from "../eval/brightwell-corpus";
import {
  BRIGHTWELL_PARTIAL_FILE,
  BRIGHTWELL_TUNING_FILE,
  BRIGHTWELL_TWO_DOCUMENT_FILE,
  loadBrightwellQuestions,
} from "../eval/brightwell-questions";
import type { SearchHit } from "../retrieve/types";
import { TICKET_DETAILS, ticketDetailsText } from "../answer/contract";
import { AGENT_BUDGETS } from "./budgets";
import { BRAIN_KNOWLEDGE_UNAVAILABLE, BRAIN_NOT_ENOUGH_EVIDENCE } from "./host-grounding";
import { askedFactCount, foundBeforeMissingPart, withoutEmptyLeadIns } from "./partial-answer";
import { runKnowledgeAgent, type AgentRuntime, type AnswerCoverage } from "./run";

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

async function ask(draft: string, options: { question?: string; searches?: number; failAt?: number; queries?: string[]; early?: string[]; coverage?: AnswerCoverage; tools?: AgentTool[]; propose?: boolean; history?: string[]; firstSearch?: "host"; hits?: SearchHit[] } = {}) {
  const faux = fauxProvider({ provider: "partial-answer-faux" });
  faux.setResponses([
    ...Array.from({ length: options.searches ?? AGENT_BUDGETS.maxSearchKnowledge + 1 }, (_, index) =>
      fauxAssistantMessage([fauxToolCall("search_knowledge", { query: options.queries?.[index] ?? `press release ${index}` })], { stopReason: "toolUse" }),
    ),
    options.propose
      ? fauxAssistantMessage([fauxText(draft), fauxToolCall("create_ticket", {})], { stopReason: "toolUse" })
      : fauxAssistantMessage([fauxText(draft)], { stopReason: "stop" }),
  ]);
  const hostPass = vi.fn().mockResolvedValue(`${NDA}[1]`);
  const cover = vi.fn().mockResolvedValue(options.coverage ?? { additions: null, missing: false, unsure: false, unanswered: 0 });
  let searched = 0;
  const result = await runKnowledgeAgent({
    question: options.question ?? THREE_PARTS,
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
    principal: { userId: "maya", roles: ["standard"], departments: ["legal"] },
    policyPrincipal: { id: "maya" },
    conversationId: "c-partial",
    firstSearch: options.firstSearch,
    runtime: {
      model: faux.getModel() as AgentRuntime["model"],
      stream: ((model, context, streamOptions) =>
        faux.provider.streamSimple(model, context, streamOptions)) as AgentRuntime["stream"],
      repairGroundedAnswer: hostPass,
      coverAnswerParts: cover,
    },
    extraTools: options.tools,
    priorMessages: options.history && [
      { role: "user", content: options.history[0], timestamp: 0 },
      fauxAssistantMessage([fauxText(options.history[1])], { stopReason: "stop" }),
    ],
    onParagraph: options.early && (({ text }) => options.early!.push(text)),
  });
  return { result, hostPass, cover };
}

describe("a capped turn that found part of the question", () => {
  it("keeps the model's cited paragraphs as written and says a part is missing", async () => {
    const { result, hostPass, cover } = await ask(`${NDA} [1]\n\n${TERM} [2]\n\n${BRAIN_NOT_ENOUGH_EVIDENCE}`);
    expect(result.finalResponse).toBe(`${NDA} [1]\n\n${TERM} [2]`);
    expect(result.missingPart).toBe(true);
    expect(result.refusalReason).toBeUndefined();
    expect(hostPass).not.toHaveBeenCalled();
    expect(cover).not.toHaveBeenCalled();
  });

  it("counts the host's own first search toward the cap", async () => {
    const draft = `${NDA} [1]\n\n${TERM} [2]\n\n${BRAIN_NOT_ENOUGH_EVIDENCE}`;
    const capped = await ask(draft, { firstSearch: "host", searches: AGENT_BUDGETS.maxSearchKnowledge });
    expect(capped.result).toMatchObject({ finalResponse: `${NDA} [1]\n\n${TERM} [2]`, missingPart: true });
    // The coverage pass runs only on a turn that had all the searches it wanted.
    expect(capped.cover).not.toHaveBeenCalled();
    const whole = await ask(draft, { firstSearch: "host", searches: AGENT_BUDGETS.maxSearchKnowledge - 1 });
    expect(whole.cover).toHaveBeenCalled();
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
    ["only a refusal", BRAIN_NOT_ENOUGH_EVIDENCE, 0],
    ["one found paragraph, which may as well be off topic", `${NDA} [1]\n\n${BRAIN_NOT_ENOUGH_EVIDENCE}`, 1],
    ["the same paragraph twice", `${NDA} [1]\n\n${NDA} [1]\n\n${BRAIN_NOT_ENOUGH_EVIDENCE}`, 1],
    ["the same sentence under two citations", `${NDA} [1]\n\n${NDA} [3]\n\n${BRAIN_NOT_ENOUGH_EVIDENCE}`, 1],
    ["the same sentence in other spacing and bold", `${NDA} [1]\n\n**${NDA.replace(" must", "  must")}** [1]\n\n${BRAIN_NOT_ENOUGH_EVIDENCE}`, 1],
    ["a sentence and a piece of it", `${NDA} [1]\n\nAn NDA must be signed [1]\n\n${BRAIN_NOT_ENOUGH_EVIDENCE}`, 1],
    ["one found paragraph and its section's heading", `How Long an NDA Runs [2]\n\n${TERM} [2]\n\n${BRAIN_NOT_ENOUGH_EVIDENCE}`, 1],
    ["a quoted question and its answer", `**${FAQ}** [4]\n\n${TERM} [4]\n\n${BRAIN_NOT_ENOUGH_EVIDENCE}`, 1],
    ["a lead-in and one bullet", `${LEAD_IN} [4]\n\n- ${BULLET} [4]\n\n${BRAIN_NOT_ENOUGH_EVIDENCE}`, 1],
    ["one found paragraph and an empty one", `${NDA} [1]\n\n(empty)\n\n${BRAIN_NOT_ENOUGH_EVIDENCE}`, 1],
    ["a refusal that then quotes related text", `${BRAIN_NOT_ENOUGH_EVIDENCE}\n\n${NDA} [1]\n\n${TERM} [2]`, 0],
    ["a refusal in the same paragraph as a quote", `${NDA} [1]\n\n${TERM} [2] ${BRAIN_NOT_ENOUGH_EVIDENCE}`, 0],
    ["a refusal in the model's own words", `${NDA} [1]\n\n${TERM} [2]\n\nThe documents do not mention press releases.`, 0],
    ["a quote saying what a document leaves out", `${NDA} [1]\n\n${NOT_COVERED} [1]\n\n${BRAIN_NOT_ENOUGH_EVIDENCE}`, 0],
    ["one exact paragraph and one paraphrase", `${NDA} [1]\n\nNDAs last about three years. [2]\n\n${BRAIN_NOT_ENOUGH_EVIDENCE}`, 0],
    ["one exact paragraph and one without a citation", `${NDA} [1]\n\n${TERM}\n\n${BRAIN_NOT_ENOUGH_EVIDENCE}`, 0],
    ["one exact paragraph and one with the wrong citation", `${NDA} [1]\n\n${TERM} [1]\n\n${BRAIN_NOT_ENOUGH_EVIDENCE}`, 0],
  ])("still refuses the whole answer for %s", async (_label, draft, looks) => {
    const { result, hostPass, cover } = await ask(draft);
    expect(result.finalResponse).toBe(BRAIN_NOT_ENOUGH_EVIDENCE);
    expect(result.missingPart).toBe(false);
    expect(hostPass).not.toHaveBeenCalled();
    // One found fact gets the second look. Without one, or beside a paragraph that fails, there is nothing to ask.
    expect(cover).toHaveBeenCalledTimes(looks);
  });

  const OPEN: AnswerCoverage = { additions: null, missing: true, unsure: false, unanswered: 2 };
  it("keeps one found paragraph when the coverage pass says it answers one of the asked facts", async () => {
    const { result, hostPass, cover } = await ask(`${TERM} [2]\n\n${BRAIN_NOT_ENOUGH_EVIDENCE}`, { coverage: OPEN });
    expect(result).toMatchObject({ finalResponse: `${TERM} [2]`, missingPart: true, refusalReason: undefined });
    expect(cover.mock.calls).toEqual([
      [expect.objectContaining({ question: THREE_PARTS, draft: `${TERM} [2]`, evidence: [expect.objectContaining({ citationLabel: "[2]" })] })],
    ]);
    expect(hostPass).not.toHaveBeenCalled();
  });

  it.each([
    ["lists every asked fact as open", { ...OPEN, unanswered: 3 }],
    ["lists none, so its reply doesn't fit the draft", { ...OPEN, unanswered: 0 }],
    ["brings a quote of its own", { ...OPEN, additions: `${NDA} [1]` }],
    ["can't be relied on", { ...OPEN, unsure: true }],
  ])("refuses one found paragraph when the coverage pass %s", async (_label, coverage) => {
    const { result } = await ask(`${TERM} [2]\n\n${BRAIN_NOT_ENOUGH_EVIDENCE}`, { coverage });
    expect(result).toMatchObject({ finalResponse: BRAIN_NOT_ENOUGH_EVIDENCE, missingPart: false, refusalReason: "search_cap_invalid_draft" });
  });

  it("doesn't ask the coverage pass about one found paragraph after a failed search, for fewer than three asked facts or in a follow-up", async () => {
    const draft = `${TERM} [2]\n\n${BRAIN_NOT_ENOUGH_EVIDENCE}`;
    const failed = await ask(draft, { coverage: OPEN, failAt: 2 });
    expect(failed.result.finalResponse).toBe(BRAIN_KNOWLEDGE_UNAVAILABLE);
    const coverage = { ...OPEN, unanswered: 1 };
    const single = await ask(draft, { coverage, question: "How quickly does Legal answer on the press release?" });
    const two = await ask(draft, { coverage, question: "How long does an NDA run, and who answers on the press release?" });
    const followUp = await ask(draft, { coverage, history: ["Who signs an NDA?", BRAIN_NOT_ENOUGH_EVIDENCE] });
    for (const { result } of [single, two, followUp]) expect(result.finalResponse).toBe(BRAIN_NOT_ENOUGH_EVIDENCE);
    for (const { cover } of [failed, single, two, followUp]) expect(cover).not.toHaveBeenCalled();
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

/** Real passages: what a capped turn that found one paragraph keeps of it. */
describe("a capped turn that found one paragraph", () => {
  const documents = new Map(loadBrightwellCorpus().map((document) => [document.documentId, document.text]));
  const questions = new Map(
    [BRIGHTWELL_PARTIAL_FILE, BRIGHTWELL_TWO_DOCUMENT_FILE]
      .flatMap((file) => loadBrightwellQuestions(file).questions)
      .map((question) => [question.questionId, question.query]),
  );
  /** Null when only the coverage pass could tell, too. */
  const keeps = (question: string, documentId: string, quote: string) => {
    const text = (documents.get(documentId) ?? "").split(/\n\s*\n/u).find((block) => block.includes(quote));
    expect(text, `${documentId} holds the quote`).toBeDefined();
    const evidence = [
      { rank: 1, score: 1, chunkId: "a__000", source: documentId, section: "", text: text!, tokenEstimate: 1, citationLabel: "[1]", documentId },
    ];
    const found = foundBeforeMissingPart(question, `${quote} [1]\n\n${BRAIN_NOT_ENOUGH_EVIDENCE}`, evidence, () => true);
    return found?.sure ? found.prose : null;
  };
  const LEGAL = "Legal aims to respond within 5 business days.";
  const PRESS = "A company wants to announce a joint press release with us.";

  it.each([
    ["b2047", "bw_legal_trademark_and_brand_usage", LEGAL],
    ["b2044", "bw_support_complaint_escalation_path", "The support manager can offer goodwill up to $2,000."],
  ])("keeps it for %s, whose own part it answers", (id, documentId, quote) => {
    expect(keeps(questions.get(id)!, documentId, quote)).toBe(`${quote} [1]`);
  });

  it("keeps it for a question with two asked facts too", () => {
    const question = `${PRESS} Do they need an NDA first, and how quickly does Legal answer on the press release?`;
    expect(keeps(question, "bw_legal_trademark_and_brand_usage", LEGAL)).toBe(`${LEGAL} [1]`);
  });

  it.each([
    ["the only asked fact, which can't be found and missing", `${PRESS} How quickly does Legal answer on the press release?`],
    ["a part that points back at another", `${PRESS} Who signs the NDA, and how quickly does Legal answer on it?`],
    ["a part whose subject only another part names", "Do we need an NDA for a joint press release, and how quickly does Legal answer on the press release?"],
    ["a part with a word the passage doesn't have", `${PRESS} Who signs the NDA, and how quickly does Legal archive the press release?`],
    ["a part that asks for another kind of figure", `${PRESS} Who signs the NDA, and how much does Legal need for the press release?`],
    ["a part that points at something else", `${PRESS} Who signs the NDA, and how quickly does Legal answer on that press release?`],
    ["a part about what happened", `${PRESS} Who signs the NDA, and how quickly did Legal answer on the press release?`],
    ["a part about what has happened", `${PRESS} Who signs the NDA, and how long has Legal taken on the press release?`],
    ["a part about one time only", `${PRESS} Who signs the NDA, and how quickly does Legal answer on the press release today?`],
    ["a part about right now", `${PRESS} Who signs the NDA, and how quickly does Legal answer on the press release now?`],
    ["a part too short to say what it's about", `We asked Legal about a press release. Who signs the NDA, and how quickly does Legal answer?`],
    ["a part that asks for no figure", `${PRESS} How long does the NDA run, and who in Legal answers on the press release?`],
  ])("refuses beside %s", (_label, question) => {
    expect(keeps(question, "bw_legal_trademark_and_brand_usage", LEGAL)).toBeNull();
  });

  // Must be refused: each near neighbour is true and on topic, and answers nothing that was asked. The set's questions
  // describe no situation, so each is also asked with one that names its words.
  it.each([
    ["bp006", "I'm back at work and pay for childcare, so I want the childcare subsidy.", "bw_hr_perks_and_allowances", "Employees can claim a commuter benefit of up to $120 a month for public transit."],
    ["bp007", "I drive a leased company car and I'm near the yearly mileage limit.", "bw_finance_corporate_card_policy", "Cardholders must upload receipts within 10 days of the purchase."],
    ["bp008", "A new hire asked about stock options when someone leaves.", "bw_hr_parental_leave_policy", "Each eligible parent receives 18 weeks of parental leave at full base pay."],
    ["bp009", "Brightwell pays an engineer who files a patent.", "bw_engineering_on_call_rotation", "An engineer who has more than **3 overnight pages** in one on-call week gets **1 day off in lieu**."],
    ["bp010", "I joined a gym and have the receipt for my gym allowance.", "bw_hr_perks_and_allowances", "Employees who work from home also receive an internet allowance of $40 a month."],
    ["bp011", "A sales rep earned commission on a new customer.", "bw_sales_customer_referral_program", "Referrals earn a flat payout of $2,500 for each new customer."],
    ["bp012", "I work in Denver, my salary is at the top of the B5 band and the bands get reviewed.", "bw_hr_performance_review_policy", "Bands are reviewed each February, as described in the Salary Bands document."],
    ["bp013", "The board let the CEO go.", "bw_executive_board_reporting_calendar", "Non-employee directors receive an annual retainer of $45,000 and $3,000 for each board meeting attended."],
  ])("still refuses %s beside a related fact, whatever the asker's situation names", (id, situation, documentId, quote) => {
    expect(keeps(questions.get(id)!, documentId, quote)).toBeNull();
    expect(keeps(`${situation} ${questions.get(id)}`, documentId, quote)).toBeNull();
  });

  // No document says what happened. The rule that shares the question's words answers nothing.
  it.each([
    ["I'm an on-call engineer. How many overnight pages did engineers get last week, and who reviews them?", "bw_engineering_on_call_rotation", "An engineer who has more than **3 overnight pages** in one on-call week gets **1 day off in lieu**."],
    ["I'm an on-call engineer. How many overnight pages do engineers get in a week, and who reviews them?", "bw_engineering_on_call_rotation", "An engineer who has more than **3 overnight pages** in one on-call week gets **1 day off in lieu**."],
    ["I refer customers in the referral program. How many referral payouts did I earn last year, and who approved them?", "bw_sales_customer_referral_program", "You can earn at most 5 referral payouts in a calendar year."],
    ["I refer customers in the referral program. How many referral payouts can I still earn, and who approves them?", "bw_sales_customer_referral_program", "You can earn at most 5 referral payouts in a calendar year."],
  ])("refuses %s", (question, documentId, quote) => {
    expect(keeps(question, documentId, quote)).toBeNull();
  });

  it("shows it with the missing-part line, though the turn may make no host pass", async () => {
    const question = "We want to share confidential information with an outside party. How many years is the term of each NDA from signature, and who signs it?";
    const signature = await ask(`${TERM} [2]\n\n${BRAIN_NOT_ENOUGH_EVIDENCE}`, { question: `Each NDA needs a signature. ${question}` });
    expect(signature.result).toMatchObject({ finalResponse: `${TERM} [2]`, missingPart: true });
    expect(signature.hostPass).not.toHaveBeenCalled();
    expect(signature.cover).not.toHaveBeenCalled();
  });
});

describe("a turn with searches left that found part of the question", () => {
  const TWO_PARTS = "Do they need to sign an NDA first, and how quickly does Legal answer on the press release?";
  const PARTIAL = `${NDA} [1]\n\n${BRAIN_NOT_ENOUGH_EVIDENCE}`;

  it("says a part is missing when the draft does, though the citation passes drop that sentence", async () => {
    const { result, hostPass } = await ask(PARTIAL, { question: TWO_PARTS, searches: 1 });
    expect(result.finalResponse).toBe(`${NDA}[1][3]`);
    expect(result.missingPart).toBe(true);
    expect(result.refusalReason).toBeUndefined();
    expect(hostPass).not.toHaveBeenCalled();
  });

  it("says so in an answer that showed its paragraphs early", async () => {
    const early: string[] = [];
    const { result } = await ask(PARTIAL, { question: TWO_PARTS, searches: 1, early });
    expect(early).toEqual([NDA]);
    expect(result.missingPart).toBe(true);
  });

  it.each([
    ["added a passage and lists nothing", { additions: `${TERM} [2]`, missing: false, unsure: false, unanswered: 0 }, TERM],
    ["added something else", { additions: `${TERM} [2]`, missing: true, unsure: false, unanswered: 1 }, TERM],
    ["found something that fails grounding", { additions: "Legal answers in a day. [2]", missing: false, unsure: false, unanswered: 0 }, NDA],
  ])("still does when the coverage pass %s", async (_label, coverage, shown) => {
    const { result, cover } = await ask(PARTIAL, { question: TWO_PARTS, searches: 1, coverage });
    expect(cover).toHaveBeenCalledTimes(1);
    expect(result.finalResponse).toContain(shown);
    expect(result.missingPart).toBe(true);
  });

  it("cites an exact fact the draft left uncited, and still says a part is missing", async () => {
    const { result, hostPass } = await ask(`${TERM}\n\n${BRAIN_NOT_ENOUGH_EVIDENCE}`, { question: TWO_PARTS, searches: 1 });
    expect(result.finalResponse).toBe(`${TERM}[2][4]`);
    expect(result.missingPart).toBe(true);
    expect(result.refusalReason).toBeUndefined();
    expect(hostPass).not.toHaveBeenCalled();
  });

  it("keeps the refusal of a question with one asked fact beside an uncited quote", async () => {
    const { result } = await ask(`${TERM}\n\n${BRAIN_NOT_ENOUGH_EVIDENCE}`, { question: "How quickly does Legal answer?", searches: 1 });
    expect(result.finalResponse).toBe(BRAIN_NOT_ENOUGH_EVIDENCE);
    expect(result.missingPart).toBe(false);
  });

  // The draft leaves the part out without a word, so only the coverage pass's list can tell.
  it.each([
    [true, "lists an open part", { additions: null, missing: true, unsure: false, unanswered: 1 }],
    [true, "adds one part and lists another", { additions: `${TERM} [2]`, missing: true, unsure: false, unanswered: 1 }],
    [true, "lists an open part beside a quote that fails grounding", { additions: "Legal answers in a day. [2]", missing: true, unsure: false, unanswered: 1 }],
    [false, "adds the part and lists nothing", { additions: `${TERM} [2]`, missing: false, unsure: false, unanswered: 0 }],
    [false, "lists nothing but had a quote dropped", { additions: null, missing: true, unsure: true, unanswered: 0 }],
  ])("says so %s for a silent draft when the coverage pass %s", async (missingPart, _label, coverage) => {
    const { result } = await ask(`${NDA} [1]`, { question: TWO_PARTS, searches: 1, coverage });
    expect(result.finalResponse).toContain(NDA);
    expect(result.missingPart).toBe(missingPart);
  });

  it("doesn't take a ticket waiting for approval for an open part", async () => {
    const createTicket = { name: "create_ticket", label: "Create ticket", description: "", parameters: {}, execute: vi.fn() } as unknown as AgentTool;
    const { result, cover } = await ask(`${NDA} [1]`, {
      question: `${TWO_PARTS} Also create a ticket.`,
      searches: 1,
      tools: [createTicket],
      propose: true,
      coverage: { additions: null, missing: true, unsure: false, unanswered: 1 },
    });
    expect(result.pendingApproval).toBe(true);
    expect(cover).toHaveBeenCalledTimes(1);
    expect(result.missingPart).toBe(false);
  });

  it("gives a found part beside a proposed ticket no second look after the search cap", async () => {
    const createTicket = { name: "create_ticket", label: "Create ticket", description: "", parameters: {}, execute: vi.fn() } as unknown as AgentTool;
    const { result, cover } = await ask(`${TERM} [2]\n\n${BRAIN_NOT_ENOUGH_EVIDENCE}`, {
      tools: [createTicket],
      propose: true,
      coverage: { additions: null, missing: true, unsure: false, unanswered: 2 },
    });
    expect(result.pendingApproval).toBe(true);
    expect(result.finalResponse).toBe(BRAIN_NOT_ENOUGH_EVIDENCE);
    expect(cover).not.toHaveBeenCalled();
  });

  it("stays a refusal when nothing in the draft holds up, or the draft is only a refusal", async () => {
    for (const draft of [BRAIN_NOT_ENOUGH_EVIDENCE, "The documents do not mention press releases."]) {
      const { result } = await ask(draft, { question: TWO_PARTS, searches: 1 });
      expect(result.finalResponse).toBe(BRAIN_NOT_ENOUGH_EVIDENCE);
      expect(result.missingPart).toBe(false);
    }
  });
});

describe("a draft with a line of the model's own above what it cites", () => {
  const TABLE = "| Office | Nightly cap |\n| --- | --- |\n| Dublin | €320 |\n| Denver | $260 |";
  const FLAT = "Location Nightly cap\nUnited States $260\nDublin and Ireland €320";
  const FACT = "Impact: Critical.";
  const passage = (content: string, index: number): SearchHit => ({ ...hits[0], chunkId: `lead__00${index}`, content, citation: { ...hits[0].citation, chunkId: `lead__00${index}`, documentId: `lead-${index}`, charEnd: content.length } });
  const found = [...[TABLE, FLAT, `These apply to every case.\n\n- ${FACT}\n- Owner: Legal.`].map(passage), hits[0]];
  const CAPPED = AGENT_BUDGETS.maxSearchKnowledge + 1;
  const spaced = (text: string) => text.replace(/\s*(\[\d\])/gu, "$1");

  it.each([
    ["a sentence", "Here's what I found:", `${NDA} [4]`],
    ["a table", "Here is what the documents say about it:", `${TABLE}[1]`],
    ["a table with its label below", "**The documents say:**", `${TABLE}\n\n[1]`],
    ["a PDF table's own lines", "Das steht dazu in den Dokumenten:", `${FLAT} [2]`],
    ["a short fact line", "Sure, here's what I found:", `${FACT} [3]`],
  ])("keeps %s under an empty lead-in, also after the search cap", async (_label, leadIn, cited) => {
    for (const searches of [1, CAPPED]) {
      const { result, hostPass } = await ask(`${leadIn}\n\n${cited}`, { searches, hits: found });
      expect(spaced(result.finalResponse)).toBe(spaced(cited));
      expect(result.missingPart).toBe(false);
      expect(hostPass).not.toHaveBeenCalled();
    }
  });

  it.each([
    "Here’s what the policy says:",
    "Here's what I found in the documents about it:",
    "Here is the answer:",
    "Of course! Here are the details:",
    "I found the following information.",
    "I found this in the documents:",
    "The documents say the following:",
    "According to the documents:",
    "Based on the retrieved documents:",
    "From the policy:",
    "**Answer:**",
    "Die Antwort:",
    "Hier ist, was ich gefunden habe:",
    "Hier ist die Antwort:",
    "Hier sind die Details:",
    "Das habe ich dazu in den Dokumenten gefunden:",
    "Folgendes steht in den Dokumenten:",
    "Laut den Dokumenten:",
    "Laut der Richtlinie:",
  ])("counts %j as empty, as a paragraph of its own only", (leadIn) => {
    expect(withoutEmptyLeadIns(`${leadIn}\n\n${NDA} [4]`)).toBe(`${NDA} [4]`);
    expect(withoutEmptyLeadIns(`${NDA} [4]\n\n${leadIn}\n\n${TERM} [5]`)).toBe(`${NDA} [4]\n\n${TERM} [5]`);
    for (const kept of [`Superseded caps. ${leadIn}\n\n${NDA} [4]`, `Superseded caps.\n${leadIn}\n\n${NDA} [4]`, `${leadIn} ${NDA} [4]`, `${NDA} [4]\n\n${leadIn}`]) {
      expect(withoutEmptyLeadIns(kept)).toBe(kept);
    }
  });

  it.each([
    "Superseded caps:",
    "## NDA",
    "**NDA signing**",
    "The documents don't say anything about contractors.",
    "If you're a contractor:",
    "I found the cap but nothing on the NDA:",
    "These rules no longer apply:",
    "Here's what I found in the old handbook:",
    "Superseded caps: [1]",
    "Nights in Rome cost up to €250.",
    "Veraltete Obergrenzen:",
    "Falls du freiberuflich arbeitest:",
    "Zur Obergrenze habe ich etwas gefunden, zur NDA nichts:",
  ])("shows nothing under %j, which can change or limit it", async (leadIn) => {
    for (const cited of [`${NDA} [4]`, `${TABLE} [1]`, `${NDA} [4]\n\n${TABLE} [1]\n\n${BRAIN_NOT_ENOUGH_EVIDENCE}`]) {
      for (const searches of [1, CAPPED]) {
        const { result, hostPass, cover } = await ask(`${leadIn}\n\n${cited}`, { searches, hits: found });
        expect(result.finalResponse).not.toMatch(/NDA must|Nightly cap/u);
        for (const pass of [hostPass, cover]) expect(pass).not.toHaveBeenCalled();
      }
    }
  });

  it("keeps a document's own heading with what it leads in to", async () => {
    const { result } = await ask(`## How Long an NDA Runs\n\n${TERM} [2]`, { searches: 1 });
    expect(result.finalResponse).toBe(`## How Long an NDA Runs[1][2][3][4]\n\n${TERM} [2][4]`);
  });

  it("keeps what was shown early and nothing under such a line after it", async () => {
    const early: string[] = [];
    const { result } = await ask(`${NDA} [4]\n\nIf you're a contractor:\n\n"${TERM}" [5]`, { searches: 1, early, hits: [...found, hits[1]] });
    expect(early).toEqual([NDA]);
    expect(result.finalResponse).toBe(`${NDA} [4]`);
  });

  it("refuses a table with a changed figure or the wrong label under an empty lead-in", async () => {
    for (const cited of [`${TABLE.replace("€320", "€400")} [1]`, `${TABLE} [2]`]) {
      const { result } = await ask(`Here's what I found:\n\n${cited}`, { searches: CAPPED, hits: found });
      expect(result.finalResponse).toBe(BRAIN_NOT_ENOUGH_EVIDENCE);
    }
  });
});

describe("a ticket that can't be proposed yet", () => {
  const createTicket = { name: "create_ticket", label: "Create ticket", description: "", parameters: {}, execute: vi.fn() } as unknown as AgentTool;
  const ASK = { question: "Create a ticket: my badge doesn't open the door", searches: 1, tools: [createTicket] };

  it("asks for the details the draft names, with no quote, repair or coverage pass", async () => {
    const { result, hostPass, cover } = await ask("Ticket details missing: priority, customer.", ASK);
    expect(result.ticketDetails).toEqual(["customer", "priority"]);
    expect(result.refusalReason).toBeUndefined();
    expect(result.pendingApproval).toBe(false);
    expect(createTicket.execute).not.toHaveBeenCalled();
    expect(hostPass).not.toHaveBeenCalled();
    expect(cover).not.toHaveBeenCalled();
  });

  it("asks without a search too, since the reply states no company fact", async () => {
    expect((await ask("Ticket details missing: customer", { ...ASK, searches: 0 })).result.ticketDetails).toEqual(["customer"]);
  });

  // A follow-up's history holds the host's own sentence, so the model may copy it.
  it("asks again when a follow-up still lacks a detail and the draft copies the host's sentence", async () => {
    const lists = [1, 2, 3, 4, 5, 6, 7].map((bits) => TICKET_DETAILS.filter((_, at) => bits & (1 << at)));
    for (const details of lists) {
      const { result, hostPass } = await ask(ticketDetailsText(details), {
        ...ASK,
        question: "It's for Harbor Freight Lines",
        history: [ASK.question, ticketDetailsText(["customer", "priority"])],
      });
      expect(result.ticketDetails).toEqual(details);
      expect(hostPass).not.toHaveBeenCalled();
    }
  });

  it("keeps the answer to another question in the same message", async () => {
    const { result } = await ask(`${TERM} [2]\n\nTicket details missing: customer`, ASK);
    expect(result.finalResponse).toBe(`${TERM} [2]`);
    expect(result.ticketDetails).toEqual(["customer"]);
  });

  it.each([
    ["a detail tickets don't have", "Ticket details missing: customer, phone number", ASK],
    ["words of its own after the list", "Ticket details missing: customer. Try the front desk.", ASK],
    ["an empty list", "Ticket details missing:", ASK],
    ["a changed copy of the host's sentence", `${ticketDetailsText(["customer"])} Call the front desk.`, ASK],
    ["no ticket tool in this turn", "Ticket details missing: customer", { ...ASK, tools: [] }],
  ])("isn't asked for %s", async (_label, draft, options) => {
    expect((await ask(draft, options)).result.ticketDetails).toBeUndefined();
  });

  it("gets no second look at a found part after the search cap", async () => {
    const coverage = { additions: null, missing: true, unsure: false, unanswered: 2 };
    const draft = `${TERM} [2]\n\n${BRAIN_NOT_ENOUGH_EVIDENCE}\n\nTicket details missing: customer`;
    const { result, cover } = await ask(draft, { tools: [createTicket], coverage });
    expect(result.ticketDetails).toEqual(["customer"]);
    expect(result.finalResponse).toBe(BRAIN_NOT_ENOUGH_EVIDENCE);
    expect(cover).not.toHaveBeenCalled();
  });

  it("is unavailable when a search failed and the draft holds no cited fact", async () => {
    const { result } = await ask("Ticket details missing: customer", { ...ASK, searches: 2, failAt: 2 });
    expect(result.finalResponse).toBe(BRAIN_KNOWLEDGE_UNAVAILABLE);
    expect(result.ticketDetails).toBeUndefined();
    expect(result.missingPart).toBe(false);
  });

  it("keeps the ticket reply under a cited fact found beside a failed search", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { result, hostPass, cover } = await ask(`${TERM} [2]\n\nTicket details missing: customer`, { ...ASK, searches: 2, failAt: 2 });
    warn.mockRestore();
    expect(result.finalResponse).toBe(`${TERM} [2]`);
    expect(result.ticketDetails).toEqual(["customer"]);
    expect(result.missingPart).toBe(true);
    expect(result.refusalReason).toBeUndefined();
    expect(hostPass).not.toHaveBeenCalled();
    expect(cover).not.toHaveBeenCalled();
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
    const { result, hostPass, cover } = await ask(draft, failed);
    expect(warn.mock.calls).toEqual([["facts_kept_beside_failed_search"]]);
    warn.mockRestore();
    expect(result.finalResponse).toBe(kept);
    expect(result.missingPart).toBe(true);
    expect(result.searchFailed).toBe(true);
    expect(result.aborted).toBe(false);
    expect(result.refusalReason).toBeUndefined();
    expect(hostPass).not.toHaveBeenCalled();
    expect(cover).not.toHaveBeenCalled();
  });

  it.each([
    ["a refusal", BRAIN_NOT_ENOUGH_EVIDENCE],
    ["a paraphrase", "NDAs last about three years. [2]"],
    ["only a section's heading", "How Long an NDA Runs [2]"],
    ["only a lead-in", `${LEAD_IN} [4]`],
  ])("is unavailable, never a refusal, for %s", async (_label, draft) => {
    const { result, hostPass, cover } = await ask(draft, failed);
    expect(result.finalResponse).toBe(BRAIN_KNOWLEDGE_UNAVAILABLE);
    expect(result.missingPart).toBe(false);
    expect(result.refusalReason).toBeUndefined();
    expect(hostPass).not.toHaveBeenCalled();
    expect(cover).not.toHaveBeenCalled();
  });
});

describe("a search the model called wrong, beside one that worked", () => {
  it("isn't reported as a failed search", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { result } = await ask(`${TERM} [2]`, { searches: 2, queries: ["press release", ""] });
    warn.mockRestore();
    // The turn itself still treats it as one: it keeps the cited fact and says a part is missing.
    expect(result).toMatchObject({ finalResponse: `${TERM} [2]`, missingPart: true, searchFailed: false });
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
