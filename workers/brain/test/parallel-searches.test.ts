import { env } from "cloudflare:workers";
import { fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import { beforeAll, describe, expect, it } from "vitest";

import { executeTurn } from "../../../src/lib/brain/execute-turn";
import type { TurnEventStep } from "../../../src/lib/cf/turn-events";
import type { CorpusSql } from "../../../src/lib/retrieve/cloudflare-pipeline";
import type { OperationsDatabase } from "../../../src/lib/store/conversations";
import { MAYA, recordingLock } from "./chat-helpers";
import { seedPersonas, seedPrincipals } from "./seed";

beforeAll(async () => {
  await seedPrincipals();
  await seedPersonas();
});

const CHUNKS = {
  leave: { id: "par_leave__000", doc: "par_leave", text: "Parental leave lasts sixteen weeks at full pay." },
  refund: { id: "par_refund__000", doc: "par_refund", text: "Annual plans have a refund window of two weeks." },
  expense: { id: "par_expense__000", doc: "par_expense", text: "Expense reports have a thirty day deadline." },
} as const;
type Topic = keyof typeof CHUNKS;

// Keyword hits per query. The refund search also finds the leave chunk
// ("weeks"), so its label depends on which search commits first.
const QUERIES: Array<{ query: string; match: string; hits: Topic[] }> = [
  { query: "parental leave", match: "parental", hits: ["leave"] },
  { query: "refund window weeks", match: "refund", hits: ["refund", "leave"] },
  { query: "expense report deadline", match: "expense", hits: ["expense"] },
];

function row(topic: Topic) {
  const chunk = CHUNKS[topic];
  return {
    chunk_id: chunk.id,
    document_id: chunk.doc,
    heading: "Summary",
    content: chunk.text,
    chunk_index: 0,
    start_offset: 0,
    end_offset: chunk.text.length,
    access_scope: "public",
    allowed_roles: "[]",
    allowed_departments: "[]",
    metadata: "{}",
    path: `brightwell/${chunk.doc}.md`,
  };
}

/**
 * A keyword-only corpus whose full-text queries wait until all three are in
 * flight, then answer one at a time in `finishOrder`, a macrotask apart.
 * Everything after the full-text query is in memory, so each search finishes
 * before the next one is answered. `lastReads` records the order searches
 * made their last D1 read, which proves the finishing order really happened.
 */
function heldCorpus(finishOrder: number[], failing: number[] = []) {
  const held: Array<{ search: number; release: () => void }> = [];
  const lastReads: number[] = [];
  const db: CorpusSql = {
    prepare(sql) {
      return {
        bind(...args: unknown[]) {
          return {
            async all<T>() {
              if (sql.includes("chunks_fts MATCH")) {
                const search = QUERIES.findIndex((entry) => String(args[0]).includes(entry.match));
                await new Promise<void>((release) => {
                  held.push({ search, release });
                  if (held.length === QUERIES.length) {
                    void (async () => {
                      for (const index of finishOrder) {
                        held.find((entry) => entry.search === index)!.release();
                        await new Promise((tick) => setTimeout(tick, 0));
                      }
                    })();
                  }
                });
                if (failing.includes(search)) {
                  throw new Error("keyword index unavailable");
                }
                return { results: QUERIES[search]!.hits.map((topic) => ({ chunk_id: CHUNKS[topic].id })) as T[] };
              }
              if (sql.includes("FROM chunks c")) {
                const ids = args as string[];
                const key = (list: readonly string[]) => [...list].sort().join();
                lastReads.push(QUERIES.findIndex((entry) => key(entry.hits.map((topic) => CHUNKS[topic].id)) === key(ids)));
                const topics = (Object.keys(CHUNKS) as Topic[]).filter((topic) => ids.includes(CHUNKS[topic].id));
                return { results: topics.map(row) as T[] };
              }
              if (sql.includes("SELECT DISTINCT access_scope")) {
                return {
                  results: [{ access_scope: "public", allowed_roles: "[]", allowed_departments: "[]", metadata: "{}" }] as T[],
                };
              }
              return { results: [] as T[] };
            },
            async first<T>() {
              return null as T | null;
            },
          };
        },
        async first<T>() {
          if (sql.includes("corpus_state")) {
            return { active_generation_id: "g-par" } as T;
          }
          return null as T | null;
        },
      };
    },
  };
  return { db, lastReads };
}

// In call order the labels are leave [1], refund [2], expense [3].
const ANSWER = `${CHUNKS.refund.text}[2]\n\n${CHUNKS.leave.text}[1]`;

async function turn(requestId: string, finishOrder: number[], failing: number[] = [], events: TurnEventStep[] = []) {
  const corpus = heldCorpus(finishOrder, failing);
  const faux = fauxProvider({ provider: "parallel-searches" });
  faux.setResponses([
    fauxAssistantMessage(
      [
        fauxText("Searching."),
        ...QUERIES.map((entry, index) => fauxToolCall("search_knowledge", { query: entry.query }, { id: `s-${index}` })),
      ],
      { stopReason: "toolUse" },
    ),
    fauxAssistantMessage([fauxText(ANSWER)], { stopReason: "stop" }),
  ]);
  const stages: Array<[string, number | undefined]> = [];
  const answer = await executeTurn({
    operations: env.OPERATIONS_DB as OperationsDatabase,
    corpus: corpus.db,
    lockFor: recordingLock(stages),
    eventsFor: () => ({
      publish: async (step) => {
        events.push(step);
      },
    }),
    principal: MAYA,
    question: "How long is parental leave, and what is the refund window?",
    requestId,
    runtime: {
      model: faux.getModel() as never,
      stream: ((model: never, context: never, options: never) =>
        faux.provider.streamSimple(model, context, options)) as never,
    },
  });
  const messageId = answer.assistantMessageId!;
  const stored = async (sql: string) =>
    (await env.OPERATIONS_DB.prepare(sql).bind(messageId).all()).results;
  return {
    lastReads: corpus.lastReads,
    record: {
      answer: answer.answer,
      structuredAnswer: answer.structuredAnswer,
      evidence: await stored(
        `SELECT rank, score, chunk_id, source, section, text, citation_label, document_id, generation_id
         FROM evidence_snapshots WHERE message_id = ? ORDER BY rank`,
      ),
      // Durations are wall time; the step names and details are the trace.
      steps: await stored(`SELECT seq, step, detail_json FROM turn_steps WHERE message_id = ? ORDER BY seq`),
      passages: await stored(`SELECT passages_retrieved FROM messages WHERE id = ?`),
      stages,
      // Live steps, with the per-turn conversation id left out.
      events: events.map((step) => (step.kind === "started" ? { kind: step.kind } : step)),
    },
  };
}

describe("searches of one message run at the same time", () => {
  it("store the same trace, passages, live sources and evidence whatever order they finish in", async () => {
    const inCallOrder = await turn("par-call-order", [0, 1, 2]);
    const reversed = await turn("par-reversed", [2, 1, 0]);

    // The premise: all three were in flight together, and finished in
    // opposite orders across the two turns.
    expect(inCallOrder.lastReads).toEqual([0, 1, 2]);
    expect(reversed.lastReads).toEqual([2, 1, 0]);

    expect(reversed.record).toEqual(inCallOrder.record);
    // And that shared record is the call-order one.
    expect(inCallOrder.record.structuredAnswer.answerType).toBe("grounded");
    expect(inCallOrder.record.evidence.map((item) => item.chunk_id)).toEqual([
      CHUNKS.leave.id,
      CHUNKS.refund.id,
      CHUNKS.expense.id,
    ]);
    expect(inCallOrder.record.passages).toEqual([{ passages_retrieved: QUERIES[0]!.hits.length }]);
    // "reading" comes once, after every search of the message.
    expect(inCallOrder.record.events.map((step) => step.kind).filter((kind) => kind === "sources" || kind === "reading"))
      .toEqual(["sources", "sources", "sources", "reading"]);
    expect(inCallOrder.record.stages).toContainEqual(["reading", QUERIES[0]!.hits.length]);
    const retrieve = inCallOrder.record.steps.find((step) => step.step === "retrieve");
    expect(JSON.parse(String(retrieve?.detail_json))).toMatchObject({ searches: 3 });
  });
});

describe("\"reading\" when searches of one message fail", () => {
  const found = (events: TurnEventStep[]) =>
    events.flatMap((step) =>
      step.kind === "sources" ? ["sources"] : step.kind === "reading" ? [`reading ${step.passages}`] : [],
    );

  it("waits for the others when the first one fails while they still run", async () => {
    const events: TurnEventStep[] = [];
    // The turn has nothing it can answer from; only its live steps matter here.
    await turn("par-first-fails", [0, 1, 2], [0], events).catch(() => undefined);
    expect(found(events)).toEqual(["sources", "sources", `reading ${QUERIES[1]!.hits.length}`]);
  });

  it("is said once, with no passages, when all of them fail", async () => {
    const events: TurnEventStep[] = [];
    await expect(turn("par-all-fail", [0, 1, 2], [0, 1, 2], events)).rejects.toThrow();
    expect(found(events)).toEqual(["reading 0"]);
  });
});
