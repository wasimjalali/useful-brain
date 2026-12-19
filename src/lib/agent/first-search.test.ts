import { describe, expect, it } from "vitest";
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { Context } from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";

import { IdempotentExecutor, MemoryIdempotencyStore } from "./approvals";
import { AGENT_BUDGETS } from "./budgets";
import {
  FirstSearchConfigError,
  HOST_FIRST_SEARCH_CALL_ID,
  resolveFirstSearch,
  type FirstSearchMode,
} from "./first-search";
import {
  BRAIN_INVALID_CITATION,
  BRAIN_KNOWLEDGE_UNAVAILABLE,
  BRAIN_NOT_ENOUGH_EVIDENCE,
  SEARCH_KNOWLEDGE_TOOL,
} from "./host-grounding";
import { runKnowledgeAgent } from "./run";
import { createCreateTicketTool } from "../connectors/tools";
import { TICKET_DESK } from "../contracts/approvals";
import type { SearchHit, SearchResponse } from "../retrieve/types";

const principal = { userId: "support", roles: ["standard"], departments: ["support"] };
const policyPrincipal = { id: "principal-alice" };
const QUESTION = "How much leave do employees accrue each month?";

const SENTENCES = {
  leave: "Employees accrue 1.5 days of leave per month.",
  carry: "Unused leave carries over up to five days.",
  refund: "Annual plans have a fourteen day refund window.",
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

/** The question finds leave and carry-over; "refund" finds the refund rule. */
function recordingPipeline(options: { fail?: boolean } = {}) {
  const queries: string[] = [];
  return {
    queries,
    search: async (args: { query: string }): Promise<SearchResponse> => {
      queries.push(args.query);
      if (options.fail) throw new Error("vector index unavailable");
      const topics: Topic[] = args.query === "refund" ? ["refund"] : ["leave", "carry"];
      const hits = topics.map((topic, index) => hit(topic, 0.9 - index * 0.1));
      return {
        hits,
        trace: {
          query: args.query,
          finalChunkIds: hits.map((item) => item.chunkId),
          vectorScores: Object.fromEntries(hits.map((item) => [item.chunkId, item.score])),
          keywordScores: Object.fromEntries(hits.map((item) => [item.chunkId, item.score])),
          fusedScores: Object.fromEntries(hits.map((item) => [item.chunkId, item.score])),
          rerankScores: Object.fromEntries(hits.map((item) => [item.chunkId, item.score])),
          fingerprint: "test",
        },
      };
    },
  };
}

const search = (id: string, queries: string[]) =>
  fauxAssistantMessage(
    queries.map((query, index) => fauxToolCall(SEARCH_KNOWLEDGE_TOOL, { query }, { id: `${id}-${index}` })),
    { stopReason: "toolUse" },
  );
const answer = (text: string) => fauxAssistantMessage([fauxText(text)], { stopReason: "stop" });

async function run(input: {
  mode: FirstSearchMode;
  /** What the model says, call by call. */
  script: ReturnType<typeof fauxAssistantMessage>[];
  pipeline?: ReturnType<typeof recordingPipeline>;
  priorMessages?: AgentMessage[];
  abort?: AbortController;
  extraTools?: Parameters<typeof runKnowledgeAgent>[0]["extraTools"];
  question?: string;
}) {
  const faux = fauxProvider({ provider: `first-search-${input.mode}` });
  faux.setResponses(input.script);
  const pipeline = input.pipeline ?? recordingPipeline();
  const modelSaw: Context["messages"][] = [];
  const modelSignalAborted: boolean[] = [];
  let firstSearchHooks = 0;
  const result = await runKnowledgeAgent({
    question: input.question ?? QUESTION,
    pipeline,
    principal,
    policyPrincipal,
    conversationId: `c-first-search-${input.mode}`,
    firstSearch: input.mode,
    priorMessages: input.priorMessages,
    abort: input.abort,
    extraTools: input.extraTools,
    onFirstSearchComplete: () => {
      firstSearchHooks += 1;
    },
    runtime: {
      model: { ...faux.getModel(), api: "openai-completions" },
      stream: (model, context, options) => {
        modelSaw.push(structuredClone(context.messages));
        modelSignalAborted.push(options?.signal?.aborted === true);
        return faux.provider.streamSimple(model, context, options);
      },
    },
  });
  return {
    result,
    modelSaw,
    modelSignalAborted,
    queries: pipeline.queries,
    firstSearchHooks,
    unusedScript: faux.getPendingResponseCount(),
  };
}

const LEAVE_ANSWER = `${SENTENCES.leave}[1]`;

describe("FIRST_SEARCH", () => {
  it("defaults to model, accepts host and fails loud on anything else", () => {
    expect(resolveFirstSearch({})).toBe("model");
    expect(resolveFirstSearch({ FIRST_SEARCH: "model" })).toBe("model");
    expect(resolveFirstSearch({ FIRST_SEARCH: "host", CHAT_BACKEND: "workers-ai" })).toBe("host");
    expect(() => resolveFirstSearch({ FIRST_SEARCH: "Host" })).toThrow(FirstSearchConfigError);
    expect(() => resolveFirstSearch({ FIRST_SEARCH: "" })).toThrow(FirstSearchConfigError);
  });

  it("refuses host mode on the Gemini gateway, which it was never measured on", () => {
    expect(() => resolveFirstSearch({ FIRST_SEARCH: "host", CHAT_BACKEND: "vertex-gateway" })).toThrow(
      /FIRST_SEARCH=host runs only on Workers AI/,
    );
    expect(resolveFirstSearch({ FIRST_SEARCH: "model", CHAT_BACKEND: "vertex-gateway" })).toBe("model");
  });
});

describe("host-first search", () => {
  it("searches the question before the model's first call, which writes the answer", async () => {
    const host = await run({ mode: "host", script: [answer(LEAVE_ANSWER)] });

    expect(host.queries).toEqual([QUESTION]);
    expect(host.modelSaw).toHaveLength(1);
    expect(host.unusedScript).toBe(0);
    expect(host.firstSearchHooks).toBe(1);
    expect(host.result.finalResponse).toBe(LEAVE_ANSWER);
    expect(host.result.aborted).toBe(false);
    // The model reads the host's call and its result as the turn's first search.
    const [user, call, result] = host.modelSaw[0]!;
    expect(user?.role).toBe("user");
    expect(JSON.stringify(user)).toContain(QUESTION);
    expect(call).toMatchObject({
      role: "assistant",
      provider: "useful-brain-host",
      stopReason: "toolUse",
      content: [{ type: "toolCall", id: HOST_FIRST_SEARCH_CALL_ID, name: SEARCH_KNOWLEDGE_TOOL, arguments: { query: QUESTION } }],
      usage: { input: 0, output: 0 },
    });
    expect(result).toMatchObject({ role: "toolResult", toolCallId: HOST_FIRST_SEARCH_CALL_ID, isError: false });
  });

  it("records the same evidence, labels, tool calls and answer as a model that searched the question", async () => {
    const model = await run({ mode: "model", script: [search("m1", [QUESTION]), answer(LEAVE_ANSWER)] });
    const host = await run({ mode: "host", script: [answer(LEAVE_ANSWER)] });

    expect(model.modelSaw).toHaveLength(2);
    expect(host.modelSaw).toHaveLength(1);
    expect(host.queries).toEqual(model.queries);
    expect(host.result.evidence).toEqual(model.result.evidence);
    expect(host.result.evidence.map((item) => item.citationLabel)).toEqual(["[1]", "[2]"]);
    expect(host.result.toolCalls).toEqual(model.result.toolCalls);
    expect(host.result.finalResponse).toBe(model.result.finalResponse);
    expect(host.result.refusalReason).toBe(model.result.refusalReason);
    expect(host.firstSearchHooks).toBe(model.firstSearchHooks);
    // The answering call reads the same evidence, under the host's call id.
    const toolResultText = (messages: Context["messages"]) =>
      messages.filter((message) => message.role === "toolResult").map((message) => message.content);
    expect(toolResultText(host.modelSaw[0]!)).toEqual(toolResultText(model.modelSaw[1]!));
  });

  it("lets the model search again, with labels that continue after the host's", async () => {
    const host = await run({
      mode: "host",
      script: [search("m1", ["refund"]), answer(`${SENTENCES.refund}[3]\n\n${SENTENCES.leave}[1]`)],
    });

    expect(host.queries).toEqual([QUESTION, "refund"]);
    expect(host.result.evidence.map((item) => [item.citationLabel, item.documentId])).toEqual([
      ["[1]", "bw_leave_policy"],
      ["[2]", "bw_carry_policy"],
      ["[3]", "bw_refund_policy"],
    ]);
    expect(host.result.finalResponse).toBe(`${SENTENCES.refund}[3]\n\n${SENTENCES.leave}[1]`);
    expect(host.firstSearchHooks).toBe(1);
  });

  it("still checks every citation: an answer citing a label no search returned is refused", async () => {
    const host = await run({ mode: "host", script: [answer(`${SENTENCES.refund}[3]`)] });

    expect(host.result.finalResponse).toBe(BRAIN_INVALID_CITATION);
  });

  it("keeps a model refusal as a refusal with evidence", async () => {
    const host = await run({ mode: "host", script: [answer(BRAIN_NOT_ENOUGH_EVIDENCE)] });

    expect(host.result.finalResponse).toBe(BRAIN_NOT_ENOUGH_EVIDENCE);
    expect(host.result.refusalReason).toBe("model_abstained_with_evidence");
  });

  it("spends the search budget: the host's search counts toward the cap", async () => {
    // Host search plus four model searches is one over the cap of four.
    const host = await run({
      mode: "host",
      script: [search("m1", ["refund", "refund", "refund", "refund"]), answer(LEAVE_ANSWER)],
    });

    expect(host.queries).toHaveLength(AGENT_BUDGETS.maxSearchKnowledge);
    expect(host.result.toolCalls.map((call) => call.status)).toEqual(["ok", "ok", "ok", "ok", "error"]);
    expect(host.result.toolCalls[4]?.redactedResult).toContain("search_knowledge budget exhausted");
    // After a cap block only the model's own valid draft may stand.
    expect(host.result.finalResponse).toBe(LEAVE_ANSWER);
  });

  it("satisfies the ticket barrier: a proposal in the model's first call goes to approval", async () => {
    const ticket = createCreateTicketTool({
      principal: policyPrincipal,
      conversationId: "c-first-search-host",
      executor: new IdempotentExecutor(new MemoryIdempotencyStore()),
      createTicket: async () => {
        throw new Error("create_ticket runs only after an approval");
      },
    });
    const host = await run({
      mode: "host",
      question: "Open a P2 ticket for Acme about leave accrual",
      extraTools: [ticket],
      script: [
        fauxAssistantMessage(
          [
            fauxText(LEAVE_ANSWER),
            fauxToolCall(
              "create_ticket",
              { desk: TICKET_DESK, priority: "P2", customer: "Acme", subject: "Leave accrual" },
              { id: "t-1" },
            ),
          ],
          { stopReason: "toolUse" },
        ),
      ],
    });

    expect(host.result.toolCalls.map((call) => [call.tool, call.status])).toEqual([
      [SEARCH_KNOWLEDGE_TOOL, "ok"],
      ["create_ticket", "pending_approval"],
    ]);
    expect(host.result.pendingApproval).toBe(true);
  });

  it("fails the turn as unavailable when the host's search fails", async () => {
    const host = await run({
      mode: "host",
      pipeline: recordingPipeline({ fail: true }),
      script: [answer(BRAIN_NOT_ENOUGH_EVIDENCE)],
    });

    expect(host.queries).toEqual([QUESTION]);
    expect(host.result.finalResponse).toBe(BRAIN_KNOWLEDGE_UNAVAILABLE);
    expect(host.result.evidence).toEqual([]);
    expect(host.result.toolCalls.map((call) => call.tool)).toEqual([SEARCH_KNOWLEDGE_TOOL]);
  });

  it("runs nothing after a Stop that landed before the turn", async () => {
    const abort = new AbortController();
    abort.abort();
    const host = await run({ mode: "host", abort, script: [answer(LEAVE_ANSWER)] });

    expect(host.result.aborted).toBe(true);
    expect(host.queries).toEqual([]);
    expect(host.modelSaw).toEqual([]);
    expect(host.result.evidence).toEqual([]);
    expect(host.result.toolCalls).toEqual([]);
  });

  it("records no evidence and starts no model work after a Stop during the host's search", async () => {
    const abort = new AbortController();
    const queries: string[] = [];
    const pipeline = {
      queries,
      search: (args: { query: string; signal?: AbortSignal }) =>
        new Promise<SearchResponse>((_resolve, reject) => {
          queries.push(args.query);
          args.signal?.addEventListener("abort", () => reject(args.signal!.reason));
          setTimeout(() => abort.abort(), 0);
        }),
    };
    const host = await run({ mode: "host", abort, pipeline, script: [answer(LEAVE_ANSWER)] });

    expect(queries).toEqual([QUESTION]);
    expect(host.result.aborted).toBe(true);
    // pi may still open the next stream, but only with the Stop's signal.
    expect(host.modelSignalAborted.every(Boolean)).toBe(true);
    expect(host.result.evidence).toEqual([]);
    expect(host.result.toolCalls.every((call) => call.status !== "ok")).toBe(true);
  });

  it("leaves a follow-up's first search to the model, which can read the conversation", async () => {
    const prior = await run({ mode: "model", script: [search("m1", [QUESTION]), answer(LEAVE_ANSWER)] });
    const followUp = await run({
      mode: "host",
      question: "And how much carries over?",
      priorMessages: prior.result.messages,
      script: [search("m2", ["leave carry over"]), answer(`${SENTENCES.carry}[2]`)],
    });

    expect(followUp.queries).toEqual(["leave carry over"]);
    expect(followUp.modelSaw).toHaveLength(2);
    expect(followUp.result.finalResponse).toBe(`${SENTENCES.carry}[2]`);
  });

  it("needs the search tool in host mode", async () => {
    await expect(
      runKnowledgeAgent({
        question: QUESTION,
        pipeline: recordingPipeline(),
        principal,
        policyPrincipal,
        conversationId: "c-first-search-no-tool",
        firstSearch: "host",
        tools: [],
      }),
    ).rejects.toThrow("firstSearch host needs the search_knowledge tool");
  });
});
