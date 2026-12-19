import { env } from "cloudflare:workers";
import { fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { executeTurn } from "../../../src/lib/brain/execute-turn";
import type { OperationsDatabase } from "../../../src/lib/store/conversations";
import { loadReplay } from "../../../src/lib/store/conversations";
import { promoteGeneration } from "../../../src/lib/store/corpus-d1";
import { seedCorpusDocuments } from "../../../src/lib/store/corpus-seed";
import { MAYA } from "./chat-helpers";
import { createRoundTripMeter } from "./round-trips";
import { seedPersonas, seedPrincipals } from "./seed";

// A stored chat answer waits on D1 and the conversation's Durable Object before the
// model starts (setup) and after it stops (completion). Each sequential round trip is a
// network hop the member waits for, so both stretches are held to a budget here.

const SENTENCE = "Annual leave accrues at two days per month of service.";

const meter = createRoundTripMeter();
const operations = meter.wrap(env.OPERATIONS_DB) as OperationsDatabase;
const corpus = meter.wrap(env.CORPUS_DB);

beforeAll(async () => {
  await seedPrincipals();
  await seedPersonas();
  const seeded = await seedCorpusDocuments({
    db: env.CORPUS_DB,
    documents: [
      {
        documentId: "doc-leave-accrual",
        title: "Leave Accrual",
        sourceName: "Leave Accrual",
        sourcePath: "brightwell/hr/leave-accrual.md",
        accessScope: "public",
        allowedRoles: [],
        allowedDepartments: [],
        body: `# Leave Accrual\n\n## Accrual\n\n${SENTENCE}`,
        metadata: { department: "hr", version: "1.0", effective_date: "2026-01-01" },
      },
    ],
  });
  await promoteGeneration(env.CORPUS_DB, seeded.generationId);
});

// The cancellation watch polls the lock every 250 ms beside the turn. Frozen timers keep
// it to its first poll, so only the turn's own round trips are counted.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});

afterEach(() => {
  vi.useRealTimers();
});

/**
 * Runs one stored turn with a scripted model (search, then a cited answer) and returns
 * the waves before the first model call and the waves after the last one.
 */
async function meteredTurn(requestId: string, conversationId?: string) {
  const faux = fauxProvider({ provider: "turn-round-trips-faux" });
  // A real model call takes seconds, so the progress writes queued before it have long
  // landed when it answers. The scripted one answers once every round trip has settled.
  const thinking = (reply: ReturnType<typeof fauxAssistantMessage>) => async () => {
    await meter.settled();
    return reply;
  };
  faux.setResponses([
    thinking(
      fauxAssistantMessage([fauxToolCall("search_knowledge", { query: "annual leave accrual" })], {
        stopReason: "toolUse",
      }),
    ),
    thinking(fauxAssistantMessage([fauxText(`${SENTENCE} [1]`)], { stopReason: "stop" })),
  ]);
  let modelCalls = 0;
  let setup: number | undefined;
  const stream = faux.provider.streamSimple;
  meter.reset();
  const answer = await executeTurn({
    operations,
    corpus: corpus as never,
    lockFor: (id) => {
      const real = env.CONVERSATION.getByName(id);
      return {
        acquire: (runId) => meter.track(() => real.acquire(runId)),
        // After the last model call, the turn's own stop check is the first round trip
        // of completion: the count starts again there.
        cancelled: () => {
          if (modelCalls === 2) {
            meter.reset();
            modelCalls = 3;
          }
          return meter.track(() => real.cancelled());
        },
        release: (runId) => meter.track(() => real.release(runId)),
        setStage: (runId, stage, count) => meter.track(() => real.setStage(runId, stage, count)),
      };
    },
    principal: MAYA,
    question: "How does annual leave accrue?",
    requestId,
    conversationId,
    runtime: {
      model: faux.getModel(),
      stream: ((...args: Parameters<typeof stream>) => {
        modelCalls += 1;
        setup ??= meter.depth;
        return stream(...args);
      }) as never,
    },
  });
  return { answer, setup: setup!, completion: meter.depth };
}

/**
 * The most sequential round trips (D1 and the conversation's Durable Object) each stretch
 * may take. Raise one only with a measured reason in the PR. Setup: the active
 * generation; the turn's creation in one batch (the readable count beside it); the lock;
 * the post-lock status check beside history. Completion: the stop check; the completion
 * batch beside the last progress write; the release beside the turn's steps.
 */
// For a grounded answer. An insufficient_evidence answer adds the best-candidate-department
// read and update beside the release, so its completion takes about 5 (main took more).
const BUDGETS = { firstSetup: 4, followUpSetup: 4, completion: 3 };

describe("round trips around a stored chat answer", () => {
  it("a first turn and a follow-up stay within their setup and completion budgets", async () => {
    const first = await meteredTurn("rt-chat-first");
    const followUp = await meteredTurn("rt-chat-follow-up", first.answer.conversationId);
    expect(first.setup, "first turn setup").toBeLessThanOrEqual(BUDGETS.firstSetup);
    expect(followUp.setup, "follow-up setup").toBeLessThanOrEqual(BUDGETS.followUpSetup);
    expect(first.completion, "first turn completion").toBeLessThanOrEqual(BUDGETS.completion);
    expect(followUp.completion, "follow-up completion").toBeLessThanOrEqual(BUDGETS.completion);

    // The waves did their work: a grounded answer whose stored snapshot is the evidence returned.
    // A member's response shows labels, not chunk ids or scores: compare what it keeps.
    type Row = { rank: number; source: string; section: string; text: string; citationLabel: string };
    const cited = (results: Row[]) =>
      results.map(({ rank, source, section, text, citationLabel }) => ({ rank, source, section, text, citationLabel }));
    for (const turn of [first, followUp]) {
      expect(turn.answer.structuredAnswer.answerType).toBe("grounded");
      const stored = await loadReplay(env.OPERATIONS_DB, turn.answer.assistantMessageId!, MAYA.id);
      expect(stored?.retrieval.results.length).toBeGreaterThan(0);
      expect(cited(stored!.retrieval.results)).toEqual(cited(turn.answer.retrieval.results));
      expect(stored?.answer).toBe(turn.answer.answer);
    }
    const lock = env.CONVERSATION.getByName(first.answer.conversationId!);
    expect(await lock.status()).toEqual({ runId: null });
  });
});
