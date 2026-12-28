import { readableCatalogRow, type Principal } from "../acl/access";
import {
  claimChecker,
  normalizeSupportText,
  paragraphClaims,
  previousChunkPassages,
  type Claim,
  type GroundedAnswerParagraph,
  type PreviousPassages,
} from "../answer/contract";
import type { SqlExecutor } from "./corpus-d1";
import { stillLive } from "./live-text";

type EvidenceRow = {
  chunk_id: string;
  section: string;
  text: string;
  citation_label: string;
  document_id: string | null;
  generation_id: string | null;
};

export type StoredAnswer = { id: string; paragraphs: GroundedAnswerParagraph[]; evidence: EvidenceRow[] };

/**
 * Whether these passages state a claim, by the rule that let it into the answer (`claimChecker`), with whole words
 * only: "at most 10" isn't stated by "at most 100".
 */
function statedIn(passages: string[], context?: PreviousPassages): (claim: Claim) => boolean {
  const table = claimChecker(passages, context);
  const prose = passages.map((passage) => ` ${normalizeSupportText(passage)} `);
  return (claim) =>
    claim.kind === "table" ? table(claim) : prose.some((passage) => passage.includes(` ${claim.text} `));
}

/**
 * For each stored answer, by its id, the documents it cites that no longer state what it took from them. Answers quote
 * their sources word for word, so each sentence and table row is looked for in the live text: a re-index, a new name
 * or an edit elsewhere in the document changes nothing here.
 *
 * Only live versions the reader may read now are compared. A document that's gone looks the same as one that was
 * restricted, so neither is mentioned: saying "gone" for one would tell the reader the other still exists.
 */
export async function loadChangedSources(
  corpus: SqlExecutor,
  reader: Principal,
  answers: StoredAnswer[],
): Promise<Map<string, string[]>> {
  const cited = new Map<string, [string | null, string]>();
  for (const { paragraphs, evidence } of answers) {
    const labels = new Set(paragraphs.flatMap((paragraph) => paragraph.citations));
    for (const { citation_label: label, document_id: documentId, generation_id: generationId } of evidence) {
      if (documentId && labels.has(label)) {
        cited.set(`${generationId}|${documentId}`, [generationId, documentId]);
      }
    }
  }
  if (cited.size === 0) {
    return new Map();
  }
  const readable = readableCatalogRow(reader);
  // One JSON parameter, however long the chat. A text that's the same as in every version cited never leaves D1.
  const { results: live } = await corpus
    .prepare(
      `WITH cited AS (
         SELECT json_extract(value, '$[0]') AS id, json_extract(value, '$[1]') AS document_id FROM json_each(?)
       )
       SELECT c.document_id, b.body FROM (SELECT DISTINCT document_id FROM cited) d
       JOIN corpus_state s ON s.singleton = 1
       JOIN document_catalog c ON c.document_id = d.document_id AND c.generation_id = s.active_generation_id
       JOIN document_bodies b ON b.document_id = c.document_id AND b.generation_id = c.generation_id
       WHERE EXISTS (SELECT 1 FROM cited g WHERE g.document_id = c.document_id AND NOT ${stillLive("c", "g")})
         AND ${readable.sql}`,
    )
    .bind(JSON.stringify([...cited.values()]), ...readable.params)
    .all<{ document_id: string; body: string }>();
  const statedNow = new Map(live.map((row) => [row.document_id, statedIn([row.body])]));

  const changed = new Map<string, string[]>();
  for (const { id, paragraphs, evidence } of answers) {
    const passages = evidence.map((row) => ({ ...row, chunkId: row.chunk_id, documentId: row.document_id }));
    const documents = [...statedNow].filter(([documentId, now]) =>
      paragraphs.some((paragraph) => {
        const taken = passages.filter(
          (row) => row.documentId === documentId && paragraph.citations.includes(row.citation_label),
        );
        if (taken.length === 0) {
          return false;
        }
        const then = statedIn(
          taken.flatMap((row) => [row.section, row.text]),
          previousChunkPassages(taken, passages),
        );
        return paragraphClaims(paragraph.text).some((claim) => then(claim) && !now(claim));
      }),
    );
    if (documents.length > 0) {
      changed.set(id, documents.map(([documentId]) => documentId));
    }
  }
  return changed;
}
