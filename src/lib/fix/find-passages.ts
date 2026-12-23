import { readableCatalogRow, type Principal } from "../acl/access";
import type { CitedRetrievalResult } from "../answer/contract";
import { hitsToEvidence } from "../answer/evidence";
import type { DocumentReaders } from "../contracts/library";
import type { WorkersAiRunner } from "../embeddings/workers-ai-embed";
import { CloudflareKnowledgePipeline, type CorpusSql, type VectorizeIndex } from "../retrieve/cloudflare-pipeline";
import { REAL_STACK_FINGERPRINT } from "../retrieve/fingerprint";
import { WorkersAiReranker } from "../retrieve/workers-ai-reranker";
import type { SqlExecutor } from "../store/corpus-d1";
import { readersOf } from "../store/library-queries";

export type FoundDocument = { title: string; readers: DocumentReaders; effectiveDate: string | null };

/**
 * The live passages closest to a question that this admin may read, found and ranked as an answer's are. Private
 * documents stay out even for their owner: a new document would repeat them to other people.
 */
export async function findPassages(input: {
  corpus: CorpusSql;
  vectorize: VectorizeIndex | null;
  ai: WorkersAiRunner;
  generationId: string;
  principal: Principal;
  query: string;
  /** Only passages of this document, which the admin can read. */
  documentId?: string;
  signal?: AbortSignal;
}): Promise<{ evidence: CitedRetrievalResult[]; documents: Map<string, FoundDocument> }> {
  const { corpus, vectorize, ai, generationId, principal, query, documentId, signal } = input;
  const pipeline = new CloudflareKnowledgePipeline({
    db: corpus,
    vectorize,
    ai,
    reranker: new WorkersAiReranker(ai),
    generationId,
    fingerprint: REAL_STACK_FINGERPRINT,
  });
  const { hits } = await pipeline.search({ query, principal, documentId, withoutPrivate: true, signal });
  const documents = await loadFoundDocuments(corpus as unknown as SqlExecutor, generationId, principal, [
    ...new Set(hits.map((hit) => hit.citation.documentId)),
  ]);
  return { evidence: hitsToEvidence(hits.filter((hit) => documents.has(hit.citation.documentId))), documents };
}

/** The documents among these that this admin can read, private ones left out. */
export async function loadFoundDocuments(
  corpus: SqlExecutor,
  generationId: string,
  principal: Principal,
  ids: string[],
): Promise<Map<string, FoundDocument>> {
  const readable = readableCatalogRow(principal);
  const { results } = await corpus
    .prepare(
      `SELECT c.document_id, c.title, c.access_scope, c.allowed_roles, c.allowed_departments, c.effective_date FROM document_catalog c
       WHERE c.generation_id = ? AND c.access_scope <> 'private'
         AND c.document_id IN (SELECT value FROM json_each(?)) AND ${readable.sql}`,
    )
    .bind(generationId, JSON.stringify(ids), ...readable.params)
    .all<{ document_id: string; title: string; access_scope: string; allowed_roles: string; allowed_departments: string; effective_date: string | null }>();
  return new Map(results.map((row) => [row.document_id, { title: row.title, readers: readersOf(row), effectiveDate: row.effective_date }]));
}
