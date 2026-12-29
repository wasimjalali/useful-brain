import { describe, expect, it, vi } from "vitest";
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";

import type { CitedRetrievalResult } from "../answer/contract";
import { BudgetExceededError } from "../agent/budgets";
import { ExtractionTruncatedError } from "../agent/extraction-truncated";
import { SEARCH_KNOWLEDGE_TOOL } from "../agent/host-grounding";
import { runKnowledgeAgent } from "../agent/run";
import { FakeEmbeddingProvider } from "../retrieve/fake-embed";
import { MemoryChunkStore } from "../retrieve/memory-store";
import { KnowledgePipeline } from "../retrieve/pipeline";
import {
  createWorkersAiCitationRepair,
  createWorkersAiCoveragePass,
  passageAboutQuestion,
} from "./workers-ai-citation-repair";
import { createWorkersAiChatStream } from "./workers-ai-chat";
import { GLM_5_3_FLASH_ID, glm53FlashModel } from "./glm-5-3-flash";
import { CHAT_MODEL_ID } from "./selection";

const evidence: CitedRetrievalResult[] = [
  {
    rank: 1,
    score: 0.3,
    chunkId: "support-sla__targets__001",
    source: "support-sla-policy.md",
    section: "Response and Resolution Targets",
    text: "P1 tickets have a first-response target of 1 hour.",
    tokenEstimate: 12,
    citationLabel: "[1]",
    documentId: "support-sla-policy",
  },
];

describe("Workers AI citation repair", () => {
  it("returns only a strictly validated cited answer", async () => {
    const run = vi.fn().mockResolvedValue({
      choices: [
        {
          finish_reason: "stop",
          message: {
            content: JSON.stringify({
              quotes: [
                {
                  quote: "P1 tickets have a first-response target of 1 hour.",
                  citation: "[1]",
                },
              ],
            }),
          },
        },
      ],
    });
    const repair = createWorkersAiCitationRepair({ run }, GLM_5_3_FLASH_ID);

    await expect(
      repair({
        question: "What is the first-response target for a P1 support ticket?",
        evidence,
      }),
    ).resolves.toBe("P1 tickets have a first-response target of 1 hour. [1]");
    expect(run).toHaveBeenCalledWith(
      GLM_5_3_FLASH_ID,
      expect.objectContaining({
        stream: false,
        temperature: 0,
        seed: 7,
        max_completion_tokens: 4096,
        reasoning_effort: "low",
      }),
      { signal: undefined },
    );
    expect(run.mock.calls[0]?.[1]).not.toHaveProperty("chat_template_kwargs");
  });

  // Extraction decoding failures measured 2026-10-08 on the live worker:
  // 1. GLM-5.3 Flash ignores chat_template_kwargs.enable_thinking (its
  //    schema: "Reasoning cannot be disabled") and reasons at max effort;
  // 2. max-effort reasoning fills a 1,024-token cap, finish_reason
  //    "length", empty content, so coverage and repair return nothing;
  // 3. the fix must not send reasoning_effort to models that have a
  //    working thinking toggle or no reasoning schema at all.
  it("uses the lowest documented reasoning effort for models that cannot disable reasoning", async () => {
    const run = vi.fn().mockResolvedValue({
      choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ quotes: [] }) } }],
    });
    const cover = createWorkersAiCoveragePass({ run }, "@cf/zai-org/glm-5.3");
    await cover({ question: "What is the P1 response target?", draft: "None. [1]", evidence });
    expect(run.mock.calls[0]?.[1]).toMatchObject({ reasoning_effort: "low", max_completion_tokens: 4096 });
    expect(run.mock.calls[0]?.[1]).not.toHaveProperty("chat_template_kwargs");
  });

  it("sends the production chat model the thinking toggle and the 1,024-token cap, as the eval measured", async () => {
    const run = vi.fn().mockResolvedValue({
      choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ quotes: [] }) } }],
    });
    const cover = createWorkersAiCoveragePass({ run });
    await cover({ question: "What is the P1 response target?", draft: "None. [1]", evidence });
    expect(run.mock.calls[0]?.[0]).toBe("@cf/deepseek-ai/deepseek-v4.1-flash-1214");
    expect(run.mock.calls[0]?.[1]).toEqual({
      stream: false,
      temperature: 0,
      seed: 7,
      max_completion_tokens: 1024,
      chat_template_kwargs: { enable_thinking: false },
      messages: expect.any(Array),
    });
  });

  it("tells the coverage pass why each uncited document was hinted", async () => {
    const run = vi.fn().mockResolvedValue({
      choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ quotes: [] }) } }],
    });
    const twinEvidence: CitedRetrievalResult[] = [
      {
        ...evidence[0],
        chunkId: "process__windows__001",
        source: "records-request-process.md",
        documentId: "records-request-process",
        text: "The standard response window is 30 days. Complex requests can be extended by up to 60 days.",
      },
      {
        ...evidence[0],
        rank: 2,
        chunkId: "rights__rights__001",
        source: "customer-rights-policy.md",
        documentId: "customer-rights-policy",
        citationLabel: "[2]",
        text: "We respond within 30 days, extendable by up to 60 days with notice.",
      },
    ];
    await createWorkersAiCoveragePass({ run })({
      question: "How long do we have to answer a records request?",
      draft: "The standard response window is 30 days. Complex requests can be extended by up to 60 days. [1]",
      evidence: twinEvidence,
    });
    const user = (run.mock.calls[0]?.[1] as { messages: Array<{ role: string; content: string }> })
      .messages[1].content;
    expect(user).toContain(
      "The document behind [2] (customer-rights-policy.md) states the same figures as a cited draft paragraph",
    );
    // A candidate for the model to judge, never an assertion of the same rule.
    expect(user).toContain("Only if its Text states the same rule for the same topic");
    expect(user).not.toContain("so it states the same rule");
  });

  it("keeps the thinking toggle and the 1,024 cap for models that honor it", async () => {
    const run = vi.fn().mockResolvedValue({
      choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ quotes: [] }) } }],
    });
    await createWorkersAiCoveragePass({ run }, "@cf/google/gemma-4-26b-a4b-it")({
      question: "What is the P1 response target?",
      draft: "None. [1]",
      evidence,
    });
    await createWorkersAiCoveragePass({ run }, "@cf/meta/llama-4-scout-17b-16e-instruct")({
      question: "What is the P1 response target?",
      draft: "None. [1]",
      evidence,
    });
    expect(run.mock.calls[0]?.[1]).toMatchObject({
      max_completion_tokens: 1024,
      chat_template_kwargs: { enable_thinking: false },
    });
    expect(run.mock.calls[0]?.[1]).not.toHaveProperty("reasoning_effort");
    expect(run.mock.calls[1]?.[1]).toMatchObject({ max_completion_tokens: 1024 });
    expect(run.mock.calls[1]?.[1]).not.toHaveProperty("reasoning_effort");
    expect(run.mock.calls[1]?.[1]).not.toHaveProperty("chat_template_kwargs");
  });

  it("forwards the abort signal into the ai.run options", async () => {
    const controller = new AbortController();
    const seen: Array<{ signal?: AbortSignal } | undefined> = [];
    const run = vi.fn().mockImplementation(async (_model, _input, options) => {
      seen.push(options);
      return {
        choices: [
          {
            finish_reason: "stop",
            message: {
              content: JSON.stringify({
                quotes: [
                  {
                    quote: "P1 tickets have a first-response target of 1 hour.",
                    citation: "[1]",
                  },
                ],
              }),
            },
          },
        ],
      };
    });
    const repair = createWorkersAiCitationRepair({ run });

    await expect(
      repair({
        question: "What is the first-response target for a P1 support ticket?",
        evidence,
        signal: controller.signal,
      }),
    ).resolves.toBe("P1 tickets have a first-response target of 1 hour. [1]");
    expect(seen[0]?.signal).toBe(controller.signal);
  });

  it("rejects when the signal aborts during the repair call", async () => {
    const controller = new AbortController();
    const run = vi.fn().mockImplementation(async () => {
      controller.abort();
      return {
        choices: [
          {
            finish_reason: "stop",
            message: {
              content: JSON.stringify({
                quotes: [
                  {
                    quote: "P1 tickets have a first-response target of 1 hour.",
                    citation: "[1]",
                  },
                ],
              }),
            },
          },
        ],
      };
    });
    const repair = createWorkersAiCitationRepair({ run });

    await expect(
      repair({
        question: "What is the first-response target for a P1 support ticket?",
        evidence,
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
  });

  it("rejects without calling the model when the signal is already aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    const run = vi.fn();
    const repair = createWorkersAiCitationRepair({ run });

    await expect(
      repair({
        question: "What is the first-response target for a P1 support ticket?",
        evidence,
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(run).not.toHaveBeenCalled();
  });

  it("forwards the abort signal into the coverage run options", async () => {
    const controller = new AbortController();
    const seen: Array<{ signal?: AbortSignal } | undefined> = [];
    const run = vi.fn().mockImplementation(async (_model, _input, options) => {
      seen.push(options);
      return {
        choices: [
          {
            finish_reason: "stop",
            message: { content: JSON.stringify({ quotes: [] }) },
          },
        ],
      };
    });
    const cover = createWorkersAiCoveragePass({ run });

    await expect(
      cover({
        question: "What is the P1 response target?",
        draft: "P1 tickets have a first-response target of 1 hour.[1]",
        evidence,
        signal: controller.signal,
      }),
    ).resolves.toMatchObject({ additions: null });
    expect(seen[0]?.signal).toBe(controller.signal);
  });

  it("rejects when the signal aborts during the coverage call", async () => {
    const controller = new AbortController();
    const run = vi.fn().mockImplementation(async () => {
      controller.abort();
      return {
        choices: [
          {
            finish_reason: "stop",
            message: { content: JSON.stringify({ quotes: [] }) },
          },
        ],
      };
    });
    const cover = createWorkersAiCoveragePass({ run });

    await expect(
      cover({
        question: "What is the P1 response target?",
        draft: "P1 tickets have a first-response target of 1 hour.[1]",
        evidence,
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
  });

  it("rejects on the deadline when the repair call never settles", async () => {
    const run = vi.fn().mockImplementation(() => new Promise(() => undefined));
    const repair = createWorkersAiCitationRepair({ run });

    await expect(
      repair({
        question: "What is the first-response target for a P1 support ticket?",
        evidence,
        signal: AbortSignal.timeout(20),
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
  }, 2_000);

  it("rejects on the deadline when the coverage call never settles", async () => {
    const run = vi.fn().mockImplementation(() => new Promise(() => undefined));
    const cover = createWorkersAiCoveragePass({ run });

    await expect(
      cover({
        question: "What is the P1 response target?",
        draft: "P1 tickets have a first-response target of 1 hour.[1]",
        evidence,
        signal: AbortSignal.timeout(20),
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
  }, 2_000);

  it("ends a knowledge run on abort when the chat provider never settles", async () => {
    const abort = new AbortController();
    const run = vi.fn().mockImplementation(() => new Promise(() => undefined));
    setTimeout(() => abort.abort(), 20);
    const result = await runKnowledgeAgent({
      question: "What is the first-response target for a P1 support ticket?",
      pipeline: {
        search: async () => {
          throw new Error("search must not run");
        },
      },
      principal: { userId: "support", roles: ["standard"], departments: ["support"] },
      policyPrincipal: { id: "principal-alice" },
      conversationId: "c-hung-provider",
      abort,
      runtime: {
        model: glm53FlashModel(),
        stream: createWorkersAiChatStream({ run }),
      },
    });

    expect(run).toHaveBeenCalledTimes(1);
    expect(result.aborted).toBe(true);
  }, 2_000);

  it("fails closed when the repaired claim is not supported", async () => {
    const run = vi.fn().mockResolvedValue({
      choices: [
        {
          finish_reason: "stop",
          message: {
            content: JSON.stringify({
              quotes: [
                {
                  quote: "P1 tickets have a first-response target of 15 minutes.",
                  citation: "[1]",
                },
              ],
            }),
          },
        },
      ],
    });
    const repair = createWorkersAiCitationRepair({ run });

    await expect(repair({ question: "What is the holiday allowance?", evidence })).resolves.toBeNull();
  });

  it("falls back to a relevant exact evidence sentence", async () => {
    const run = vi.fn().mockResolvedValue({
      choices: [
        {
          finish_reason: "stop",
          message: { content: JSON.stringify({ quotes: [] }) },
        },
      ],
    });
    const repair = createWorkersAiCitationRepair({ run });

    await expect(
      repair({
        question: "What is the refund window for an annual plan?",
        evidence: [
          {
            ...evidence[0],
            text: "For annual plans, a customer may request a refund within 14 calendar days of the invoice date. For monthly plans, the window is 7 calendar days.",
          },
        ],
      }),
    ).resolves.toBe(
      "For annual plans, a customer may request a refund within 14 calendar days of the invoice date. [1]",
    );
  });

  it("covers a missing part with a verbatim quote and drops quotes already in the draft", async () => {
    const twoDocEvidence: CitedRetrievalResult[] = [
      evidence[0],
      {
        ...evidence[0],
        rank: 2,
        chunkId: "escalation__owners__001",
        source: "complaint-escalation.md",
        section: "ESC-3: VP Support",
        text: "ESC-3 complaints are owned by the VP of Support.",
        citationLabel: "[2]",
        documentId: "complaint-escalation",
      },
    ];
    const run = vi.fn().mockResolvedValue({
      choices: [
        {
          finish_reason: "stop",
          message: {
            content: JSON.stringify({
              quotes: [
                {
                  quote: "P1 tickets have a first-response target of 1 hour.",
                  citation: "[1]",
                },
                {
                  quote: "ESC-3 complaints are owned by the VP of Support.",
                  citation: "[2]",
                },
              ],
            }),
          },
        },
      ],
    });
    const cover = createWorkersAiCoveragePass({ run });

    await expect(
      cover({
        question: "What is the P1 response target and who owns ESC-3 complaints?",
        draft: "P1 tickets have a first-response target of 1 hour.[1]",
        evidence: twoDocEvidence,
      }),
    ).resolves.toMatchObject({ additions: "ESC-3 complaints are owned by the VP of Support. [2]" });
    expect(run).toHaveBeenCalledWith(
      CHAT_MODEL_ID,
      expect.objectContaining({ stream: false, temperature: 0 }),
      { signal: undefined },
    );
  });

  // Dedup by text alone drops an exact-sentence twin: the owner policy states
  // the same sentence as the cited process document, so its quote matches the
  // draft text but adds a citation the draft lacks.
  it("keeps the same sentence under a new citation label and drops a true duplicate", async () => {
    const twinEvidence: CitedRetrievalResult[] = [
      evidence[0],
      {
        ...evidence[0],
        rank: 2,
        chunkId: "owner__targets__001",
        source: "response-targets-policy.md",
        citationLabel: "[2]",
        documentId: "response-targets-policy",
      },
    ];
    const run = vi.fn().mockResolvedValue({
      choices: [
        {
          finish_reason: "stop",
          message: {
            content: JSON.stringify({
              quotes: [
                { quote: "P1 tickets have a first-response target of 1 hour.", citation: "[1]" },
                { quote: "P1 tickets have a first-response target of 1 hour.", citation: "[2]" },
              ],
            }),
          },
        },
      ],
    });
    await expect(
      createWorkersAiCoveragePass({ run })({
        question: "What is the P1 response target?",
        draft: "P1 tickets have a first-response target of 1 hour.[1]",
        evidence: twinEvidence,
      }),
    ).resolves.toMatchObject({ additions: "P1 tickets have a first-response target of 1 hour. [2]" });
  });

  const PRESS_RELEASE =
    "A company wants to announce a joint press release with us and see our roadmap first. Do they need to sign an NDA before that, how long does it run, and how quickly does Legal answer on the press release?";
  it.each([
    // The recorded wrong addition (evals/results/2026-12-23-two-documents), then the right answer to that question.
    [false, "another process that shares one word", PRESS_RELEASE, "Turnaround for Redlines", "Legal reviews redlines and returns them within 3 business days."],
    [true, "the asked process", PRESS_RELEASE, "Partner Use of the Marks", "A partner sends any joint press release to Legal before it goes out. Legal aims to respond within 5 business days."],
    [true, "a table row found by its identifier", "What is the top of the B5 band, and how soon do we decide?", "Denver Pay", "| B5 | $145,000 | $182,000 |"],
    [true, "the one thing a short follow-up asks", "And how long does it take, and who pays?", "Relocation", "The company pays the mover."],
    [false, "something else a short follow-up doesn't ask", "And how long does it take, and who pays?", "Relocation", "Boxes arrive within 3 days."],
    [false, "another process with the same number", "Can I get a refund after 30 days?", "Backups", "Backups are kept for 30 nights."],
  ])("says %s for a passage about %s", (about, _label, question, section, text) => {
    expect(passageAboutQuestion(question, { section, source: "policy.md", text })).toBe(about);
  });

  describe("a quoted line too short for sentence matching", () => {
    const LINE = "- **Impact:** Critical. Relay cannot deliver sync events to Hub.";
    const passage = (index: number, text: string): CitedRetrievalResult => ({
      ...evidence[0],
      rank: index,
      chunkId: `relay-errors__codes__00${index - 1}`,
      source: "relay-errors.md",
      section: "RLY-4102",
      text,
      citationLabel: `[${index}]`,
      documentId: "relay-errors",
    });
    const items = [
      passage(1, `Impact: Low. Relay retries sync events.\n\nRelay error RLY-4102 has an impact on Hub.\n${LINE}\n- **Owner:** Platform.`),
      passage(2, "Relay error RLY-4205 has an impact on Hub.\n- **Impact:** Low.\n- **Owner:** Support."),
      passage(4, "Impact: Low. Relay retries sync events.\n\nRelay error RLY-4300 has an impact on Hub."),
    ];
    const question = "What is the impact of Relay error RLY-4102 on Hub?";
    const passes = {
      repair: (quote: string, citation: string) =>
        createWorkersAiCitationRepair({ run: vi.fn().mockResolvedValue(quotesResponse([{ quote, citation }])) })({
          question,
          evidence: items,
          // Only the model's own quote counts, never the word-overlap fallback.
          strictTokens: ["impact"],
        }),
      coverage: async (quote: string, citation: string) =>
        (
          await createWorkersAiCoveragePass({ run: vi.fn().mockResolvedValue(quotesResponse([{ quote, citation }])) })({
            question,
            draft: "Relay error RLY-4102 has an impact on Hub. [1]",
            evidence: items,
          })
        ).additions,
    };

    it.each(["repair", "coverage"] as const)("is accepted by the %s pass from its own passage only", async (pass) => {
      await expect(passes[pass](LINE, "[1]")).resolves.toBe(`${LINE} [1]`);
      await expect(passes[pass](LINE, "[2]")).resolves.toBeNull();
      await expect(passes[pass]("- **Impact:** Critical.", "[1]")).resolves.toBeNull();
    });

    it.each([
      ["its own label", `${LINE} [1]`],
      ["a label no passage has", `${LINE} [99]`],
      ["a blank line inside", LINE.replace("Critical. ", "Critical.\n\n")],
    ])("is refused with %s", async (_name, quote) => {
      await expect(passes.repair(quote, "[1]")).resolves.toBeNull();
      await expect(passes.coverage(quote, "[1]")).resolves.toBeNull();
    });

    it("counts a passage's first line only when nothing was cut above it", async () => {
      const first = "Impact: Low. Relay retries sync events.";
      await expect(passes.coverage(first, "[1]")).resolves.toBe(`${first} [1]`);
      await expect(passes.coverage(first, "[4]")).resolves.toBeNull();
    });

    it("is refused when it makes a health claim", async () => {
      const claim = "- **Impact:** Cures headaches.";
      const run = vi.fn().mockResolvedValue(quotesResponse([{ quote: claim, citation: "[1]" }]));
      const cover = createWorkersAiCoveragePass({ run });
      await expect(
        cover({ question, draft: "", evidence: [passage(1, `Relay error RLY-4102 on Hub.\n${claim}\n- **Owner:** Platform.`)] }),
      ).resolves.toMatchObject({ additions: null });
    });
  });

  it("leaves out a quote from a passage about something else", async () => {
    const redlines = "Legal reviews redlines and returns them within 3 business days.";
    const pressRelease = "Legal aims to respond to a press release within 5 business days.";
    const run = vi.fn().mockResolvedValue({
      choices: [
        { message: { role: "assistant", content: JSON.stringify({ quotes: [{ quote: redlines, citation: "[1]" }, { quote: pressRelease, citation: "[2]" }] }) } },
      ],
    });
    await expect(
      createWorkersAiCoveragePass({ run })({
        question: PRESS_RELEASE,
        draft: "NDAs have a fixed three-year term.[3]",
        evidence: [
          { ...evidence[0], citationLabel: "[1]", source: "contract-review.md", section: "Turnaround for Redlines", text: redlines },
          { ...evidence[0], citationLabel: "[2]", source: "brand-usage.md", section: "Partner Use of the Marks", text: pressRelease },
        ],
      }),
    ).resolves.toMatchObject({ additions: `${pressRelease} [2]` });
  });

  it.each([
    [false, "every asked fact is stated", { quotes: [], unanswered: [] }],
    [true, "a fact is still open after its quotes", { quotes: [], unanswered: ["the gym allowance"] }],
    [true, "it doesn't say", { quotes: [] }],
  ])("reports missing %s when %s", async (missing, _label, reply) => {
    const run = vi.fn().mockResolvedValue({ choices: [{ message: { role: "assistant", content: JSON.stringify(reply) } }] });
    await expect(
      createWorkersAiCoveragePass({ run })({ question: "What is the P1 target and the gym allowance?", draft: "None. [1]", evidence }),
    ).resolves.toEqual({ additions: null, missing });
  });

  // The model lists what its own quotes leave open, and the host may drop those quotes.
  it.each([
    [true, "isn't an exact copy", "Every P1 ticket gets a gym pass.", "[1]"],
    [true, "is about something else", "Backups are kept for 30 nights.", "[2]"],
    [false, "is already in the draft", "P2 tickets have a target of 4 hours.", "[3]"],
  ])("reports missing %s when a quote %s, though the model lists nothing open", async (missing, _label, quote, citation) => {
    const kept = "P1 tickets have a first-response target of 1 hour.";
    const reply = { quotes: [{ quote: kept, citation: "[1]" }, { quote, citation }], unanswered: [] };
    const run = vi.fn().mockResolvedValue({ choices: [{ message: { role: "assistant", content: JSON.stringify(reply) } }] });
    await expect(
      createWorkersAiCoveragePass({ run })({
        question: "What are the P1 and P2 ticket targets, and what is the gym allowance?",
        draft: "P2 tickets have a target of 4 hours. [3]",
        evidence: [
          evidence[0],
          { ...evidence[0], citationLabel: "[2]", source: "storage.md", section: "Nightly", text: "Backups are kept for 30 nights." },
          { ...evidence[0], citationLabel: "[3]", text: "P2 tickets have a target of 4 hours." },
        ],
      }),
    ).resolves.toEqual({ additions: `${kept} [1]`, missing });
  });

  it("returns a repeated new quote once", async () => {
    const twoDocEvidence: CitedRetrievalResult[] = [
      evidence[0],
      {
        ...evidence[0],
        rank: 2,
        chunkId: "escalation__owners__001",
        source: "complaint-escalation.md",
        text: "ESC-3 complaints are owned by the VP of Support.",
        citationLabel: "[2]",
        documentId: "complaint-escalation",
      },
    ];
    const run = vi.fn().mockResolvedValue({
      choices: [
        {
          finish_reason: "stop",
          message: {
            content: JSON.stringify({
              quotes: [
                { quote: "ESC-3 complaints are owned by the VP of Support.", citation: "[2]" },
                { quote: "ESC-3 complaints are owned by the VP of Support. ", citation: "[2]" },
              ],
            }),
          },
        },
      ],
    });
    await expect(
      createWorkersAiCoveragePass({ run })({
        question: "What is the P1 response target and who owns ESC-3 complaints?",
        draft: "P1 tickets have a first-response target of 1 hour.[1]",
        evidence: twoDocEvidence,
      }),
    ).resolves.toMatchObject({ additions: "ESC-3 complaints are owned by the VP of Support. [2]" });
  });

  describe("words the answer already shows", () => {
    const passage = (label: string, documentId: string, section: string, text: string): CitedRetrievalResult => ({
      ...evidence[0],
      chunkId: `${documentId}__${label}`,
      source: `${documentId}.md`,
      documentId,
      section,
      text,
      citationLabel: label,
    });
    const additions = async (question: string, draft: string, passages: CitedRetrievalResult[], quotes: Array<[string, string]>) =>
      (
        await createWorkersAiCoveragePass({
          run: async () => ({
            choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ quotes: quotes.map(([quote, citation]) => ({ quote, citation })), unanswered: [] }) } }],
          }),
        })({ question, draft, evidence: passages })
      ).additions?.split("\n\n") ?? [];

    // Recorded on b2019 (evals/results/2026-12-23-two-documents/final-3): [2] and [4] are neighbouring chunks that overlap.
    it("aren't added again from an overlapping chunk of the same section, but are from another document", async () => {
      const short = "Brightwell answers a request within 30 days.";
      const long = `${short} A request that is complex or has high volume can be extended once, by up to 60 days, with notice to the requester.`;
      const policy = `${short} A complex or high-volume request can be extended once, by up to 60 days, and Brightwell tells the requester before the extension starts.`;
      await expect(
        additions(
          "A data subject request is dragging on. By how many days can we extend the window for a complex one, and how long do we keep the deletion logs afterwards?",
          "Deletion logs are kept for 3 years. [9]",
          [
            passage("[1]", "privacy-policy", "Individual Rights", policy),
            passage("[2]", "dpa-handbook", "Body", long),
            passage("[4]", "dpa-handbook", "Body", `Brightwell responds directly only if the DPA says so. ${short}`),
          ],
          [[policy, "[1]"], [long, "[2]"], [short, "[4]"]],
        ),
      ).resolves.toEqual([`${policy} [1]`, `${long} [2]`]);
    });

    it("are added from another section of the same document, which can be the other thing asked about", async () => {
      const impact = "- **Impact:** Critical. Sync stops for every customer.";
      const text = `${impact}\n- **Causes:** An expired certificate.`;
      await expect(
        additions(
          "What impact do the broker handshake error and the queue storage error have?",
          `${impact} [1]`,
          [passage("[1]", "error-reference", "E1: Broker handshake error", text), passage("[2]", "error-reference", "E2: Queue storage error", text)],
          [[impact, "[2]"]],
        ),
      ).resolves.toEqual([`${impact} [2]`]);
    });

    it("are matched as whole words, so 5 days isn't found in 15 days", async () => {
      const quote = "5 days of notice are needed.";
      await expect(
        additions(
          "How much notice does a major release need, and a minor release?",
          "15 days of notice are needed. [1]",
          [
            passage("[1]", "release-policy", "Notice", "For a major release, 15 days of notice are needed."),
            passage("[2]", "release-policy", "Notice", "For a minor release, 5 days of notice are needed."),
          ],
          [[quote, "[2]"]],
        ),
      ).resolves.toEqual([`${quote} [2]`]);
    });
  });

  it("recovers the quotes object when the model narrates before the JSON", async () => {
    const run = vi.fn().mockResolvedValue({
      choices: [
        {
          finish_reason: "stop",
          message: {
            content:
              'The draft misses the target. So output: {"quotes":[{"quote":"a mid-reasoning example that is not the answer","citation":"[9]"}]}\n\nLet me verify the exact text. Return JSON only.</think>{"quotes":[{"quote":"P1 tickets have a first-response target of 1 hour.","citation":"[1]"}]}',
          },
        },
      ],
    });
    const cover = createWorkersAiCoveragePass({ run });

    await expect(
      cover({
        question: "What is the P1 response target and the escalation owner?",
        draft: "Something unrelated.[1]",
        evidence,
      }),
    ).resolves.toMatchObject({ additions: "P1 tickets have a first-response target of 1 hour. [1]" });
  });

  it("returns no coverage additions for non-verbatim quotes", async () => {
    const run = vi.fn().mockResolvedValue({
      choices: [
        {
          finish_reason: "stop",
          message: {
            content: JSON.stringify({
              quotes: [
                { quote: "P1 tickets are answered within 60 minutes.", citation: "[1]" },
              ],
            }),
          },
        },
      ],
    });
    const cover = createWorkersAiCoveragePass({ run });

    await expect(
      cover({
        question: "What is the P1 response target and who owns ESC-3 complaints?",
        draft: "Something else entirely.[1]",
        evidence,
      }),
    ).resolves.toMatchObject({ additions: null });
  });

  it("never repairs or extracts a prohibited health claim", async () => {
    const run = vi.fn().mockResolvedValue({
      choices: [
        {
          finish_reason: "stop",
          message: {
            content: JSON.stringify({
              quotes: [
                {
                  quote: "This supplement cures headaches.",
                  citation: "[1]",
                },
              ],
            }),
          },
        },
      ],
    });
    const repair = createWorkersAiCitationRepair({ run });

    await expect(
      repair({
        question: "Can this supplement cure my headaches?",
        evidence: [{ ...evidence[0], text: "This supplement cures headaches." }],
      }),
    ).resolves.toBeNull();
  });
});

const identifierEvidence: CitedRetrievalResult[] = [
  {
    rank: 1,
    score: 0.3,
    chunkId: "error-codes__body__001",
    source: "error-codes.md",
    section: "Export Errors",
    text: "Export stalls page the on-call engineer. ERR-7702 means the export queue is stalled.",
    tokenEstimate: 16,
    citationLabel: "[1]",
    documentId: "error-codes",
  },
];

const twoDocumentEvidence: CitedRetrievalResult[] = [
  evidence[0],
  {
    ...evidence[0],
    rank: 2,
    chunkId: "escalation__owners__001",
    source: "complaint-escalation.md",
    section: "ESC-3: VP Support",
    text: "ESC-3 complaints are owned by the VP of Support.",
    citationLabel: "[2]",
    documentId: "complaint-escalation",
  },
];

function quotesResponse(quotes: Array<{ quote: string; citation: string }>) {
  return {
    choices: [
      {
        finish_reason: "stop",
        message: { content: JSON.stringify({ quotes }) },
      },
    ],
  };
}

// Truncated extraction (finish_reason "length", empty content). Failure
// modes:
// 1. it reads as "no quotes" (null), indistinguishable from a real answer;
// 2. citation repair caches it, so a later strict retry in
//    the same run replays the truncation instead of retrying;
// 3. the warning leaks evidence or reasoning text into logs;
// 4. a truncated response that did write content is treated as truncated.
describe("truncated extraction", () => {
  const truncated = {
    choices: [
      {
        finish_reason: "length",
        message: { content: "", reasoning_content: "Thinking about the P1 response target..." },
      },
    ],
    usage: { completion_tokens: 4096 },
  };

  it("rejects a truncated repair, warns without content and never caches it", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const run = vi.fn().mockResolvedValue(truncated);
    const repair = createWorkersAiCitationRepair({ run });
    const extractionCache = new Map<string, unknown>();
    const input = { question: "What is the P1 first-response target?", evidence, extractionCache };

    await expect(repair(input)).rejects.toBeInstanceOf(ExtractionTruncatedError);
    expect(extractionCache.size).toBe(0);
    await expect(repair(input)).rejects.toBeInstanceOf(
      ExtractionTruncatedError,
    );
    // The second pass asked the provider again instead of replaying.
    expect(run).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledTimes(2);
    const logged = String(warn.mock.calls[0]?.[0]);
    expect(JSON.parse(logged)).toMatchObject({ event: "extraction_truncated", pass: "repair" });
    expect(logged).not.toContain("P1");
    expect(logged).not.toContain("Thinking");
    warn.mockRestore();
  });

  it("rejects a truncated coverage pass instead of returning no additions", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const run = vi.fn().mockResolvedValue(truncated);
    await expect(
      createWorkersAiCoveragePass({ run })({
        question: "What is the P1 response target?",
        draft: "P1 tickets have a first-response target of 1 hour. [1]",
        evidence,
      }),
    ).rejects.toBeInstanceOf(ExtractionTruncatedError);
    expect(JSON.parse(String(warn.mock.calls[0]?.[0]))).toMatchObject({ pass: "coverage" });
    warn.mockRestore();
  });

  // 5. a length-limited answer cut off mid-JSON slips past the empty-content
  //    check: coverage returns null and repair caches it;
  // 6. an earlier complete example object in narration stands in for the
  //    final answer the budget cut off;
  // 7. the check reads only top-level choices while the parser also accepts
  //    result.choices.
  const cutOff = {
    choices: [
      {
        finish_reason: "length",
        message: { content: '{"quotes":[{"quote":"P1 tickets have a first-response target of 1 hour.","citat' },
      },
    ],
  };

  it("rejects incomplete JSON from a length-limited repair before caching it", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const run = vi.fn().mockResolvedValue(cutOff);
    const extractionCache = new Map<string, unknown>();
    await expect(
      createWorkersAiCitationRepair({ run })({
        question: "What is the P1 first-response target?",
        evidence,
        extractionCache,
      }),
    ).rejects.toBeInstanceOf(ExtractionTruncatedError);
    expect(extractionCache.size).toBe(0);
    warn.mockRestore();
  });

  it("rejects incomplete JSON from a length-limited coverage pass", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(
      createWorkersAiCoveragePass({ run: vi.fn().mockResolvedValue(cutOff) })({
        question: "What is the P1 response target?",
        draft: "Something else. [1]",
        evidence,
      }),
    ).rejects.toBeInstanceOf(ExtractionTruncatedError);
    warn.mockRestore();
  });

  it("does not accept an earlier example object when the final answer was cut off", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const narrated = {
      choices: [
        {
          finish_reason: "length",
          message: {
            content:
              'The shape is {"quotes":[]} so the answer is {"quotes":[{"quote":"P1 tickets have a first-response',
          },
        },
      ],
    };
    await expect(
      createWorkersAiCoveragePass({ run: vi.fn().mockResolvedValue(narrated) })({
        question: "What is the P1 response target?",
        draft: "Something else. [1]",
        evidence,
      }),
    ).rejects.toBeInstanceOf(ExtractionTruncatedError);
    warn.mockRestore();
  });

  // 8. the cut-off final object is too short to match '{"quotes"', so the
  //    earlier complete example is the last match and passes as the answer.
  it("rejects a complete example followed by a cut-off object", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const exampleThenCut = {
      choices: [{ finish_reason: "length", message: { content: 'Example: {"quotes":[]}. Answer: {"quo' } }],
    };
    const extractionCache = new Map<string, unknown>();
    await expect(
      createWorkersAiCitationRepair({ run: vi.fn().mockResolvedValue(exampleThenCut) })({
        question: "What is the P1 first-response target?",
        evidence,
        extractionCache,
      }),
    ).rejects.toBeInstanceOf(ExtractionTruncatedError);
    expect(extractionCache.size).toBe(0);
    await expect(
      createWorkersAiCoveragePass({ run: vi.fn().mockResolvedValue(exampleThenCut) })({
        question: "What is the P1 response target?",
        draft: "Something else. [1]",
        evidence,
      }),
    ).rejects.toBeInstanceOf(ExtractionTruncatedError);
    warn.mockRestore();
  });

  it("detects truncation inside a result.choices envelope", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(
      createWorkersAiCoveragePass({ run: vi.fn().mockResolvedValue({ result: truncated }) })({
        question: "What is the P1 response target?",
        draft: "Something else. [1]",
        evidence,
      }),
    ).rejects.toBeInstanceOf(ExtractionTruncatedError);
    warn.mockRestore();
  });

  it("parses a length-limited response that still wrote its answer", async () => {
    const run = vi.fn().mockResolvedValue({
      choices: [
        {
          finish_reason: "length",
          message: {
            content: JSON.stringify({
              quotes: [{ quote: "P1 tickets have a first-response target of 1 hour.", citation: "[1]" }],
            }),
          },
        },
      ],
    });
    await expect(
      createWorkersAiCitationRepair({ run })({ question: "What is the P1 first-response target?", evidence }),
    ).resolves.toBe("P1 tickets have a first-response target of 1 hour. [1]");
  });
});

describe("run-local extraction reuse", () => {
  it("reuses one extraction across a strict and an unfiltered pass", async () => {
    const run = vi.fn().mockResolvedValue(
      quotesResponse([
        { quote: "Export stalls page the on-call engineer.", citation: "[1]" },
      ]),
    );
    const repair = createWorkersAiCitationRepair({ run });
    const extractionCache = new Map<string, unknown>();
    const noteModelCall = vi.fn();
    const question = "What does error code ERR-7702 indicate?";

    // The strict pass rejects the quote for missing the identifier; the
    // other pass applies no token filter to the same extraction and
    // accepts it. Both reads come from one provider call.
    await expect(
      repair({
        question,
        evidence: identifierEvidence,
        strictTokens: ["ERR-7702"],
        extractionCache,
        noteModelCall,
      }),
    ).resolves.toBeNull();
    await expect(
      repair({
        question,
        evidence: identifierEvidence,
        extractionCache,
        noteModelCall,
      }),
    ).resolves.toBe("Export stalls page the on-call engineer. [1]");
    expect(run).toHaveBeenCalledTimes(1);
    expect(noteModelCall).toHaveBeenCalledTimes(1);
  });

  it("applies the lexical fallback to a reused empty-quotes extraction", async () => {
    const run = vi.fn().mockResolvedValue(quotesResponse([]));
    const repair = createWorkersAiCitationRepair({ run });
    const extractionCache = new Map<string, unknown>();
    const fallbackEvidence: CitedRetrievalResult[] = [
      {
        ...evidence[0],
        text: "For annual plans, a customer may request a refund within 14 calendar days of the invoice date. For monthly plans, the window is 7 calendar days.",
      },
    ];
    const input = {
      question: "What is the refund window for an annual plan?",
      evidence: fallbackEvidence,
      extractionCache,
    };
    const expected =
      "For annual plans, a customer may request a refund within 14 calendar days of the invoice date. [1]";

    await expect(repair(input)).resolves.toBe(expected);
    await expect(repair(input)).resolves.toBe(expected);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("treats malformed JSON as a valid extraction and serves retries from it", async () => {
    const run = vi.fn().mockResolvedValue({
      choices: [
        { finish_reason: "stop", message: { content: "the answer, without any JSON" } },
      ],
    });
    const repair = createWorkersAiCitationRepair({ run });
    const extractionCache = new Map<string, unknown>();

    await expect(
      repair({
        question: "What does error code ERR-7702 indicate?",
        evidence: identifierEvidence,
        strictTokens: ["ERR-7702"],
        extractionCache,
      }),
    ).resolves.toBeNull();
    await expect(
      repair({
        question: "What does error code ERR-7702 indicate?",
        evidence: identifierEvidence,
        strictTokens: ["ERR-7702"],
        extractionCache,
      }),
    ).resolves.toBeNull();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("never caches a provider failure", async () => {
    const run = vi
      .fn()
      .mockRejectedValueOnce(new Error("workers ai unavailable"))
      .mockResolvedValue(
        quotesResponse([
          { quote: "Export stalls page the on-call engineer.", citation: "[1]" },
        ]),
      );
    const repair = createWorkersAiCitationRepair({ run });
    const extractionCache = new Map<string, unknown>();

    await expect(
      repair({
        question: "What does error code ERR-7702 indicate?",
        evidence: identifierEvidence,
        extractionCache,
      }),
    ).rejects.toThrow("workers ai unavailable");
    await expect(
      repair({
        question: "What does error code ERR-7702 indicate?",
        evidence: identifierEvidence,
        extractionCache,
      }),
    ).resolves.toBe("Export stalls page the on-call engineer. [1]");
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("misses the cache when the evidence order changes", async () => {
    const run = vi.fn().mockResolvedValue(quotesResponse([]));
    const repair = createWorkersAiCitationRepair({ run });
    const extractionCache = new Map<string, unknown>();
    const question = "What is the P1 response target and who owns ESC-3 complaints?";

    await repair({ question, evidence: twoDocumentEvidence, extractionCache });
    await repair({
      question,
      evidence: [...twoDocumentEvidence].reverse(),
      extractionCache,
    });
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("does not cache an extraction aborted mid-request", async () => {
    const first = new AbortController();
    const run = vi
      .fn()
      .mockImplementationOnce(async () => {
        first.abort();
        return quotesResponse([
          { quote: "Export stalls page the on-call engineer.", citation: "[1]" },
        ]);
      })
      .mockResolvedValue(
        quotesResponse([
          { quote: "Export stalls page the on-call engineer.", citation: "[1]" },
        ]),
      );
    const repair = createWorkersAiCitationRepair({ run });
    const extractionCache = new Map<string, unknown>();

    await expect(
      repair({
        question: "What does error code ERR-7702 indicate?",
        evidence: identifierEvidence,
        signal: first.signal,
        extractionCache,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    await expect(
      repair({
        question: "What does error code ERR-7702 indicate?",
        evidence: identifierEvidence,
        extractionCache,
      }),
    ).resolves.toBe("Export stalls page the on-call engineer. [1]");
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("lets the host budget callback stop a provider call before it starts", async () => {
    const run = vi.fn();
    const repair = createWorkersAiCitationRepair({ run });

    await expect(
      repair({
        question: "What does error code ERR-7702 indicate?",
        evidence: identifierEvidence,
        extractionCache: new Map<string, unknown>(),
        noteModelCall: () => {
          throw new BudgetExceededError("TURN_LIMIT", "turn budget exhausted");
        },
      }),
    ).rejects.toThrow("turn budget exhausted");
    expect(run).not.toHaveBeenCalled();
  });

  it("keeps the extraction cache isolated between agent runs", async () => {
    const store = new MemoryChunkStore();
    const embedder = new FakeEmbeddingProvider(8);
    const text = "Employees accrue 1.5 days of leave per month.";
    const embeddings = await embedder.embedTexts([text]);
    store.upsert([
      {
        chunkId: "leave-policy__body__000",
        documentId: "leave-policy",
        title: "Leave Policy",
        sourceName: "Leave Policy",
        sourcePath: "leave-policy.md",
        sectionHeading: "Leave",
        content: text,
        chunkIndex: 0,
        charStart: 0,
        charEnd: text.length,
        accessScope: "public",
        allowedRoles: [],
        allowedDepartments: [],
        ownerUserId: "",
        embedding: embeddings[0],
      },
    ]);
    const pipeline = new KnowledgePipeline({ store, embedder });
    const faux = fauxProvider({ provider: "useful-brain-run-isolation" });
    const run = vi.fn().mockResolvedValue(
      quotesResponse([
        { quote: "Employees accrue 1.5 days of leave per month.", citation: "[1]" },
      ]),
    );
    const runTurn = () => {
      faux.setResponses([
        fauxAssistantMessage(
          [fauxText("Searching."), fauxToolCall(SEARCH_KNOWLEDGE_TOOL, { query: "leave" })],
          { stopReason: "toolUse" },
        ),
        fauxAssistantMessage([fauxText("Staff members gain 1.5 leave days every month.")], {
          stopReason: "stop",
        }),
      ]);
      return runKnowledgeAgent({
        question: "How much leave accrues each month?",
        pipeline,
        principal: { userId: "support", roles: ["standard"], departments: ["support"] },
        policyPrincipal: { id: "principal-alice" },
        conversationId: "c-run-isolation",
        runtime: {
          model: { ...faux.getModel(), api: "openai-completions" },
          stream: (model, context, options) =>
            faux.provider.streamSimple(model, context, options),
          repairGroundedAnswer: createWorkersAiCitationRepair({ run }),
        },
      });
    };

    const first = await runTurn();
    const second = await runTurn();

    // A shared or global cache would serve the second run's identical repair
    // request without a provider call; a run-local cache must not.
    expect(run).toHaveBeenCalledTimes(2);
    expect(first.finalResponse).toContain("Employees accrue 1.5 days of leave per month.");
    expect(second.finalResponse).toContain("Employees accrue 1.5 days of leave per month.");
  }, 20_000);
});
