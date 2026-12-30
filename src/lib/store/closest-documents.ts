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
 * The documents closest to each refused question, best passage first, by answer id. Access, titles and sections are read
 * now, from the live version: a document that any of `readers` can't read is left out, a section it no longer has isn't
 * named, and an answer with none has no entry. The list is extra: when it can't be read, no answer has one.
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
  let readable: Awaited<ReturnType<typeof readableTitles>>[];
  try {
    readable = await Promise.all(readers.map((reader) => readableTitles(corpus, reader, ids)));
  } catch {
    console.error("closest_documents_load_failed");
    return closest;
  }
  const { titles, headings } = readable[0];
  for (const { id, passages } of refusals) {
    const documents = new Map<string, ClosestDocument>();
    for (const { documentId, section } of [...passages].sort((a, b) => b.score - a.score || a.rank - b.rank)) {
      const title = documentId && readable.every((reader) => reader.titles.has(documentId)) && titles.get(documentId);
      if (documentId && title && !documents.has(documentId)) {
        const live = section !== NO_HEADING && headings.get(documentId)?.includes(section);
        documents.set(documentId, { documentId, title, section: live ? section : null });
      }
    }
    if (documents.size > 0) {
      closest.set(id, [...documents.values()].slice(0, MAX_CLOSEST_DOCUMENTS));
    }
  }
  return closest;
}
