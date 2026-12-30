import { createAssistantMessageEventStream, type AssistantMessage } from "@earendil-works/pi-ai";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TICKET_DESK } from "../contracts/approvals";
import { answerFromEvidence, type GroundedAnswerParagraph } from "../answer/contract";
import { structuredJsonFromGroundedProse } from "../answer/prose-to-structured";
import type { SearchHit } from "../retrieve/types";
import { createCreateTicketTool } from "../connectors/tools";
import { IdempotentExecutor, MemoryIdempotencyStore } from "./approvals";
import { EarlyParagraphs, EarlyParagraphsConfigError, resolveEarlyParagraphs, type ProseCheck } from "./early-paragraphs";
import { BRAIN_NOT_ENOUGH_EVIDENCE } from "./host-grounding";
import { runKnowledgeAgent, type AgentRuntime } from "./run";

const LEAVE = "Parental leave lasts sixteen weeks at full pay.";
const NOTICE = "Employees give thirty days of notice before leave starts.";
const REMOTE = "Remote work needs a signed agreement with the manager.";
const TABLE = "Region | Days\n--- | ---\nDenver | 12\nDublin | 14";

const PASSAGES = [
  { id: "leave__body__000", doc: "leave", text: `${LEAVE} ${NOTICE}` },
  { id: "remote__body__000", doc: "remote", text: REMOTE },
  { id: "days__body__000", doc: "days", text: `Closed days per region\n\n${TABLE}` },
];

function hit(passage: (typeof PASSAGES)[number]): SearchHit {
  return {
    chunkId: passage.id,
    content: passage.text,
    score: 0.9,
    citation: {
      chunkId: passage.id,
      documentId: passage.doc,
      sourceName: passage.doc,
      sourcePath: `${passage.doc}.md`,
      sectionHeading: "Body",
      charStart: 0,
      charEnd: passage.text.length,
    },
  };
}

type Call = { id: string; name: string; arguments: Record<string, unknown> };
/** One scripted model message: its text in pieces, then its tool calls. */
type Script = { text?: string[]; calls?: Call[]; fail?: boolean; beforeEnd?: () => void };

const search = (id = "s-1"): Script => ({ calls: [{ id, name: "search_knowledge", arguments: { query: "leave" } }] });

/** Pieces of `size` characters, so paragraph breaks and labels are cut anywhere. */
function pieces(text: string, size = 7): string[] {
  return text.match(new RegExp(`[\\s\\S]{1,${size}}`, "gu")) ?? [];
}

function runtime(scripts: Script[], extra: Partial<AgentRuntime> = {}) {
  let calls = 0;
  const model = { id: "scripted", api: "openai-completions", provider: "scripted" } as AgentRuntime["model"];
  const stream = (() => {
    const script = scripts[calls++];
    if (!script) throw new Error("the script has no more model calls");
    const out = createAssistantMessageEventStream();
    const message = (content: AssistantMessage["content"], stopReason: AssistantMessage["stopReason"]): AssistantMessage => ({
      role: "assistant",
      content,
      api: "openai-completions",
      provider: "scripted",
      model: "scripted",
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
      stopReason,
      timestamp: 0,
    });
    void (async () => {
      out.push({ type: "start", partial: message([], "pending") });
      let text = "";
      for (const delta of script.text ?? []) {
        text += delta;
        out.push({ type: "text_delta", contentIndex: 0, delta, partial: message([{ type: "text", text }], "pending") });
        await Promise.resolve();
      }
      // Lets the reader catch up with what was written.
      await new Promise((resolve) => setTimeout(resolve, 0));
      script.beforeEnd?.();
      if (script.fail) {
        const failed = { ...message([], "error"), errorMessage: "model failed" };
        out.push({ type: "error", reason: "error", error: failed });
        out.end(failed);
        return;
      }
      const done = message(
        [
          ...(text ? [{ type: "text" as const, text }] : []),
          ...(script.calls ?? []).map((call) => ({ type: "toolCall" as const, ...call })),
        ],
        script.calls?.length ? "toolUse" : "stop",
      );
      out.push({ type: "done", reason: script.calls?.length ? "toolUse" : "stop", message: done });
      out.end(done);
    })();
    return out;
  }) as unknown as AgentRuntime["stream"];
  return { runtime: { model, stream, ...extra } satisfies AgentRuntime, modelCalls: () => calls };
}

async function run(
  scripts: Script[],
  options: {
    early?: boolean;
    question?: string;
    extra?: Partial<AgentRuntime>;
    failSearch?: (count: number) => boolean;
    abort?: AbortController;
    onShown?: (paragraph: GroundedAnswerParagraph) => void;
  } = {},
) {
  const shown: GroundedAnswerParagraph[] = [];
  const scripted = runtime(scripts, options.extra);
  let searches = 0;
  const result = await runKnowledgeAgent({
    question: options.question ?? "How long is parental leave?",
    pipeline: {
      search: async ({ query }) => {
        searches += 1;
        if (options.failSearch?.(searches)) throw new Error("search is down");
        return {
          hits: PASSAGES.map(hit),
          trace: { query, finalChunkIds: [], vectorScores: {}, keywordScores: {}, fusedScores: {}, rerankScores: {}, fingerprint: "test" },
        };
      },
    },
    principal: { userId: "maya", roles: ["standard"], departments: ["support"] },
    policyPrincipal: { id: "maya" },
    conversationId: "c-1",
    abort: options.abort,
    runtime: scripted.runtime,
    extraTools: [
      createCreateTicketTool({
        principal: { id: "maya" },
        conversationId: "c-1",
        executor: new IdempotentExecutor(new MemoryIdempotencyStore()),
        createTicket: async () => {
          throw new Error("runs only after an approval");
        },
      }),
    ],
    onParagraph:
      options.early === false
        ? undefined
        : (paragraph, index) => {
            expect(index).toBe(shown.length);
            shown.push(paragraph);
            options.onShown?.(paragraph);
          },
  });
  const stored = answerFromEvidence(structuredJsonFromGroundedProse(result.finalResponse, result.evidence), result.evidence);
  return { result, shown, stored, searches, modelCalls: scripted.modelCalls() };
}

const texts = (paragraphs: GroundedAnswerParagraph[]) => paragraphs.map((paragraph) => paragraph.text);

describe("early paragraphs", () => {
  it("shows a checked paragraph while the model still writes the next, and the answer starts with it", async () => {
    let atEnd: string[] = [];
    const shown: string[] = [];
    const { stored, result } = await run(
      [search(), { text: pieces(`${LEAVE}[1]\n\n${REMOTE}[2]`), beforeEnd: () => (atEnd = [...shown]) }],
      { onShown: ({ text }) => shown.push(text) },
    );
    expect(atEnd).toEqual([LEAVE]);
    expect(shown).toEqual([LEAVE, REMOTE]);
    expect(texts(stored.paragraphs)).toEqual([LEAVE, REMOTE]);
    expect(result.earlyParagraphs).toBe(2);
  });

  it("shows the finished draft before the coverage pass, which only adds after it", async () => {
    const shownBeforeCoverage: string[] = [];
    const seen: string[] = [];
    const { stored, shown } = await run([search(), { text: pieces(`${LEAVE}[1]`) }], {
      question: "How long is parental leave and what does remote work need?",
      onShown: ({ text }) => seen.push(text),
      extra: {
        coverAnswerParts: async () => {
          shownBeforeCoverage.push(...seen);
          return { additions: `${REMOTE}[2]`, missing: false, unsure: false, unanswered: 0 };
        },
      },
    });
    expect(shownBeforeCoverage).toEqual([LEAVE]);
    expect(texts(shown)).toEqual([LEAVE]);
    expect(texts(stored.paragraphs)).toEqual([LEAVE, REMOTE]);
  });

  it.each([
    ["a paraphrase", "Parental leave is about four months.[1]"],
    ["an uncited sentence", "Here is what I found."],
    ["a citation of another passage", `${LEAVE}[2]`],
    ["a label that names no evidence", `${LEAVE}[9]`],
  ])("never shows %s, nor anything after it", async (_label, first) => {
    let atEnd: string[] = [];
    const seen: string[] = [];
    await run([search(), { text: pieces(`${first}\n\n${REMOTE}[2]\n\n${NOTICE}[1]`), beforeEnd: () => (atEnd = [...seen]) }], {
      onShown: ({ text }) => seen.push(text),
    });
    expect(atEnd).toEqual([]);
  });

  it("shows and stores a table whole when only its delimiter row has the wrong number of cells", async () => {
    const written = (delimiter: string, rows = "Denver | 12\nDublin | 14") => `${LEAVE} [1]\n\nRegion | Days\n${delimiter}\n${rows}\n[3]`;
    for (const early of [true, false]) {
      const { result, shown } = await run([search(), { text: pieces(written("|---|")) }], { early });
      expect(result.finalResponse).toBe(written("| --- | --- |"));
      if (early) expect(shown.at(-1)?.text).toBe("Region | Days\n| --- | --- |\nDenver | 12\nDublin | 14");
    }
    // The rows still have to be the passage's, cell by cell.
    for (const rows of ["Denver | 12\nDublin | 15", "Denver | 12 | open\nDublin | 14"]) {
      const { result } = await run([search(), { text: pieces(written("|---|", rows)) }]);
      expect(result.finalResponse).not.toContain("---");
    }
  });

  it("holds a table back while anything may still join it, and shows it once the answer is final", async () => {
    let atEnd = -1;
    let count = 0;
    const onShown = () => (count += 1);
    const table = { text: pieces(`${TABLE}\n[3]\n\n${LEAVE}[1]`), beforeEnd: () => (atEnd = count) };
    const plain = await run([search(), table], { onShown });
    expect(atEnd).toBe(0);
    expect(plain.shown).toEqual(plain.stored.paragraphs);

    const covered = await run([search(), table], {
      question: "How many days in Denver and in Dublin?",
      extra: { coverAnswerParts: async () => ({ additions: null, missing: false, unsure: false, unanswered: 0 }) },
    });
    expect(covered.shown).toEqual([]);
  });

  it("keeps what it showed when the rest of the draft fails, without asking the model to repair it", async () => {
    let repairs = 0;
    const { stored, shown } = await run([search(), { text: pieces(`${LEAVE}[1]\n\nRemote work is easy to get.[2]`) }], {
      extra: {
        repairGroundedAnswer: async () => {
          repairs += 1;
          return `${REMOTE}[2]`;
        },
      },
    });
    expect(texts(shown)).toEqual([LEAVE]);
    expect(texts(stored.paragraphs)).toEqual([LEAVE]);
    expect(repairs).toBe(0);
  });

  it("keeps what it showed when the draft ends in a refusal of the other part", async () => {
    const { stored, shown } = await run([search(), { text: pieces(`${LEAVE}[1]\n\n${BRAIN_NOT_ENOUGH_EVIDENCE}`) }]);
    expect(texts(shown)).toEqual([LEAVE]);
    expect(stored).toEqual({ answerType: "grounded", paragraphs: shown });
  });

  it("makes no search after it showed a paragraph: the message that asked for one is the last", async () => {
    const { stored, searches, modelCalls } = await run([
      search(),
      { text: pieces(`${LEAVE}[1]\n\n${REMOTE}[2]`), calls: search("s-2").calls },
    ]);
    expect(searches).toBe(1);
    expect(modelCalls).toBe(2);
    expect(texts(stored.paragraphs)).toEqual([LEAVE, REMOTE]);
  });

  it("lets a message that showed nothing search again", async () => {
    const { searches, stored } = await run([
      search(),
      { text: pieces("Let me look for more."), calls: search("s-2").calls },
      { text: pieces(`${LEAVE}[1]`) },
    ]);
    expect(searches).toBe(2);
    expect(texts(stored.paragraphs)).toEqual([LEAVE]);
  });

  it.each([
    ["a refusal", `${BRAIN_NOT_ENOUGH_EVIDENCE}\n\nLet me look again.`],
    ["longer text than its first paragraph", `${"Let me look at this from another side. ".repeat(8)}\n\nOne moment.`],
  ])("judges the next message by itself after one that searched again beside %s", async (_label, first) => {
    let atEnd: string[] = [];
    const seen: string[] = [];
    await run(
      [
        search(),
        { text: pieces(first), calls: search("s-2").calls },
        { text: pieces(`${LEAVE}[1]\n\n${REMOTE}[2]`), beforeEnd: () => (atEnd = [...seen]) },
      ],
      { onShown: ({ text }) => seen.push(text) },
    );
    expect(atEnd).toEqual([LEAVE]);
  });

  it("keeps a proposed ticket beside what it showed", async () => {
    const { result, shown } = await run([
      search(),
      {
        text: pieces(`${LEAVE}[1]\n\n${REMOTE}[2]`),
        calls: [{ id: "t-1", name: "create_ticket", arguments: { desk: TICKET_DESK, customer: "Acme", priority: "P2", subject: "Leave" } }],
      },
    ]);
    expect(result.pendingApproval).toBe(true);
    // The second paragraph waits: a proposal that can't be recorded fails the turn.
    expect(texts(shown)).toEqual([LEAVE]);
  });

  it("shows nothing beside a failed search", async () => {
    const { shown } = await run(
      [
        { calls: [search("s-1").calls![0], search("s-2").calls![0]] },
        { text: pieces(`${LEAVE}[1]\n\n${REMOTE}[2]`) },
      ],
      { failSearch: (count) => count === 2 },
    );
    expect(shown).toEqual([]);
  });

  it("shows nothing after a stop", async () => {
    const abort = new AbortController();
    const { shown, result } = await run([search(), { text: pieces(`${LEAVE}[1]\n\n${REMOTE}[2]\n\n${NOTICE}[1]`) }], {
      abort,
      onShown: () => abort.abort(),
    });
    expect(texts(shown)).toEqual([LEAVE]);
    expect(result.aborted).toBe(true);
  });

  it("fails the run when the model breaks off after a paragraph was shown", async () => {
    const { result, shown } = await run([search(), { text: pieces(`${LEAVE}[1]\n\nRemote`), fail: true }]);
    expect(texts(shown)).toEqual([LEAVE]);
    expect(result.aborted).toBe(true);
  });

  it("starts every answer with exactly what it showed, for any mix of paragraphs cut anywhere", async () => {
    const parts = [
      `${LEAVE}[1]`,
      `${NOTICE}[1]`,
      `${LEAVE} ${NOTICE}[1]`,
      `${REMOTE}[2]`,
      `${REMOTE}`,
      `${REMOTE}\n\n[2]`,
      `${LEAVE}[1], [2]`,
      `**Leave:** "${LEAVE}" [1]`,
      `${TABLE}\n[3]`,
      "Region | Days\n--- | ---\nDublin | 14\n[3]",
      "Denver | 12[3]",
      "[1]",
      "Remote work is easy.[2]",
      BRAIN_NOT_ENOUGH_EVIDENCE,
      `The documents do not mention pets. ${LEAVE}[1]`,
    ];
    // A small seeded generator: the same 300 drafts every run.
    let seed = 260;
    const next = (below: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % below;
    };
    let shownCount = 0;
    for (let round = 0; round < 300; round += 1) {
      const draft = Array.from({ length: 1 + next(5) }, () => parts[next(parts.length)]).join(["\n\n", "\n \n", "\n\n\n"][next(3)]);
      const added = [null, `${REMOTE}[2]`, `${TABLE}\n[3]`, `${NOTICE}[1]`][next(4)];
      const script = () => [search(), { text: pieces(draft, 1 + next(40)) }];
      const options = {
        question: next(2) ? "How long is parental leave and what does remote work need?" : undefined,
        extra: { coverAnswerParts: async () => ({ additions: added, missing: false, unsure: false, unanswered: 0 }), repairGroundedAnswer: async () => `${REMOTE}[2]` },
      };
      const on = await run(script(), options);
      expect(on.stored.paragraphs.slice(0, on.shown.length), draft).toEqual(on.shown);
      if (on.shown.length > 0) expect(on.stored.answerType, draft).toBe("grounded");
      else {
        // Nothing shown: the answer is the one the setting off gives.
        expect(on.stored, draft).toEqual((await run(script(), { ...options, early: false })).stored);
      }
      shownCount += on.shown.length;
    }
    expect(shownCount).toBeGreaterThan(200);
  });
});

describe("a failure while a draft is watched", () => {
  afterEach(() => vi.restoreAllMocks());

  const model = { id: "scripted", api: "openai-completions", provider: "scripted" } as AgentRuntime["model"];
  const partial = { role: "assistant", content: [], stopReason: "pending" } as unknown as AssistantMessage;
  const delta = { type: "text_delta" as const, contentIndex: 0, delta: `${LEAVE}[1]\n\n`, partial };
  type Inner = Parameters<EarlyParagraphs["watch"]>[0];

  /** The message a watched stream ends with, or "hangs" when it never does. */
  async function watched(inner: Inner, check: ProseCheck | null, signal?: AbortSignal) {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const outer = new EarlyParagraphs(() => undefined).watch(inner, check, signal, model);
    const read = (async () => {
      for await (const event of outer) void event;
      return outer.result();
    })();
    const message = await Promise.race([read, new Promise<"hangs">((resolve) => setTimeout(resolve, 200, "hangs"))]);
    return { message, logged: logged.mock.calls.flat().join("\n") };
  }

  const writes = (): Inner => {
    const inner = createAssistantMessageEventStream();
    inner.push(delta);
    return inner;
  };
  const breaks = (error: Error) =>
    ({
      async *[Symbol.asyncIterator]() {
        yield delta;
        throw error;
      },
    }) as unknown as Inner;
  const endsWithNoMessage = (): Inner => {
    const inner = writes();
    inner.end();
    return inner;
  };
  const throws: ProseCheck = (prose) => {
    throw new TypeError(`cannot read ${prose}`);
  };

  it.each<[string, () => Inner, ProseCheck | null, string]>([
    ["a check that throws", writes, throws, "TypeError"],
    ["a model stream that throws", () => breaks(new RangeError(LEAVE)), null, "RangeError"],
    ["a model stream that ends with no message", endsWithNoMessage, null, "Error"],
  ])("ends the message as an error after %s, and logs its name without the text", async (_label, inner, check, name) => {
    const { message, logged } = await watched(inner(), check);
    expect(message).toMatchObject({ stopReason: "error", content: [], errorMessage: expect.stringContaining(name) });
    expect(logged).toBe(`early_paragraphs_failed ${name}`);
    expect(JSON.stringify(message)).not.toContain("sixteen");
  });

  it("ends as aborted when the turn was already stopped", async () => {
    const { message } = await watched(breaks(new Error("closed")), null, AbortSignal.abort());
    expect(message).toMatchObject({ stopReason: "aborted" });
  });

  it("fails the run, without another model call, when a paragraph can't be sent", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { result, modelCalls } = await run([search(), { text: pieces(`${LEAVE}[1]\n\n${REMOTE}[2]`) }], {
      onShown: () => {
        throw new Error("refused");
      },
    });
    expect(result.aborted).toBe(true);
    expect(modelCalls).toBe(2);
    expect(logged).toHaveBeenCalledWith("early_paragraphs_failed Error");
  });
});

describe("EARLY_PARAGRAPHS", () => {
  it("is off unless set, and refuses anything it doesn't know or wasn't measured on", () => {
    expect(resolveEarlyParagraphs({})).toBe("off");
    expect(resolveEarlyParagraphs({ EARLY_PARAGRAPHS: "on", CHAT_BACKEND: "workers-ai" })).toBe("on");
    expect(resolveEarlyParagraphs({ EARLY_PARAGRAPHS: "off", CHAT_BACKEND: "vertex-gateway" })).toBe("off");
    expect(() => resolveEarlyParagraphs({ EARLY_PARAGRAPHS: "true" })).toThrow(EarlyParagraphsConfigError);
    expect(() => resolveEarlyParagraphs({ EARLY_PARAGRAPHS: "on", CHAT_BACKEND: "vertex-gateway" })).toThrow(/runs only on Workers AI/);
  });
});
