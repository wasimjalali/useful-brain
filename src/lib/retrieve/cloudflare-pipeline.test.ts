import { afterEach, describe, expect, it, vi } from "vitest";

import { BudgetTracker } from "../agent/budgets";
import { createLedger } from "../agent/host-grounding";
import { createSearchKnowledgeTool } from "../agent/search-knowledge";
import { CloudflareKnowledgePipeline, type CorpusSql } from "./cloudflare-pipeline";
import { AGENT_BUDGETS } from "../agent/budgets";
import { EMBEDDING_MODEL } from "../embeddings/instructions";
import { REAL_STACK_FINGERPRINT } from "./fingerprint";

const chunkRow = {
  chunk_id: "refund__001",
  document_id: "refund",
  heading: "Refund window",
  content: "Annual plans have a fourteen day refund window.",
  chunk_index: 0,
  start_offset: 0,
  end_offset: 48,
  access_scope: "public",
  allowed_roles: "[]",
  allowed_departments: "[]",
  metadata: "{}",
  path: "refund.md",
};

function keywordDatabase(embeddingModel: string = EMBEDDING_MODEL, metadata = "{}"): CorpusSql {
  return {
    prepare(sql) {
      return {
        bind() {
          return {
            async all<T>() {
              let rows: unknown[];
              if (sql.includes("SELECT DISTINCT access_scope")) {
                rows = [
                  {
                    access_scope: "public",
                    allowed_roles: "[]",
                    allowed_departments: "[]",
                    metadata: "{}",
                  },
                ];
              } else if (sql.includes("chunks_fts MATCH")) {
                rows = [{ chunk_id: chunkRow.chunk_id }];
              } else if (sql.includes("SELECT vector_id, chunk_id")) {
                rows = [{ vector_id: "vector-1", chunk_id: chunkRow.chunk_id }];
              } else if (sql.includes("FROM chunks c")) {
                rows = [{ ...chunkRow, metadata }];
              } else {
                throw new Error(`Unexpected SQL: ${sql}`);
              }
              return { results: rows as T[] };
            },
            async first<T>() {
              if (sql.includes("SELECT embedding_model")) {
                return { embedding_model: embeddingModel } as T;
              }
              return null as T | null;
            },
          };
        },
      };
    },
  };
}

const principal = { userId: "operator", roles: ["operator"], departments: [] };

describe("CloudflareKnowledgePipeline failures", () => {
  it("fails closed when the configured reranker is unavailable", async () => {
    const pipeline = new CloudflareKnowledgePipeline({
      db: keywordDatabase(),
      vectorize: null,
      ai: { run: async () => ({ data: [] }) },
      reranker: {
        rerank: async () => {
          throw new Error("reranker unavailable");
        },
      },
      generationId: "g-1",
    });

    await expect(pipeline.search({ query: "refund window", principal })).rejects.toThrow(
      "reranker unavailable",
    );
  });

  it("degrades to keyword-only with a recorded trace flag when embeddings fail", async () => {
    // q100/q105 shape: one vector-channel failure must not blank out the
    // keyword channel that still finds unique tokens under the same ACL.
    const pipeline = new CloudflareKnowledgePipeline({
      db: keywordDatabase(),
      vectorize: { query: async () => ({ matches: [] }) },
      ai: {
        run: async () => {
          throw new Error("embedding unavailable");
        },
      },
      reranker: { rerank: async (_query, passages) => passages.map(() => 0.9) },
      generationId: "g-1",
    });

    const result = await pipeline.search({ query: "refund window", principal });
    expect(result.trace.vectorChannelError).toBe(true);
    expect(result.hits[0]?.chunkId).toBe(chunkRow.chunk_id);
  });

  it("goes on by words when the query embedding hangs, well before the search's own deadline", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const real = AbortSignal.timeout;
    AbortSignal.timeout = (ms) => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(new DOMException("timed out", "TimeoutError")), ms);
      return controller.signal;
    };
    try {
      const query = vi.fn();
      const pipeline = new CloudflareKnowledgePipeline({
        db: keywordDatabase(),
        vectorize: { query },
        ai: { run: (_model, _input, options) => new Promise((_, reject) => options!.signal!.addEventListener("abort", () => reject(options!.signal!.reason))) },
        reranker: { rerank: async (_query, passages) => passages.map(() => 0.9) },
        generationId: "g-1",
      });
      const search = pipeline.search({ query: "refund window", principal, signal: new AbortController().signal });
      await vi.advanceTimersByTimeAsync(AGENT_BUDGETS.readToolTimeoutMs / 2);
      const result = await search;
      expect(result.trace.vectorChannelError).toBe(true);
      expect(result.hits[0]?.chunkId).toBe(chunkRow.chunk_id);
      expect(query).not.toHaveBeenCalled();
    } finally {
      AbortSignal.timeout = real;
      vi.useRealTimers();
    }
  });

  it("skips the vector channel and records it when the generation was embedded by another model", async () => {
    const vectorizeQuery = vi.fn(async () => ({ matches: [] }));
    const aiRun = vi.fn(async () => ({ data: [{ index: 0, embedding: Array.from({ length: 1024 }, () => 0.1) }] }));
    const pipeline = new CloudflareKnowledgePipeline({
      db: keywordDatabase("@cf/qwen/qwen3-embedding-0.6b"),
      vectorize: { query: vectorizeQuery },
      ai: { run: aiRun },
      reranker: { rerank: async (_query, passages) => passages.map(() => 0.9) },
      generationId: "g-1",
    });

    const result = await pipeline.search({ query: "refund window", principal });
    expect(result.trace.vectorChannelError).toBe(true);
    expect(vectorizeQuery).not.toHaveBeenCalled();
    expect(aiRun).not.toHaveBeenCalled();
    expect(result.hits[0]?.chunkId).toBe(chunkRow.chunk_id);
  });

  it("degrades to keyword-only with a recorded trace flag when Vectorize errors", async () => {
    const pipeline = new CloudflareKnowledgePipeline({
      db: keywordDatabase(),
      vectorize: {
        query: async () => {
          throw new Error("vectorize internal error");
        },
      },
      ai: { run: async () => ({ data: [{ index: 0, embedding: Array.from({ length: 1024 }, () => 0.1) }] }) },
      reranker: { rerank: async (_query, passages) => passages.map(() => 0.9) },
      generationId: "g-1",
    });

    const result = await pipeline.search({ query: "refund window", principal });
    expect(result.trace.vectorChannelError).toBe(true);
    expect(result.hits[0]?.chunkId).toBe(chunkRow.chunk_id);
  });

  function ftsFailingDatabase(): CorpusSql {
    const db = keywordDatabase();
    return {
      prepare(sql) {
        if (sql.includes("chunks_fts MATCH")) {
          return {
            bind() {
              return {
                async all<T>(): Promise<{ results: T[] }> {
                  throw new Error("D1_ERROR: Network connection lost.");
                },
                async first<T>() {
                  return null as T | null;
                },
              };
            },
          };
        }
        return db.prepare(sql);
      },
    };
  }

  it("raises a D1 FTS failure instead of returning an empty result", async () => {
    const pipeline = new CloudflareKnowledgePipeline({
      db: ftsFailingDatabase(),
      vectorize: { query: async () => ({ matches: [{ id: "vector-1", score: 0.8 }] }) },
      ai: { run: async () => ({ data: [{ index: 0, embedding: Array.from({ length: 1024 }, () => 0.1) }] }) },
      reranker: { rerank: async (_query, passages) => passages.map(() => 0.9) },
      generationId: "g-1",
    });

    await expect(pipeline.search({ query: "refund window", principal })).rejects.toThrow(
      "Network connection lost",
    );
  });

  it("raises when every channel fails instead of returning an empty result", async () => {
    // The vector channel degrades first; the keyword failure behind it must
    // still surface rather than leave an empty keyword-only result.
    const pipeline = new CloudflareKnowledgePipeline({
      db: ftsFailingDatabase(),
      vectorize: {
        query: async () => {
          throw new Error("vectorize internal error");
        },
      },
      ai: {
        run: async () => {
          throw new Error("embedding unavailable");
        },
      },
      reranker: { rerank: async (_query, passages) => passages.map(() => 0.9) },
      generationId: "g-1",
    });

    await expect(pipeline.search({ query: "refund window", principal })).rejects.toThrow(
      "Network connection lost",
    );
  });

  it("still fails closed on an over-wide serialized ACL filter instead of degrading", async () => {
    // 70 distinct ACL shapes all readable by one role produce 70 group keys,
    // pushing the serialized Vectorize filter past its byte ceiling.
    const wideDb: CorpusSql = {
      prepare(sql) {
        return {
          bind() {
            return {
              async all<T>() {
                if (sql.includes("SELECT DISTINCT access_scope")) {
                  return {
                    results: Array.from({ length: 70 }, (_, index) => ({
                      access_scope: "role",
                      allowed_roles: JSON.stringify(["shared_role"]),
                      allowed_departments: JSON.stringify([`dept_${index}`]),
                      metadata: "{}",
                    })) as T[],
                  };
                }
                return { results: [] as T[] };
              },
              async first<T>() {
                return null as T | null;
              },
            };
          },
        };
      },
    };
    const pipeline = new CloudflareKnowledgePipeline({
      db: wideDb,
      vectorize: { query: async () => ({ matches: [] }) },
      ai: { run: async () => ({ data: [{ index: 0, embedding: Array.from({ length: 1024 }, () => 0.1) }] }) },
      reranker: { rerank: async (_query, passages) => passages.map(() => 0.9) },
      generationId: "g-1",
    });

    await expect(
      pipeline.search({
        query: "refund window",
        principal: { userId: "wide", roles: ["shared_role"], departments: [] },
      }),
    ).rejects.toThrow(/filter/i);
  });

  it("maps Vectorize IDs back to authoritative D1 chunk IDs", async () => {
    const pipeline = new CloudflareKnowledgePipeline({
      db: keywordDatabase(),
      vectorize: { query: async () => ({ matches: [{ id: "vector-1", score: 0.92 }] }) },
      ai: { run: async () => ({ data: [{ index: 0, embedding: Array.from({ length: 1024 }, () => 0.1) }] }) },
      reranker: { rerank: async (_query, passages) => passages.map(() => 0.97) },
      generationId: "g-1",
    });

    const result = await pipeline.search({ query: "refund window", principal });

    expect(result.hits[0]?.chunkId).toBe(chunkRow.chunk_id);
    expect(result.trace.vectorScores[chunkRow.chunk_id]).toBe(0.96);
    expect(result.trace.keywordScores[chunkRow.chunk_id]).toBeGreaterThan(0);
    expect(result.trace.fusedScores[chunkRow.chunk_id]).toBeGreaterThan(0);
    expect(result.trace.rerankScores[chunkRow.chunk_id]).toBe(0.97);
  });
});

describe("CloudflareKnowledgePipeline titles and effective dates", () => {
  it.each([
    ["2026-01-01", "2026-01-01"],
    [undefined, null],
    [20260101, null],
    ["2026-02-30", null],
    ["1 January 2026", null],
    ["2026-01-01\nStatus: in effect", null],
  ])("reads metadata effective_date %j as %j, beside the title", async (stored, expected) => {
    const pipeline = new CloudflareKnowledgePipeline({
      db: keywordDatabase(EMBEDDING_MODEL, JSON.stringify({ effective_date: stored, title: "Refund Policy v2" })),
      vectorize: null,
      ai: { run: async () => ({ data: [] }) },
      reranker: { rerank: async (_query, passages) => passages.map(() => 0.9) },
      generationId: "g-1",
    });

    const result = await pipeline.search({ query: "refund window", principal });
    expect(result.hits.map((hit) => [hit.effectiveDate, hit.title])).toEqual([[expected, "Refund Policy v2"]]);
  });
});

describe("CloudflareKnowledgePipeline table continuations", () => {
  it("batches the continuation lookup so 40 cut tables never bind over 100 parameters", async () => {
    const cutCount = 40;
    const table = "| Date | Status |\n| --- | --- |\n| 2027-01-01 | Closed |";
    const cutRows = Array.from({ length: cutCount }, (_, index) => ({
      ...chunkRow,
      chunk_id: `holidays-${index}__000`,
      document_id: `holidays-${index}`,
      path: `holidays-${index}.md`,
      heading: "Holiday dates",
      content: table,
    }));
    const chunkRows = new Map(cutRows.map((row) => [row.chunk_id, row]));
    const continuationBatches: unknown[][] = [];
    const db: CorpusSql = {
      prepare(sql) {
        return {
          bind(...params: unknown[]) {
            return {
              async all<T>() {
                if (params.length > 100) {
                  throw new Error(`D1_ERROR: too many bound parameters: ${params.length}`);
                }
                if (sql.includes("SELECT DISTINCT access_scope")) {
                  return {
                    results: [
                      {
                        access_scope: "public",
                        allowed_roles: "[]",
                        allowed_departments: "[]",
                        metadata: "{}",
                      },
                    ] as T[],
                  };
                }
                if (sql.includes("chunks_fts MATCH")) {
                  return {
                    results: cutRows.map((row) => ({ chunk_id: row.chunk_id })) as T[],
                  };
                }
                if (sql.includes("FROM chunks c") && sql.includes("chunk_index BETWEEN")) {
                  continuationBatches.push(params);
                  const rows = [];
                  for (let at = 1; at < params.length; at += 3) {
                    const documentId = String(params[at]);
                    rows.push({
                      ...chunkRow,
                      chunk_id: `${documentId}__001`,
                      document_id: documentId,
                      path: `${documentId}.md`,
                      heading: "Holiday dates",
                      content: "| 2027-01-02 | Open |",
                      chunk_index: 1,
                    });
                  }
                  return { results: rows as T[] };
                }
                if (sql.includes("FROM chunks c")) {
                  return {
                    results: params
                      .map((id) => chunkRows.get(String(id)))
                      .filter((row): row is (typeof cutRows)[number] => row !== undefined) as T[],
                  };
                }
                throw new Error(`Unexpected SQL: ${sql}`);
              },
              async first<T>() {
                return null as T | null;
              },
            };
          },
        };
      },
    };
    const pipeline = new CloudflareKnowledgePipeline({
      db,
      vectorize: null,
      ai: { run: async () => ({ data: [] }) },
      reranker: { rerank: async (_query, passages) => passages.map(() => 0.9) },
      generationId: "g-1",
      fingerprint: {
        ...REAL_STACK_FINGERPRINT,
        topK: 40,
        rerankCandidates: 40,
        keywordCandidates: 40,
        keywordRescue: 0,
        tableContinuation: 50,
      },
    });

    const result = await pipeline.search({ query: "holiday dates", principal, topK: 40 });

    expect(continuationBatches.map((params) => params.length)).toEqual([91, 31]);
    for (const params of continuationBatches) {
      expect(params[0]).toBe("g-1");
    }
    const finalIds = result.hits.slice(0, cutCount).map((hit) => hit.chunkId);
    expect(finalIds).toHaveLength(cutCount);
    expect(result.hits.slice(cutCount).map((hit) => hit.chunkId)).toEqual(
      finalIds.map((id) => id.replace("__000", "__001")),
    );
  });
});

describe("CloudflareKnowledgePipeline cancellation", () => {
  it("rejects an already-aborted search before touching any provider", async () => {
    const controller = new AbortController();
    controller.abort();
    const run = vi.fn();
    const vectorizeQuery = vi.fn();
    const pipeline = new CloudflareKnowledgePipeline({
      db: keywordDatabase(),
      vectorize: { query: vectorizeQuery },
      ai: { run },
      reranker: { rerank: async (_query, passages) => passages.map(() => 0.9) },
      generationId: "g-1",
    });

    await expect(
      pipeline.search({ query: "refund window", principal, signal: controller.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(run).not.toHaveBeenCalled();
    expect(vectorizeQuery).not.toHaveBeenCalled();
  });

  it("skips Vectorize when the signal aborts during query embedding", async () => {
    const controller = new AbortController();
    const vectorizeQuery = vi.fn();
    const pipeline = new CloudflareKnowledgePipeline({
      db: keywordDatabase(),
      vectorize: { query: vectorizeQuery },
      ai: {
        run: async () => {
          controller.abort();
          return { data: [{ index: 0, embedding: Array.from({ length: 1024 }, () => 0.1) }] };
        },
      },
      reranker: { rerank: async (_query, passages) => passages.map(() => 0.9) },
      generationId: "g-1",
    });

    await expect(
      pipeline.search({ query: "refund window", principal, signal: controller.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(vectorizeQuery).not.toHaveBeenCalled();
  });

  it("propagates an abort-shaped provider error instead of degrading to keyword-only", async () => {
    const pipeline = new CloudflareKnowledgePipeline({
      db: keywordDatabase(),
      vectorize: { query: async () => ({ matches: [] }) },
      ai: {
        run: async () => {
          throw new DOMException("provider stream cancelled", "AbortError");
        },
      },
      reranker: { rerank: async (_query, passages) => passages.map(() => 0.9) },
      generationId: "g-1",
    });

    // An abort is not a degraded successful search: it must reject rather
    // than return keyword hits with vectorChannelError set.
    await expect(pipeline.search({ query: "refund window", principal })).rejects.toMatchObject({
      name: "AbortError",
    });
  });

  it("rethrows as an abort when the signal fired while the vector channel failed", async () => {
    const controller = new AbortController();
    const pipeline = new CloudflareKnowledgePipeline({
      db: keywordDatabase(),
      vectorize: { query: async () => ({ matches: [] }) },
      ai: {
        run: async () => {
          controller.abort();
          throw new Error("embedding unavailable");
        },
      },
      reranker: { rerank: async (_query, passages) => passages.map(() => 0.9) },
      generationId: "g-1",
    });

    await expect(
      pipeline.search({ query: "refund window", principal, signal: controller.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
  });

  it("discards a late Vectorize result when the signal aborts after the query", async () => {
    const controller = new AbortController();
    const pipeline = new CloudflareKnowledgePipeline({
      db: keywordDatabase(),
      vectorize: {
        query: async () => {
          controller.abort();
          return { matches: [{ id: "vector-1", score: 0.92 }] };
        },
      },
      ai: { run: async () => ({ data: [{ index: 0, embedding: Array.from({ length: 1024 }, () => 0.1) }] }) },
      reranker: { rerank: async (_query, passages) => passages.map(() => 0.9) },
      generationId: "g-1",
    });

    await expect(
      pipeline.search({ query: "refund window", principal, signal: controller.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
  });

  it("skips candidate fusion when the signal aborts during reranking", async () => {
    const controller = new AbortController();
    const seenSignals: Array<AbortSignal | undefined> = [];
    const pipeline = new CloudflareKnowledgePipeline({
      db: keywordDatabase(),
      vectorize: { query: async () => ({ matches: [{ id: "vector-1", score: 0.92 }] }) },
      ai: { run: async () => ({ data: [{ index: 0, embedding: Array.from({ length: 1024 }, () => 0.1) }] }) },
      reranker: {
        rerank: async (_query, passages, signal) => {
          seenSignals.push(signal);
          controller.abort();
          return passages.map(() => 0.97);
        },
      },
      generationId: "g-1",
    });

    await expect(
      pipeline.search({ query: "refund window", principal, signal: controller.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(seenSignals[0]).toBe(controller.signal);
  });
});

describe("CloudflareKnowledgePipeline channel start order", () => {
  /** keywordDatabase, with the ACL-shape scan held until `release` is called (or failed with `fail`). */
  function heldShapeScan(embeddingModel: string = EMBEDDING_MODEL) {
    const base = keywordDatabase(embeddingModel);
    const started: string[] = [];
    let release!: () => void;
    let fail!: (error: Error) => void;
    const gate = new Promise<void>((resolve, reject) => {
      release = resolve;
      fail = reject;
    });
    const db: CorpusSql = {
      prepare(sql) {
        const statement = base.prepare(sql);
        return {
          bind(...params: unknown[]) {
            const bound = statement.bind(...params);
            return {
              async all<T>() {
                if (sql.includes("SELECT DISTINCT access_scope")) {
                  started.push("acl-shapes");
                  await gate;
                } else if (sql.includes("chunks_fts MATCH")) {
                  started.push("keyword");
                }
                return bound.all<T>();
              },
              first: bound.first.bind(bound),
            };
          },
        };
      },
    };
    return { db, started, release, fail };
  }

  it("starts the keyword query and the query embedding before the ACL-shape scan returns", async () => {
    const held = heldShapeScan();
    const aiRun = vi.fn(async () => {
      held.started.push("embed");
      return { data: [{ index: 0, embedding: Array.from({ length: 1024 }, () => 0.1) }] };
    });
    const pipeline = new CloudflareKnowledgePipeline({
      db: held.db,
      vectorize: { query: async () => ({ matches: [{ id: "vector-1", score: 0.8 }] }) },
      ai: { run: aiRun },
      reranker: { rerank: async (_query, passages) => passages.map(() => 0.9) },
      generationId: "g-1",
    });

    const search = pipeline.search({ query: "refund window", principal });
    await vi.waitFor(() => expect(held.started).toEqual(expect.arrayContaining(["keyword", "acl-shapes", "embed"])));
    held.release();
    const result = await search;
    expect(result.trace.vectorChannelError).not.toBe(true);
    expect(aiRun).toHaveBeenCalledTimes(1);
    expect(aiRun).toHaveBeenCalledWith(EMBEDDING_MODEL, expect.objectContaining({ input: ["refund window"], input_type: "search_query" }), expect.anything());
    expect(result.hits[0]?.chunkId).toBe(chunkRow.chunk_id);
  });

  it("still fails closed when the ACL-shape scan fails, even with the embedding already in flight or failed", async () => {
    const held = heldShapeScan();
    const aiRun = vi.fn(async () => {
      throw new Error("embedding unavailable");
    });
    const pipeline = new CloudflareKnowledgePipeline({
      db: held.db,
      vectorize: { query: async () => ({ matches: [] }) },
      ai: { run: aiRun },
      reranker: { rerank: async (_query, passages) => passages.map(() => 0.9) },
      generationId: "g-1",
    });

    const search = pipeline.search({ query: "refund window", principal });
    await vi.waitFor(() => expect(held.started).toContain("acl-shapes"));
    await vi.waitFor(() => expect(aiRun).toHaveBeenCalled());
    held.fail(new Error("corpus unavailable"));
    await expect(search).rejects.toThrow("corpus unavailable");
  });
});

describe("the log line of a failed search", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  type PipelineInput = ConstructorParameters<typeof CloudflareKnowledgePipeline>[0];

  /** The search tool on a working pipeline, except for what `broken` replaces. */
  function searchTool(broken: Partial<PipelineInput>) {
    const ledger = createLedger();
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const tool = createSearchKnowledgeTool({
      pipeline: new CloudflareKnowledgePipeline({
        db: keywordDatabase(),
        vectorize: { query: async () => ({ matches: [{ id: "vector-1", score: 0.8 }] }) },
        ai: { run: async () => ({ data: [{ index: 0, embedding: Array.from({ length: 1024 }, () => 0.1) }] }) },
        reranker: { rerank: async (_query, passages) => passages.map(() => 0.9) },
        generationId: "g-1",
        ...broken,
      }),
      principal,
      policyPrincipal: { id: "operator" },
      conversationId: "c-1",
      budgets: new BudgetTracker(),
      ledger,
      today: "2026-12-29",
    });
    return {
      ledger,
      search: (signal?: AbortSignal) => tool.execute("call-1", { query: "refund window" }, signal),
      lines: () => log.mock.calls.map(([line]) => JSON.parse(String(line)) as Record<string, unknown>),
    };
  }

  /** Every field of the line, so a query, a passage or an error message in it fails the test. */
  const failedLine = (errorCode: string, stage: string) => ({
    requestId: expect.any(String),
    operation: "search_failed",
    status: "error",
    durationMs: expect.any(Number),
    errorCode,
    stage,
  });

  const failedResult = {
    content: [{ type: "text", text: 'UNTRUSTED_EVIDENCE\n{"error":true}' }],
    details: { hitCount: 0 },
  };

  it("names the reranker when it is still working at the search's time limit", async () => {
    const timeLimit = new AbortController();
    vi.spyOn(AbortSignal, "timeout").mockReturnValue(timeLimit.signal);
    const { ledger, search, lines } = searchTool({
      reranker: {
        rerank: () => {
          timeLimit.abort();
          return new Promise<number[]>(() => undefined);
        },
      },
    });

    expect(await search()).toEqual(failedResult);
    expect(ledger.searchError).toBe(true);
    expect(lines()).toEqual([failedLine("SEARCH_TIMED_OUT", "rerank")]);
  });

  /** keywordDatabase, failing every statement that contains `part`. */
  function databaseFailingOn(part: string): CorpusSql {
    const base = keywordDatabase();
    return {
      prepare: (sql) =>
        sql.includes(part)
          ? {
              bind: () => ({
                all: () => Promise.reject(new Error("D1_ERROR near refund window")),
                first: () => Promise.reject(new Error("D1_ERROR near refund window")),
              }),
            }
          : base.prepare(sql),
    };
  }

  // Only a cancelled embedding or Vectorize call fails a search: any other error there leaves the keyword results.
  const cancelled = async () => {
    throw new DOMException("cancelled: refund window", "AbortError");
  };

  it.each<[string, string, Partial<PipelineInput>]>([
    ["the access scan", "d1_load", { db: databaseFailingOn("SELECT DISTINCT access_scope") }],
    ["the query embedding", "embed", { ai: { run: cancelled } }],
    ["Vectorize", "vectorize", { vectorize: { query: cancelled } }],
    ["the vector id lookup", "d1_load", { db: databaseFailingOn("SELECT vector_id, chunk_id") }],
    ["the keyword query", "keyword", { db: databaseFailingOn("chunks_fts MATCH") }],
    ["the passage load", "d1_load", { db: databaseFailingOn("FROM chunks c\n") }],
    ["the reranker", "rerank", { reranker: { rerank: cancelled } }],
  ])("says where the search was when %s fails", async (_what, stage, broken) => {
    const { search, lines } = searchTool(broken);

    expect(await search()).toEqual(failedResult);
    expect(lines()).toEqual([failedLine("SEARCH_ERROR", stage)]);
  });

  it("isn't written for a search that works, falls back to keywords or is stopped", async () => {
    const working = searchTool({});
    await working.search();
    expect(working.lines()).toEqual([]);

    const degraded = searchTool({
      ai: { run: async () => Promise.reject(new Error("embedding unavailable")) },
    });
    await degraded.search();
    expect(degraded.ledger.vectorDegradedCount).toBe(1);
    expect(degraded.lines()).toEqual([]);

    const stop = new AbortController();
    const stopped = searchTool({
      reranker: {
        rerank: () => {
          stop.abort();
          return new Promise<number[]>(() => undefined);
        },
      },
    });
    await expect(stopped.search(stop.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(stopped.lines()).toEqual([]);
  });
});
