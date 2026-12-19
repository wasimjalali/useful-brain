import { describe, expect, it, vi } from "vitest";
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";

import { IdempotentExecutor, MemoryIdempotencyStore } from "./approvals";
import { AGENT_BUDGETS } from "./budgets";
import { SEARCH_KNOWLEDGE_TOOL } from "./host-grounding";
import { runKnowledgeAgent } from "./run";
import { createCreateTicketTool } from "../connectors/tools";
import { TICKET_DESK } from "../contracts/approvals";
import type { SearchHit, SearchResponse } from "../retrieve/types";

// The sequential baseline is the same agent with pi's one-call-at-a-time
// executor: production code has no switch for it, so the test swaps the mode
// on the Agent pi-agent-core hands to run.ts and records what run.ts asked for.
const executor = vi.hoisted(() => ({
  override: undefined as "sequential" | "parallel" | undefined,
  requested: [] as Array<string | undefined>,
}));
vi.mock("@earendil-works/pi-agent-core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@earendil-works/pi-agent-core")>();
  class Agent extends actual.Agent {
    constructor(options: ConstructorParameters<typeof actual.Agent>[0]) {
      executor.requested.push(options.toolExecution);
      super(executor.override ? { ...options, toolExecution: executor.override } : options);
    }
  }
  return { ...actual, Agent };
});

const principal = { userId: "support", roles: ["standard"], departments: ["support"] };
const policyPrincipal = { id: "principal-alice" };

const SENTENCES = {
  leave: "Employees accrue 1.5 days of leave per month.",
  refund: "Annual plans have a fourteen day refund window.",
  expense: "Expense reports are due within 30 days of purchase.",
  remote: "Remote staff may work from approved countries for up to 60 days a year.",
  oncall: "On-call engineers acknowledge a page within 15 minutes.",
} as const;
type Topic = keyof typeof SENTENCES;

function hit(topic: Topic, score: number): SearchHit {
  return {
    chunkId: `${topic}__body__000`,
    content: SENTENCES[topic],
    score,
    citation: {
      chunkId: `${topic}__body__000`,
      documentId: `bw_${topic}_policy`,
      sourceName: `${topic} policy`,
      sourcePath: `brightwell/${topic}.md`,
      sectionHeading: "Summary",
      charStart: 0,
      charEnd: SENTENCES[topic].length,
    },
  };
}

// Overlapping hits: a chunk found by an earlier search keeps its label when
// a later one finds it again, so label numbers depend on commit order.
const RESULTS: Record<string, Topic[]> = {
  leave: ["leave"],
  refund: ["refund", "leave"],
  expense: ["expense"],
  remote: ["remote", "expense", "refund"],
  oncall: ["oncall"],
};

function response(query: string): SearchResponse {
  const hits = (RESULTS[query] ?? []).map((topic, index) => hit(topic, 0.9 - index * 0.1));
  return {
    hits,
    trace: {
      query,
      finalChunkIds: hits.map((item) => item.chunkId),
      vectorScores: Object.fromEntries(hits.map((item) => [item.chunkId, item.score - 0.05])),
      keywordScores: Object.fromEntries(hits.map((item) => [item.chunkId, item.score - 0.1])),
      fusedScores: Object.fromEntries(hits.map((item) => [item.chunkId, item.score])),
      rerankScores: Object.fromEntries(hits.map((item) => [item.chunkId, item.score])),
      fingerprint: "test",
      // One degraded search, so the degraded count is compared too.
      ...(query === "expense" ? { vectorChannelError: true } : {}),
    },
  };
}

/** Deterministic shuffle (mulberry32), so a failing order can be replayed by seed. */
function shuffled<T>(values: T[], seed: number): T[] {
  let state = seed >>> 0;
  const random = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out = [...values];
  for (let index = out.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    [out[index], out[swap]] = [out[swap]!, out[index]!];
  }
  return out;
}

/**
 * A pipeline whose searches finish only when the test says so. It holds
 * calls until `inFlight` of them are running at once (all searches of the
 * message in parallel mode, one in sequential mode), then finishes them in
 * the order `finishOrder` gives, so completion order differs from call order.
 */
function heldPipeline(input: { batches: number[]; parallel: boolean; seed: number }) {
  const called: string[] = [];
  const finished: string[] = [];
  const signals: AbortSignal[] = [];
  let held: Array<{ query: string; release: () => void }> = [];
  let batch = 0;
  let maxInFlight = 0;
  return {
    called,
    finished,
    signals,
    get maxInFlight() {
      return maxInFlight;
    },
    search: (args: { query: string; signal?: AbortSignal }) =>
      new Promise<SearchResponse>((resolve) => {
        called.push(args.query);
        if (args.signal) signals.push(args.signal);
        held.push({
          query: args.query,
          release: () => {
            finished.push(args.query);
            resolve(response(args.query));
          },
        });
        maxInFlight = Math.max(maxInFlight, held.length);
        const expected = input.parallel ? input.batches[batch]! : 1;
        if (held.length < expected) return;
        const ready = held;
        held = [];
        if (input.parallel) batch += 1;
        const order = shuffled(
          ready.map((_, position) => position),
          input.seed + batch,
        );
        // Finish them once the caller has started waiting on every one: a
        // search resolved inside its own call would finish last whatever the
        // order here says.
        queueMicrotask(() => {
          for (const index of order) ready[index]!.release();
        });
      }),
  };
}

const searches = (id: string, queries: string[]) =>
  fauxAssistantMessage(
    [
      fauxText("Searching."),
      ...queries.map((query, index) =>
        fauxToolCall(SEARCH_KNOWLEDGE_TOOL, { query }, { id: `${id}-${index}` }),
      ),
    ],
    { stopReason: "toolUse" },
  );
const answer = (text: string) => fauxAssistantMessage([fauxText(text)], { stopReason: "stop" });

type Scenario = {
  name: string;
  /** Searches per assistant message, as the pipeline will see them. */
  batches: number[];
  script: () => ReturnType<typeof fauxAssistantMessage>[];
};

// In call order the labels are leave [1], refund [2], expense [3], remote
// [4], oncall [5]. Any other commit order renumbers them and the cited
// answers below would no longer validate.
const SCENARIOS: Scenario[] = [
  {
    name: "two searches in one message",
    batches: [2],
    script: () => [
      searches("m1", ["leave", "refund"]),
      answer(`${SENTENCES.refund}[2]\n\n${SENTENCES.leave}[1]`),
    ],
  },
  {
    name: "four searches in one message",
    batches: [4],
    script: () => [
      searches("m1", ["leave", "refund", "expense", "remote"]),
      answer(`${SENTENCES.remote}[4]\n\n${SENTENCES.expense}[3]\n\n${SENTENCES.leave}[1]`),
    ],
  },
  {
    name: "two messages of searches, the second crossing the search cap",
    // Calls 1-4 run; call 5 in the second message is the soft cap block.
    batches: [2, 2],
    script: () => [
      searches("m1", ["leave", "refund"]),
      searches("m2", ["expense", "remote", "oncall"]),
      answer(`${SENTENCES.expense}[3]\n\n${SENTENCES.refund}[2]`),
    ],
  },
];

async function runScenario(scenario: Scenario, mode: "sequential" | "parallel", seed: number) {
  executor.override = mode;
  const pipeline = heldPipeline({ batches: scenario.batches, parallel: mode === "parallel", seed });
  const faux = fauxProvider({ provider: "parallel-search" });
  faux.setResponses(scenario.script());
  const modelSaw: unknown[] = [];
  let firstSearchHooks = 0;
  try {
    const result = await runKnowledgeAgent({
      question: "What do the leave, refund, expense and remote rules say?",
      pipeline,
      principal,
      policyPrincipal,
      conversationId: "c-parallel-search",
      onFirstSearchComplete: () => {
        firstSearchHooks += 1;
      },
      runtime: {
        model: { ...faux.getModel(), api: "openai-completions" },
        stream: (model, context, options) => {
          modelSaw.push(structuredClone(context.messages));
          return faux.provider.streamSimple(model, context, options);
        },
      },
    });
    return { result, pipeline, modelSaw, firstSearchHooks };
  } finally {
    executor.override = undefined;
  }
}

/**
 * The clock and the faux provider's per-instance api id differ between any
 * two runs; everything else must match.
 */
function withoutTimestamps(value: unknown): unknown {
  return JSON.parse(
    JSON.stringify(value, (key, nested) => (key === "timestamp" || key === "api" ? undefined : nested)),
  );
}

function comparable(run: Awaited<ReturnType<typeof runScenario>>) {
  const { result } = run;
  return {
    finalResponse: result.finalResponse,
    evidence: result.evidence,
    toolCalls: result.toolCalls,
    messages: withoutTimestamps(result.messages as AgentMessage[]),
    modelSaw: withoutTimestamps(run.modelSaw),
    aborted: result.aborted,
    errorMessage: result.errorMessage,
    refusalReason: result.refusalReason,
    vectorDegradedCount: result.vectorDegradedCount,
    pendingApproval: result.pendingApproval,
    searchesRun: run.pipeline.called,
    firstSearchHooks: run.firstSearchHooks,
  };
}

describe("parallel search_knowledge calls", () => {
  it("asks pi for parallel tool execution", async () => {
    executor.requested.length = 0;
    await runScenario(SCENARIOS[0]!, "parallel", 1);
    executor.override = undefined;
    const pipeline = heldPipeline({ batches: [1], parallel: true, seed: 1 });
    await runKnowledgeAgent({
      question: "How much leave accrues each month?",
      pipeline,
      principal,
      policyPrincipal,
      conversationId: "c-parallel-default",
    });
    expect(executor.requested.at(-1)).toBe("parallel");
  });

  for (const scenario of SCENARIOS) {
    it(`gives byte-identical results to one-at-a-time execution: ${scenario.name}`, async () => {
      const baseline = await runScenario(scenario, "sequential", 0);
      expect(baseline.pipeline.maxInFlight).toBe(1);
      // The scripted answers validate only with call-order labels.
      expect(baseline.result.finalResponse).toBe(scenario.script().at(-1)!.content.map((part) => (part.type === "text" ? part.text : "")).join(""));

      let reordered = 0;
      for (let seed = 1; seed <= 12; seed += 1) {
        const parallel = await runScenario(scenario, "parallel", seed);
        expect(parallel.pipeline.maxInFlight).toBe(Math.max(...scenario.batches));
        if (parallel.pipeline.finished.join() !== parallel.pipeline.called.join()) reordered += 1;
        expect(comparable(parallel), `seed ${seed}`).toEqual(comparable(baseline));
      }
      // The comparison means something only if searches did finish out of order.
      expect(reordered).toBeGreaterThan(0);
    });
  }

  it("still enforces the search cap: the capped call never reaches the pipeline", async () => {
    const run = await runScenario(SCENARIOS[2]!, "parallel", 3);
    expect(run.pipeline.called).toHaveLength(AGENT_BUDGETS.maxSearchKnowledge);
    expect(run.result.toolCalls.map((call) => call.status)).toEqual(["ok", "ok", "ok", "ok", "error"]);
    expect(run.result.toolCalls[4]?.redactedResult).toContain("search_knowledge budget exhausted");
  });

  it("commits nothing after an abort mid-batch, even a search that already finished", async () => {
    const abort = new AbortController();
    const releases = new Map<string, () => void>();
    const faux = fauxProvider({ provider: "parallel-search-abort" });
    faux.setResponses([searches("m1", ["leave", "refund", "expense"]), answer("unused")]);
    const pipeline = {
      search: (args: { query: string }) =>
        new Promise<SearchResponse>((resolve) => {
          releases.set(args.query, () => resolve(response(args.query)));
          if (releases.size === 3) {
            // The later searches finish; the first is still running when the
            // member stops the turn.
            queueMicrotask(() => {
              releases.get("refund")!();
              releases.get("expense")!();
              setTimeout(() => abort.abort(), 0);
            });
          }
        }),
    };
    const result = await runKnowledgeAgent({
      question: "What do the leave, refund and expense rules say?",
      pipeline,
      principal,
      policyPrincipal,
      conversationId: "c-parallel-abort",
      abort,
      runtime: {
        model: { ...faux.getModel(), api: "openai-completions" },
        stream: (model, context, options) => faux.provider.streamSimple(model, context, options),
      },
    });

    expect(releases.size).toBe(3);
    expect(result.aborted).toBe(true);
    expect(result.evidence).toEqual([]);
    expect(result.toolCalls.every((call) => call.status !== "ok")).toBe(true);
  });

  it("runs a message that mixes a search with create_ticket one call at a time, even if the tool claims parallel", async () => {
    const faux = fauxProvider({ provider: "parallel-search-ticket" });
    faux.setResponses([
      fauxAssistantMessage(
        [
          fauxText("Checking the rule, then drafting."),
          fauxToolCall(SEARCH_KNOWLEDGE_TOOL, { query: "refund" }, { id: "m1-0" }),
          fauxToolCall(
            "create_ticket",
            { desk: TICKET_DESK, priority: "P2", customer: "Acme", subject: "Refund request" },
            { id: "m1-1" },
          ),
        ],
        { stopReason: "toolUse" },
      ),
      answer("unused"),
    ]);
    const ticket = createCreateTicketTool({
      principal: policyPrincipal,
      conversationId: "c-parallel-ticket",
      executor: new IdempotentExecutor(new MemoryIdempotencyStore()),
      createTicket: async () => {
        throw new Error("create_ticket runs only after an approval");
      },
    });
    // A mutating tool that wrongly claims it may run in parallel.
    ticket.executionMode = "parallel";
    const result = await runKnowledgeAgent({
      question: "Open a ticket for Acme about their refund",
      pipeline: { search: async (args) => response(args.query) },
      principal,
      policyPrincipal,
      conversationId: "c-parallel-ticket",
      extraTools: [ticket],
      runtime: {
        model: { ...faux.getModel(), api: "openai-completions" },
        stream: (model, context, options) => faux.provider.streamSimple(model, context, options),
      },
    });

    // The ticket's policy check ran after the search had committed its
    // evidence: run in parallel it would have been refused for lack of it.
    expect(result.toolCalls.map((call) => [call.tool, call.status])).toEqual([
      [SEARCH_KNOWLEDGE_TOOL, "ok"],
      ["create_ticket", "pending_approval"],
    ]);
    expect(result.pendingApproval).toBe(true);
  });
});
