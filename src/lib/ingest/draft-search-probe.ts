import { canAccessChunk, type Principal } from "../acl/access";
import type { AclShape } from "../acl/acl-group";
import type { WorkersAiRunner } from "../embeddings/workers-ai-embed";
import { CloudflareKnowledgePipeline, type CorpusSql, type VectorizeIndex } from "../retrieve/cloudflare-pipeline";
import { WorkersAiReranker } from "../retrieve/workers-ai-reranker";
import type { SqlExecutor } from "../store/corpus-d1";
import { ruleColumns, ruleOf, type RuleRow } from "./draft-acl-check";

const PROBED_DOCUMENTS = 10;
const TOP_K = 8;
const OUTSIDER: Principal = { userId: "check-outsider", roles: ["standard"], departments: [] };

/** A made-up person with one grant of the rule. Null when only a real person could read it: a private document's owner. */
function madeUpReader(rule: AclShape): Principal | null {
  const reader: Principal = {
    userId: "check-reader",
    roles: rule.accessScope === "role" ? rule.allowedRoles.slice(0, 1) : ["standard"],
    departments: rule.accessScope === "department" ? rule.allowedDepartments.slice(0, 1) : [],
  };
  return canAccessChunk(reader, rule).allowed ? reader : null;
}

export type DraftSearchProbe = {
  /** Searches that returned something the asker may not read. */
  leaks: number;
  /** Documents searched for by title as someone who may read them, and how many of those didn't come up. */
  searched: number;
  missed: number;
};

/**
 * Searches the draft through the real pipeline (no answer model) for the titles of up to 10 of its documents, the ones
 * it changed first and the restricted ones among them before the public: once as someone who may read the document and
 * once as an outsider. What a hit may be read by comes from its document's readers in the draft, not from the chunk.
 * A document that doesn't come up is only counted: a near-copy may win, and a scan may not say its own title.
 * Throws when the pipeline fails, also when only its vector half did, which a person's search would survive.
 */
export async function probeDraftSearch(input: {
  db: SqlExecutor;
  ai: WorkersAiRunner;
  vectorize: VectorizeIndex | null;
  generationId: string;
}): Promise<DraftSearchProbe> {
  const { db, generationId } = input;
  const pipeline = new CloudflareKnowledgePipeline({
    db: db as unknown as CorpusSql,
    vectorize: input.vectorize,
    ai: input.ai,
    reranker: new WorkersAiReranker(input.ai),
    generationId,
  });
  const documents = await db
    .prepare(
      `SELECT k.document_id, k.title, ${ruleColumns("k")} FROM document_catalog k WHERE k.generation_id = ?
       ORDER BY k.document_id IN (
           SELECT f.document_id FROM upload_files f JOIN upload_batches b ON b.id = f.batch_id
           WHERE b.generation_id = ? AND f.stage = 'ready'
           UNION SELECT document_id FROM draft_actions WHERE generation_id = ? AND kind = 'readers' AND status = 'done'
         ) DESC, k.access_scope = 'public', k.document_id
       LIMIT ?`,
    )
    .bind(generationId, generationId, generationId, PROBED_DOCUMENTS)
    .all<RuleRow & { document_id: string; title: string }>();

  const result: DraftSearchProbe = { leaks: 0, searched: 0, missed: 0 };
  /** The documents a search returned. Counts a leak when the asker may not read one of them. */
  const search = async (query: string, principal: Principal): Promise<string[]> => {
    const { hits, trace } = await pipeline.search({ query, principal, topK: TOP_K });
    if (trace.vectorChannelError) {
      throw new Error("the vector half of the search failed");
    }
    if (hits.length === 0) {
      return [];
    }
    const rules = await db
      .prepare(
        `SELECT c.chunk_id, ${ruleColumns("k")} FROM chunks c
         JOIN document_catalog k ON k.document_id = c.document_id AND k.generation_id = c.generation_id
         WHERE c.generation_id = ? AND c.chunk_id IN (${hits.map(() => "?").join(", ")})`,
      )
      .bind(generationId, ...hits.map((hit) => hit.chunkId))
      .all<RuleRow & { chunk_id: string }>();
    const readable = new Set(rules.results.filter((row) => canAccessChunk(principal, ruleOf(row)).allowed).map((row) => row.chunk_id));
    result.leaks += hits.every((hit) => readable.has(hit.chunkId)) ? 0 : 1;
    return hits.map((hit) => hit.citation.documentId);
  };
  for (const document of documents.results) {
    const reader = madeUpReader(ruleOf(document));
    // Search refuses a query without one letter or digit, so such a title can't be looked for.
    const searchable = /[\p{L}\p{N}_]/u.test(document.title);
    if (reader) {
      const found = searchable && (await search(document.title, reader)).includes(document.document_id);
      result.searched += 1;
      result.missed += found ? 0 : 1;
    }
    if (searchable) {
      await search(document.title, OUTSIDER);
    }
  }
  return result;
}
