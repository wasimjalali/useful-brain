import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import { beforeAll, describe, expect, it } from "vitest";

import worker from "../src";
import type { FirstSearchMode } from "../../../src/lib/agent/first-search";
import { executeTurn } from "../../../src/lib/brain/execute-turn";
import type { TurnEventStep } from "../../../src/lib/cf/turn-events";
import type { CorpusSql } from "../../../src/lib/retrieve/cloudflare-pipeline";
import { createPendingTurn, failTurn, type OperationsDatabase } from "../../../src/lib/store/conversations";
import { MAYA, recordingLock, seedChatCorpus, sessionEnv } from "./chat-helpers";
import { seedPersonas, seedPrincipals, type PersonaId } from "./seed";

let cookies: Record<PersonaId, string>;

beforeAll(async () => {
  await seedPrincipals();
  cookies = await seedPersonas();
  await seedChatCorpus();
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

async function turn(
  requestId: string,
  mode: FirstSearchMode,
  options: {
    conversationId?: string;
    assumedPrincipal?: Parameters<typeof executeTurn>[0]["assumedPrincipal"];
    /** The model's own search, when it makes one: the question as asked unless set. */
    modelQuery?: string;
  } = {},
) {
  const fake = corpus();
  const faux = fauxProvider({ provider: `first-search-${mode}` });
  // The script searches only if told to; host mode on a first question needs no model search.
  const modelSearches = mode === "model" || options.modelQuery !== undefined;
  faux.setResponses([
    ...(modelSearches
      ? [
          fauxAssistantMessage([fauxToolCall("search_knowledge", { query: options.modelQuery ?? QUESTION }, { id: "s-0" })], {
            stopReason: "toolUse",
          }),
        ]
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
    conversationId: options.conversationId,
    assumedPrincipal: options.assumedPrincipal,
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
    conversationId: answer.conversationId!,
    modelCalls,
    queries: fake.queries,
    configVersion: answer.retrievalConfigVersion,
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
    // Only the configuration version tells them apart.
    expect(model.configVersion).toMatch(/\|effort-high$/);
    expect(host.configVersion).toBe(`${model.configVersion}|first-search-host`);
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

  it("hands a follow-up's first search to the model even when its model history is empty", async () => {
    const assumedPrincipal = { userId: "eng_ic", roles: ["standard"], departments: ["engineering"] };
    // An assumed principal's turn carries no history into the model.
    const first = await turn("fs-assumed-1", "host", { assumedPrincipal });
    // The host searched: one search, and the model only answered.
    expect(first.modelCalls).toBe(1);
    expect(first.queries).toHaveLength(1);
    // The model searched its own query, and nothing else searched first.
    const modelSearchedOnly = (result: { modelCalls: number; queries: string[] }) => {
      expect(result.modelCalls).toBe(2);
      expect(result.queries).toHaveLength(1);
      expect(result.queries[0]).toContain('"length"');
    };
    const followUp = await turn("fs-assumed-2", "host", {
      assumedPrincipal,
      conversationId: first.conversationId,
      modelQuery: "parental leave length",
    });
    modelSearchedOnly(followUp);
    expect(followUp.configVersion).toMatch(/\|effort-high$/);

    // Nor does a conversation whose only earlier turn failed.
    const db = env.OPERATIONS_DB as OperationsDatabase;
    const failed = await createPendingTurn(db, {
      ownerPrincipalId: MAYA.id,
      requestId: "fs-failed-1",
      question: "What is the leave policy?",
      now: Date.now(),
    });
    await failTurn(db, {
      assistantMessageId: failed.assistantMessageId,
      ownerPrincipalId: MAYA.id,
      errorCode: "UNAVAILABLE",
      now: Date.now(),
    });
    const afterFailure = await turn("fs-failed-2", "host", {
      conversationId: failed.conversationId,
      modelQuery: "parental leave length",
    });
    modelSearchedOnly(afterFailure);
  });
});

/** Models that rerank and answers, recording the messages of every chat call. */
function fakeModels() {
  const chats: Array<Array<{ role: string }>> = [];
  const requests: unknown[] = [];
  const run = async (_model: string, input: Record<string, unknown>) => {
    if (typeof input.query === "string" && "documents" in input) {
      return { results: (input.documents as unknown[]).map((_, index) => ({ index, relevance_score: 0.9 })) };
    }
    if ("messages" in input) {
      const messages = input.messages as Array<{ role: string }>;
      chats.push(messages);
      requests.push(JSON.parse(JSON.stringify(input)));
      if (chats.length === 1 && !messages.some((message) => message.role === "tool")) {
        return {
          choices: [
            {
              finish_reason: "tool_calls",
              message: {
                content: null,
                tool_calls: [
                  { id: "call-1", type: "function", function: { name: "search_knowledge", arguments: '{"query":"leave"}' } },
                ],
              },
            },
          ],
        };
      }
      return { choices: [{ finish_reason: "stop", message: { content: "The handbook covers leave." } }] };
    }
    throw new Error("unexpected model call");
  };
  return {
    run,
    /** Every chat call's whole request. */
    requests,
    /** Whether the turn's first chat call already held a search result: the host searched. */
    hostSearched: () => {
      expect(chats.length).toBeGreaterThan(0);
      return chats[0].some((message) => message.role === "tool");
    },
  };
}

/** One /turns request on its own models, so each turn's chat calls are its own. */
async function ask(
  extraEnv: Record<string, unknown>,
  json: Record<string, unknown>,
  headers: Record<string, string> = {},
  status = 200,
) {
  const ai = fakeModels();
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new Request("https://brain.internal/turns", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(json),
    }),
    { ...sessionEnv, ...extraEnv, MODELS: { run: ai.run } } as unknown as typeof env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  expect(response.status).toBe(status);
  const body = (await response.json()) as { conversationId?: string; retrievalConfigVersion?: string };
  return {
    conversationId: body.conversationId,
    configVersion: body.retrievalConfigVersion,
    requests: ai.requests,
    hostSearched: status === 200 && ai.hostSearched(),
  };
}

describe("FIRST_SEARCH through Brain", () => {
  const maya = () => ({ cookie: cookies["member-maya"] });

  it("searches a chat's first question on the host and leaves the follow-up to the model", async () => {
    const host = { FIRST_SEARCH: "host" };
    const first = await ask(host, { question: QUESTION, requestId: "fs-fetch-1" }, maya());
    expect(first.hostSearched).toBe(true);
    const followUp = await ask(
      host,
      { question: "And how much carries over?", requestId: "fs-fetch-2", conversationId: first.conversationId },
      maya(),
    );
    expect(followUp.hostSearched).toBe(false);
  });

  it("leaves the first search to the model when FIRST_SEARCH is unset", async () => {
    const first = await ask({}, { question: QUESTION, requestId: "fs-fetch-unset" }, maya());
    expect(first.hostSearched).toBe(false);
  });

  it("keeps the model's search for every View as question, which Brain never stores", async () => {
    const admin = { cookie: cookies["member-jordan"] };
    for (const [question, requestId] of [
      [QUESTION, "fs-view-as-1"],
      ["And how much carries over?", "fs-view-as-2"],
    ]) {
      const viewAs = await ask(
        { FIRST_SEARCH: "host" },
        { question, requestId, assumePrincipalId: "member-priya" },
        admin,
      );
      expect(viewAs.conversationId).toBeUndefined();
      expect(viewAs.hostSearched).toBe(false);
    }
  });
});

describe("evalFirstSearch, the local eval's own switch", () => {
  const loopback = { IDENTITY_MODE: "loopback", LOOPBACK_RUNTIME: "true", LOOPBACK_SUBJECT: "dev@localhost" };
  const unsaved = (requestId: string, extra: Record<string, unknown> = {}) => ({
    question: QUESTION,
    requestId,
    persistConversation: false,
    ...extra,
  });

  it("runs an unsaved loopback turn in host mode and says so in its configuration version", async () => {
    const host = await ask(loopback, unsaved("fs-eval-host", { evalFirstSearch: "host" }));
    expect(host.hostSearched).toBe(true);
    expect(host.configVersion).toMatch(/\|effort-high\|first-search-host$/);

    // Asked for or left out, "model" is today's turn: the same requests and the same version.
    const left = await ask(loopback, unsaved("fs-eval-left"));
    const model = await ask(loopback, unsaved("fs-eval-model", { evalFirstSearch: "model" }));
    expect(left.hostSearched).toBe(false);
    expect(left.configVersion).toMatch(/\|effort-high$/);
    expect(model.requests).toEqual(left.requests);
    expect(model.configVersion).toBe(left.configVersion);
  });

  it.each(["Host", "", true, ["host"]])("refuses the value %j instead of guessing", async (value) => {
    await ask(loopback, unsaved("fs-eval-bad", { evalFirstSearch: value }), {}, 400);
  });

  it("is refused outside loopback identity, which every deployed Brain runs without", async () => {
    await ask({}, unsaved("fs-eval-session", { evalFirstSearch: "host" }), { cookie: cookies["member-jordan"] }, 403);
  });

  it("isn't reachable through FIRST_SEARCH: an unsaved turn without the field keeps the model's search", async () => {
    const turnOnVar = await ask({ ...loopback, FIRST_SEARCH: "host" }, unsaved("fs-eval-var"));
    expect(turnOnVar.hostSearched).toBe(false);
  });

  it("is refused on a stored turn, which follows FIRST_SEARCH", async () => {
    await ask(loopback, { question: QUESTION, requestId: "fs-eval-stored", evalFirstSearch: "host" }, {}, 400);
  });
});
