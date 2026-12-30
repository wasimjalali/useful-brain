import { env } from "cloudflare:workers";
import { fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { AGENT_BUDGETS } from "../../../src/lib/agent/budgets";
import { BRAIN_NOT_ENOUGH_EVIDENCE } from "../../../src/lib/agent/host-grounding";
import { executeTurn, type ExecuteTurnInput } from "../../../src/lib/brain/execute-turn";
import { TICKET_DESK } from "../../../src/lib/contracts/approvals";
import type { OperationsDatabase } from "../../../src/lib/store/conversations";
import type { CorpusSql } from "../../../src/lib/retrieve/cloudflare-pipeline";
import { loadTurnSteps } from "../../../src/lib/store/turn-steps";
import { MAYA, seedChatCorpus } from "./chat-helpers";
import { seedPersonas, seedPrincipals } from "./seed";

// Every way a turn is refused or fails stores why on its trace's result step, which Activity shows.

beforeAll(async () => {
  await seedPrincipals();
  await seedPersonas();
  await seedChatCorpus();
});

type Script = Array<ReturnType<typeof fauxAssistantMessage>>;

function scripted(script: Script, beforeEachCall?: () => void) {
  const faux = fauxProvider({ provider: "turn-reasons-faux" });
  faux.setResponses(script);
  return {
    model: faux.getModel(),
    stream: ((model: never, context: never, options: never) => {
      beforeEachCall?.();
      return faux.provider.streamSimple(model, context, options);
    }) as never,
  };
}

let calls = 0;
const search = (query = "refund escalation retention") => fauxToolCall("search_knowledge", { query }, { id: `s-${calls++}` });
const searches = (count: number) => fauxAssistantMessage(Array.from({ length: count }, () => search()), { stopReason: "toolUse" });
const says = (text: string) => fauxAssistantMessage([fauxText(text)], { stopReason: "stop" });

async function turn(script: Script, overrides: Partial<ExecuteTurnInput> = {}) {
  const requestId = `req-reason-${calls++}`;
  const input: ExecuteTurnInput = {
    operations: env.OPERATIONS_DB as OperationsDatabase,
    corpus: env.CORPUS_DB as never,
    lockFor: (conversationId) => env.CONVERSATION.getByName(conversationId),
    principal: MAYA,
    question: "How are refunds escalated?",
    requestId,
    runtime: scripted(script),
    ...overrides,
  };
  const answer = await executeTurn(input).catch((error: unknown) => error);
  const row = await env.OPERATIONS_DB.prepare(`SELECT id FROM messages WHERE request_id = ? AND role = 'assistant'`)
    .bind(requestId)
    .first<{ id: string }>();
  const steps = await loadTurnSteps(env.OPERATIONS_DB as OperationsDatabase, row!.id);
  return { answer, result: steps.find((step) => step.step === "result")?.detail };
}

/** A corpus whose keyword channel is down. */
const brokenCorpus = {
  prepare(sql: string) {
    if (sql.includes("chunks_fts MATCH")) throw new Error("D1_ERROR: Network connection lost.");
    return env.CORPUS_DB.prepare(sql);
  },
} as unknown as CorpusSql;

const refused = (reason: string, extra: object = {}) => ({ answerType: "insufficient_evidence", reason, ...extra });
const failed = (reason: string, extra: object = {}) => ({ answerType: "unavailable", reason, ...extra });

describe("why a turn was refused", () => {
  it("says the model refused with passages in front of it", async () => {
    const { result } = await turn([searches(1), says(BRAIN_NOT_ENOUGH_EVIDENCE)]);
    expect(result).toEqual(refused("model_abstained_with_evidence"));
  });

  it("returns the reason on an unsaved turn, which has no trace", async () => {
    const answer = await executeTurn({
      operations: env.OPERATIONS_DB as OperationsDatabase,
      corpus: env.CORPUS_DB as never,
      lockFor: (conversationId) => env.CONVERSATION.getByName(conversationId),
      principal: MAYA,
      question: "How are refunds escalated?",
      requestId: "req-reason-unsaved",
      runtime: scripted([searches(5), says(BRAIN_NOT_ENOUGH_EVIDENCE)]),
      persistConversation: false,
    });
    expect(answer).toMatchObject({ turnReason: "model_abstained_with_evidence", searchCapped: true });
  });

  it("says the searches found nothing to answer from", async () => {
    const { result } = await turn([
      fauxAssistantMessage([search("zzzz qqqq xxxx")], { stopReason: "toolUse" }),
      says(BRAIN_NOT_ENOUGH_EVIDENCE),
    ]);
    expect(result).toEqual(refused("model_abstained"));
  });

  it("marks a refusal whose searches ran out", async () => {
    const { result, answer } = await turn([searches(5), says(BRAIN_NOT_ENOUGH_EVIDENCE)]);
    expect(result).toEqual(refused("model_abstained_with_evidence", { capped: true }));
    expect(answer).toMatchObject({ searchCapped: true });
  });

  it.each([
    ["an uncited claim", "Refunds are probably handled by someone."],
    ["a claim its passage doesn't state", "Refunds are escalated to the chief astronaut on Mars within nine parsecs.[1]"],
  ])("says the citation check rejected %s, not that the model refused", async (_name, draft) => {
    const { result } = await turn([searches(1), says(draft)]);
    expect(result).toEqual(refused("invalid_draft"));
  });

  it.each([
    ["answered", "Refunds take five days."],
    ["refused", BRAIN_NOT_ENOUGH_EVIDENCE],
  ])("says the model %s without searching", async (_name, reply) => {
    const { result } = await turn([says(reply)]);
    expect(result).toEqual(refused("no_search"));
  });

  it("says the draft after the cap didn't pass", async () => {
    const { result } = await turn([searches(5), says("Refunds are probably handled by someone.")]);
    expect(result).toEqual(refused("search_cap_invalid_draft", { capped: true }));
  });

  it("names the search limit when it cut off a message that also proposed a ticket", async () => {
    const ticket = { desk: TICKET_DESK, priority: "P1", customer: "Acme Logistics", subject: "Refund stuck" };
    const { result } = await turn([
      fauxAssistantMessage([...Array.from({ length: 5 }, () => search()), fauxToolCall("create_ticket", ticket)], {
        stopReason: "toolUse",
      }),
    ]);
    expect(result).toEqual(failed("search_limit", { capped: true }));
  });
});

describe("why a turn failed", () => {
  it.each([
    ["model_error", [fauxAssistantMessage([], { stopReason: "error", errorMessage: "provider down" })], {}],
    ["token_limit", [searches(1), says("refund ".repeat(4_000))], {}],
    ["tool_limit", [searches(5), searches(5)], { capped: true }],
    // Searches that find nothing, so the context stays under the token budget for all eight turns.
    ["turn_limit", Array.from({ length: 8 }, () => fauxAssistantMessage([search("zzzz qqqq")], { stopReason: "toolUse" })), { capped: true }],
  ] as const)("records %s", async (reason, script, extra) => {
    const { result } = await turn([...script]);
    expect(result).toEqual(failed(reason, extra));
  });

  it("doesn't call a malformed search call a failed search", async () => {
    const malformed = fauxAssistantMessage([search(), fauxToolCall("search_knowledge", { q: 1 }, { id: "bad" })], {
      stopReason: "toolUse",
    });
    const { result } = await turn([malformed, says(BRAIN_NOT_ENOUGH_EVIDENCE)]);
    expect(result).toEqual(failed("invalid_search_call"));
  });

  it("records a failed search", async () => {
    const { result } = await turn([searches(1), says(BRAIN_NOT_ENOUGH_EVIDENCE)], { corpus: brokenCorpus as never });
    expect(result).toEqual(failed("search_failed"));
  });

  it("records the time limit", async () => {
    const realNow = Date.now;
    let offset = 0;
    const clock = vi.spyOn(Date, "now").mockImplementation(() => realNow() + offset);
    let calledModel = 0;
    try {
      const { result } = await turn([], {
        runtime: scripted([searches(1), says(BRAIN_NOT_ENOUGH_EVIDENCE)], () => {
          if (++calledModel === 2) offset = AGENT_BUDGETS.wallTimeMs + 1_000;
        }),
      });
      expect(result).toEqual(failed("wall_time"));
    } finally {
      clock.mockRestore();
    }
  });

  it("records a stop and a chat that was still busy", async () => {
    const lock = (acquired: boolean) => () => ({
      acquire: async (runId: string) => (acquired ? { ok: true as const, runId } : { ok: false as const, runId }),
      cancelled: async () => true,
      release: async () => ({ ok: true as const }),
    });
    const stopped = await turn([searches(1), says(BRAIN_NOT_ENOUGH_EVIDENCE)], { lockFor: lock(true) as never });
    expect(stopped.result).toEqual(failed("stopped"));
    const busy = await turn([], { lockFor: lock(false) as never });
    expect(busy.result).toEqual(failed("busy"));
  });

  it("never stores a word of the question or of a passage", async () => {
    await turn([searches(1), says(BRAIN_NOT_ENOUGH_EVIDENCE)], { question: "Where is the Zanzibar clause?" });
    const rows = await env.OPERATIONS_DB.prepare(`SELECT detail_json FROM turn_steps`).all<{ detail_json: string }>();
    expect(rows.results.map((row) => row.detail_json).join("")).not.toMatch(/Zanzibar|refund escalation/u);
  });
});
