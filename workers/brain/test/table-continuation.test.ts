import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";

import { CloudflareKnowledgePipeline, type CorpusSql } from "../../../src/lib/retrieve/cloudflare-pipeline";
import { REAL_STACK_FINGERPRINT, type RetrievalFingerprint } from "../../../src/lib/retrieve/fingerprint";
import { seedCorpusDocuments, type SeedDocumentInput } from "../../../src/lib/store/corpus-seed";

// #209: a hit that stops inside a table brings the rest of that table, or an answer lists half its rows as if they
// were all. Chunks come from the real chunker and D1; a scripted reranker keeps only the table's first chunk.

const days = (count: number) =>
  Array.from({ length: count }, (_, n) => `2027-${String(1 + (n % 12)).padStart(2, "0")}-${String(1 + (n % 28)).padStart(2, "0")} | Holiday number ${n} | Closed | Open | Closed`);
const HEADER = "Date | Occasion | Denver | Dublin | Toronto";
const document = (documentId: string, body: string): SeedDocumentInput => ({
  documentId,
  title: documentId,
  sourceName: documentId,
  sourcePath: `brightwell/hr/${documentId}.md`,
  accessScope: "department",
  allowedRoles: [],
  allowedDepartments: ["hr"],
  body,
  metadata: { department: "hr", version: "1.0", effective_date: "2027-01-01" },
});

const reader = { userId: "member-hana", roles: ["standard"], departments: ["hr"] };
let generationId: string;

beforeAll(async () => {
  const seeded = await seedCorpusDocuments({
    db: env.CORPUS_DB,
    documents: [
      document("closures", `Closurecalendar for 2027\n${HEADER}\n${days(45).join("\n")}\nClosed days are paid.`),
      document("register", `Assetregister for 2027\n${HEADER}\n${days(200).join("\n")}`),
      document("partly", `Partlyrestricted for 2027\n${HEADER}\n${days(30).join("\n")}`),
      document("two-tables", `# Rates\n\nTwotables for 2027\n${HEADER}\n${days(12).join("\n")}\n\n# Other rates\n\n${HEADER}\n${days(12).join("\n")}`),
    ],
  });
  generationId = seeded.generationId;
});

/** Searches for one document by a word only its first chunk holds, so every other chunk comes from the table. */
async function search(word: string, fingerprint: RetrievalFingerprint = REAL_STACK_FINGERPRINT) {
  const pipeline = new CloudflareKnowledgePipeline({
    db: env.CORPUS_DB as unknown as CorpusSql,
    vectorize: null,
    ai: { run: async () => ({ data: [] }) },
    reranker: { rerank: async (_query, passages) => passages.map((passage) => (passage.includes(word) ? 0.9 : 0)) },
    generationId,
    fingerprint,
  });
  return pipeline.search({ query: word, principal: reader });
}

const indexes = (hits: Array<{ chunkId: string }>) => hits.map((hit) => Number(/__(\d+)--/.exec(hit.chunkId)![1]));

describe("a hit that stops inside a table", () => {
  it("brings every chunk the table runs on into, after the ranked hits and unranked in the trace", async () => {
    const { hits, trace } = await search("Closurecalendar");
    expect(indexes(hits).length).toBeGreaterThan(2);
    expect(indexes(hits)).toEqual(hits.map((_, index) => index));
    for (const row of days(45)) expect(hits.some((hit) => hit.content.includes(row))).toBe(true);
    expect(trace.finalChunkIds).toEqual(hits.map((hit) => hit.chunkId));
    expect(Object.keys(trace.rerankScores)).toEqual([hits[0]!.chunkId]);
    // Off, the same search shows the gap this closes.
    expect(indexes((await search("Closurecalendar", { ...REAL_STACK_FINGERPRINT, tableContinuation: 0 })).hits)).toEqual([0]);
  });

  it("stops at the recorded limit", async () => {
    expect(indexes((await search("Assetregister")).hits)).toEqual([0, 1, 2, 3, 4]);
  });

  it("stops where the table's section ends", async () => {
    const { hits } = await search("Twotables");
    expect(new Set(hits.map((hit) => hit.citation.sectionHeading))).toEqual(new Set(["Rates"]));
  });

  it("never adds or names a chunk the asker may not read, nor one past it", async () => {
    const denied = (await search("Partlyrestricted")).hits[1]!.chunkId;
    await env.CORPUS_DB.prepare(`UPDATE chunks SET allowed_departments = '["executive"]' WHERE chunk_id = ?`).bind(denied).run();
    const { hits, trace } = await search("Partlyrestricted");
    expect(indexes(hits)).toEqual([0]);
    expect(JSON.stringify(trace)).not.toContain(denied);
  });
});
