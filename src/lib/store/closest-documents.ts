import type { Principal } from "../acl/access";
import type { ClosestDocument } from "../contracts/chat";
import { NO_HEADING } from "../ingest/chunker";
import type { SqlExecutor } from "./corpus-d1";
import { readableTitles } from "./library-queries";

const MAX_CLOSEST_DOCUMENTS = 3;

/** A refused answer and the passages its own searches returned: already filtered for the asker and over the relevance floor. */
export type RefusedAnswer = {
  id: string;
  passages: ReadonlyArray<{ documentId?: string | null; section: string; score: number; rank: number }>;
};

/**
 * The documents closest to each refused question, best passage first, by answer id. Access and titles are read now, from
 * the live version: a document that any of `readers` can't read is left out, and an answer with none has no entry.
 */
export async function loadClosestDocuments(
  corpus: SqlExecutor,
  readers: readonly Principal[],
  refusals: readonly RefusedAnswer[],
): Promise<Map<string, ClosestDocument[]>> {
  const ids = [
    ...new Set(refusals.flatMap(({ passages }) => passages.flatMap(({ documentId }) => (documentId ? [documentId] : [])))),
  ];
  const closest = new Map<string, ClosestDocument[]>();
  if (ids.length === 0 || readers.length === 0) {
    return closest;
  }
  const readable = await Promise.all(readers.map((reader) => readableTitles(corpus, reader, ids)));
  for (const { id, passages } of refusals) {
    const documents = new Map<string, ClosestDocument>();
    for (const { documentId, section } of [...passages].sort((a, b) => b.score - a.score || a.rank - b.rank)) {
      const title = documentId && readable.every(({ titles }) => titles.has(documentId)) && readable[0].titles.get(documentId);
      if (documentId && title && !documents.has(documentId)) {
        documents.set(documentId, { documentId, title, section: section === NO_HEADING ? null : section });
      }
    }
    if (documents.size > 0) {
      closest.set(id, [...documents.values()].slice(0, MAX_CLOSEST_DOCUMENTS));
    }
  }
  return closest;
}
