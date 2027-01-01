import { describe, expect, it } from "vitest";

import { EMBEDDING_MODEL } from "../embeddings/instructions";
import type { SqlExecutor } from "./corpus-d1";
import {
  latestReadyOrActiveGenerationId,
  loadSeedDocumentsFromGeneration,
  mergeSeedDocuments,
  seedCorpusDocuments,
  type SeedDocumentInput,
} from "./corpus-seed";

const publicDoc = (id: string, body: string): SeedDocumentInput => ({
  documentId: id,
  title: id,
  sourceName: id,
  sourcePath: `brightwell/${id}.md`,
  accessScope: "public",
  allowedRoles: [],
  allowedDepartments: [],
  body,
});

describe("corpus seed merge", () => {
  it("uses the newest ready generation as the base for consecutive updates", async () => {
    const db = {
      prepare(sql: string) {
        return {
          async first() {
            if (sql.includes("state = 'ready'")) {
              return { id: "g-ready" };
            }
            throw new Error("The active generation should not replace a ready draft.");
          },
        };
      },
    } as unknown as SqlExecutor;

    await expect(latestReadyOrActiveGenerationId(db)).resolves.toBe("g-ready");
  });

  it("keeps existing documents and lets incoming ids replace", () => {
    const merged = mergeSeedDocuments(
      [publicDoc("bw_a", "A"), publicDoc("bw_b", "B")],
      [publicDoc("bw_b", "B2"), publicDoc("bw_c", "C")],
    );
    expect(merged.map((document) => document.documentId).sort()).toEqual(["bw_a", "bw_b", "bw_c"]);
    expect(merged.find((document) => document.documentId === "bw_b")?.body).toBe("B2");
  });

  it("calls no model when Vectorize upsert is unavailable", async () => {
    const states = new Map<string, string>();
    const db = {
      prepare(sql: string) {
        const statement = {
          values: [] as unknown[],
          bind(...values: unknown[]) {
            statement.values = values;
            return statement;
          },
          async run() {
            if (sql.includes("INSERT INTO corpus_generations")) {
              states.set(String(statement.values[0]), "draft");
            }
            if (sql.includes("UPDATE corpus_generations SET state")) {
              const next = statement.values[0];
              const id = statement.values[statement.values.length - 1];
              if (typeof next === "string" && typeof id === "string") {
                states.set(id, next);
              }
            }
            return { meta: { changes: 1 } };
          },
          async first() {
            if (sql.includes("SELECT id, state FROM corpus_generations")) {
              const id = String(statement.values[0]);
              return { id, state: states.get(id) ?? "draft" };
            }
            if (sql.includes("SELECT embedding_model FROM corpus_generations")) {
              return { embedding_model: EMBEDDING_MODEL };
            }
            return null;
          },
          async all() {
            return { results: [] };
          },
        };
        return statement;
      },
      async batch() {
        return [];
      },
    } as unknown as SqlExecutor;

    const result = await seedCorpusDocuments({
      db,
      documents: [publicDoc("bw_a", "# Hello\n\nWorld.")],
      ai: {
        run: async () => {
          throw new Error("no model should run without Vectorize");
        },
      },
      now: 1,
    });
    expect(result.vectorize).toBe("skipped");
    expect(result.chunkCount).toBeGreaterThan(0);
  });

  it("fails the draft when configured hybrid indexing fails", async () => {
    const states = new Map<string, string>();
    const db = {
      prepare(sql: string) {
        const statement = {
          values: [] as unknown[],
          bind(...values: unknown[]) {
            statement.values = values;
            return statement;
          },
          async run() {
            if (sql.includes("INSERT INTO corpus_generations")) {
              states.set(String(statement.values[0]), "draft");
            }
            if (sql.includes("UPDATE corpus_generations SET state")) {
              const next = statement.values[0];
              const id = statement.values[statement.values.length - 1];
              if (typeof next === "string" && typeof id === "string") {
                states.set(id, next);
              }
            }
            return { meta: { changes: 1 } };
          },
          async first() {
            if (sql.includes("SELECT id, state FROM corpus_generations")) {
              const id = String(statement.values[0]);
              return { id, state: states.get(id) ?? "draft" };
            }
            if (sql.includes("SELECT embedding_model FROM corpus_generations")) {
              return { embedding_model: EMBEDDING_MODEL };
            }
            return null;
          },
          async all() {
            return { results: [] };
          },
        };
        return statement;
      },
      async batch() {
        return [];
      },
    } as unknown as SqlExecutor;

    await expect(
      seedCorpusDocuments({
        db,
        documents: [publicDoc("bw_a", "# Refunds\n\nAnnual plans have a refund window.")],
        ai: {
          run: async () => {
            throw new Error("embedding unavailable");
          },
        },
        vectorize: {
          query: async () => ({ matches: [] }),
          upsert: async () => ({ mutationId: "unused" }),
        },
        now: 1,
      }),
    ).rejects.toThrow("embedding unavailable");
    expect([...states.values()]).toContain("failed");
    expect([...states.values()]).not.toContain("ready");
  });

  it("reconstructs seed documents from stored chunks and ACL columns", async () => {
    const db = {
      prepare() {
        return {
          bind() {
            return {
              async all() {
                return {
                  results: [
                    {
                      document_id: "bw_a",
                      path: "brightwell/a.md",
                      content: "First.",
                      chunk_index: 0,
                      access_scope: "department",
                      allowed_roles: "[]",
                      allowed_departments: '["finance"]',
                      metadata: '{"title":"Finance note","source_name":"Finance"}',
                    },
                    {
                      document_id: "bw_a",
                      path: "brightwell/a.md",
                      content: "Second.",
                      chunk_index: 1,
                      access_scope: "department",
                      allowed_roles: "[]",
                      allowed_departments: '["finance"]',
                      metadata: '{"title":"Finance note","source_name":"Finance"}',
                    },
                  ],
                };
              },
            };
          },
        };
      },
    } as unknown as SqlExecutor;

    const documents = await loadSeedDocumentsFromGeneration(db, "g-1");
    expect(documents).toEqual([
      {
        documentId: "bw_a",
        title: "Finance note",
        sourceName: "Finance",
        sourcePath: "brightwell/a.md",
        accessScope: "department",
        allowedRoles: [],
        allowedDepartments: ["finance"],
        body: "First.\n\nSecond.",
        metadata: { title: "Finance note", source_name: "Finance" },
      },
    ]);
  });
});
