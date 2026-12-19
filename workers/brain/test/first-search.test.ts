import { env } from "cloudflare:workers";
import { fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import { beforeAll, describe, expect, it } from "vitest";

import type { FirstSearchMode } from "../../../src/lib/agent/first-search";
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

const QUESTION = "How long is parental leave?";
const CHUNK = { id: "fs_leave__000", doc: "fs_leave", text: "Parental leave lasts sixteen weeks at full pay." };

/** A keyword-only corpus that finds the leave chunk for any query and records the queries. */
function corpus() {
  const queries: string[] = [];
  const db: CorpusSql = {
    prepare(sql) {
      return {
        bind(...args: unknown[]) {
          return {
            async all<T>() {
              if (sql.includes("chunks_fts MATCH")) {
                queries.push(String(args[0]));
                return { results: [{ chunk_id: CHUNK.id }] as T[] };
              }
              if (sql.includes("FROM chunks c")) {
                return {
                  results: [
                    {
                      chunk_id: CHUNK.id,
                      document_id: CHUNK.doc,
                      heading: "Summary",
                      content: CHUNK.text,
                      chunk_index: 0,
                      start_offset: 0,
                      end_offset: CHUNK.text.length,
                      access_scope: "public",
                      allowed_roles: "[]",
                      allowed_departments: "[]",
                      metadata: "{}",
                      path: `brightwell/${CHUNK.doc}.md`,
                    },
                  ] as T[],
                };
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
            return { active_generation_id: "g-first-search" } as T;
          }
          return null as T | null;
        },
      };
    },
  };
  return { db, queries };
}

const ANSWER = `${CHUNK.text}[1]`;

async function turn(requestId: string, mode: FirstSearchMode) {
  const fake = corpus();
  const faux = fauxProvider({ provider: `first-search-${mode}` });
  faux.setResponses([
    // The model's own first search uses the question as asked, as the host does.
    ...(mode === "model"
      ? [fauxAssistantMessage([fauxToolCall("search_knowledge", { query: QUESTION }, { id: "s-0" })], { stopReason: "toolUse" })]
      : []),
    fauxAssistantMessage([fauxText(ANSWER)], { stopReason: "stop" }),
  ]);
  let modelCalls = 0;
  const stages: Array<[string, number | undefined]> = [];
  const events: TurnEventStep[] = [];
  const answer = await executeTurn({
    operations: env.OPERATIONS_DB as OperationsDatabase,
    corpus: fake.db,
    lockFor: recordingLock(stages),
    eventsFor: () => ({
      publish: async (step) => {
        events.push(step);
      },
    }),
    principal: MAYA,
    question: QUESTION,
    requestId,
    firstSearch: mode,
    runtime: {
      model: faux.getModel() as never,
      stream: ((model: never, context: never, options: never) => {
        modelCalls += 1;
        return faux.provider.streamSimple(model, context, options);
      }) as never,
    },
  });
  const messageId = answer.assistantMessageId!;
  const stored = async (sql: string) => (await env.OPERATIONS_DB.prepare(sql).bind(messageId).all()).results;
  return {
    modelCalls,
    queries: fake.queries,
    record: {
      answer: answer.answer,
      structuredAnswer: answer.structuredAnswer,
      evidence: await stored(
        `SELECT rank, score, chunk_id, source, section, text, citation_label, document_id, generation_id
         FROM evidence_snapshots WHERE message_id = ? ORDER BY rank`,
      ),
      steps: (await stored(`SELECT seq, step, detail_json FROM turn_steps WHERE message_id = ? ORDER BY seq`)).filter(
        // Wall time differs between any two turns.
        (step) => step.step !== "generate",
      ),
      passages: await stored(`SELECT passages_retrieved FROM messages WHERE id = ?`),
      stages,
      events: events.map((step) => (step.kind === "started" ? { kind: step.kind } : step)),
    },
  };
}

describe("FIRST_SEARCH on a stored turn", () => {
  it("host mode stores what a model search of the question stores, with one model call fewer", async () => {
    const model = await turn("fs-model", "model");
    const host = await turn("fs-host", "host");

    expect(model.modelCalls).toBe(2);
    expect(host.modelCalls).toBe(1);
    expect(host.queries).toEqual(model.queries);
    expect(host.record).toEqual(model.record);
    // And that shared record is a grounded, cited answer with its trace.
    expect(host.record.structuredAnswer.answerType).toBe("grounded");
    expect(host.record.evidence).toMatchObject([{ chunk_id: CHUNK.id, citation_label: "[1]" }]);
    // No readable-document count on this fake corpus, so no "searching" stage.
    expect(host.record.stages).toEqual([
      ["reading", 1],
      ["writing", undefined],
      ["writing", undefined],
    ]);
    // The first search is the question itself, so the trace shows no rewrite.
    expect(host.record.steps.map((step) => step.step)).not.toContain("rewrite");
  });
});
