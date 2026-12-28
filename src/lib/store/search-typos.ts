import { readableDocumentPredicate, type Principal } from "../acl/access";
import { candidateBounds, closestWord, replaceWords, type KnownWord, type SuspectWord } from "../search/typos";
import type { SqlExecutor } from "./corpus-d1";

/** Most passages, documents (title and headings) and distinct words one correction reads, all counted over readable rows. */
const PASSAGE_CAP = 1000;
const DOCUMENT_CAP = 500;
const WORD_CAP = 2000;

/** What ends a word, besides a space. The rest of the splitting is JSON's: see `wordsOf`. */
const SEPARATORS = [
  ..."\t\n\r.,;:!?()[]/\\|\"'`*#_-",
  ..."\u2018\u2019\u201c\u201d\u2013\u2014\u2026\u00a0",
];

/** SQL for a JSON array of the words in a text column: separators to spaces, then each space to an array comma. */
function wordsOf(column: string): string {
  const spaced = SEPARATORS.reduce((sql, char) => `replace(${sql}, char(${char.codePointAt(0)}), ' ')`, `lower(${column})`);
  return `'[' || replace(json_quote(${spaced}), ' ', '","') || ']'`;
}

/** Which of `words` start no word in any document the principal can read. Asks the index, as the search itself does. */
async function wordsFoundNowhere(
  db: SqlExecutor,
  generationId: string,
  principal: Principal,
  words: string[],
): Promise<Set<string>> {
  const readable = readableDocumentPredicate(generationId, principal);
  const rows = await db
    .prepare(
      `WITH readable AS MATERIALIZED (SELECT c.id, c.document_id FROM document_catalog c WHERE ${readable.sql})
       SELECT t.value AS word FROM json_each(?) t
       WHERE NOT EXISTS (SELECT 1 FROM document_catalog_fts f JOIN readable r ON r.id = f.rowid
                         WHERE document_catalog_fts MATCH '"' || t.value || '"*')
         AND NOT EXISTS (SELECT 1 FROM chunks_fts f JOIN chunks kc ON kc.id = f.rowid
                         JOIN readable r ON r.document_id = kc.document_id
                         WHERE chunks_fts MATCH '"' || t.value || '"*' AND kc.generation_id = ?)`,
    )
    .bind(...readable.params, JSON.stringify(words), generationId)
    .all<{ word: string }>();
  return new Set(rows.results.map((row) => row.word));
}

/**
 * The words of the documents the principal can read that could replace a typo, most used first. They come from the
 * readable rows' own text, never from the FTS index's vocabulary: that holds every document's words, so a suggestion
 * from it would tell a person that a word exists in a document they can't read.
 */
async function readableWords(
  db: SqlExecutor,
  generationId: string,
  principal: Principal,
  bounds: ReturnType<typeof candidateBounds>,
): Promise<KnownWord[]> {
  const readable = readableDocumentPredicate(generationId, principal);
  const rows = await db
    .prepare(
      `WITH readable AS MATERIALIZED (
         SELECT c.id, c.document_id, c.title, c.headings_json FROM document_catalog c WHERE ${readable.sql}
       ),
       passages AS (
         SELECT kc.content FROM chunks kc JOIN readable r ON r.document_id = kc.document_id
         WHERE kc.generation_id = ? ORDER BY kc.id LIMIT ?
       ),
       named AS (SELECT title, headings_json FROM readable ORDER BY id LIMIT ?),
       texts AS (
         SELECT content AS body FROM passages
         UNION ALL SELECT title FROM named
         UNION ALL SELECT headings_json FROM named
       )
       SELECT w.value AS word, COUNT(*) AS uses FROM texts, json_each(${wordsOf("texts.body")}) w
       WHERE length(w.value) BETWEEN ? AND ? AND substr(w.value, 1, 1) IN (SELECT value FROM json_each(?))
       GROUP BY w.value ORDER BY uses DESC, w.value LIMIT ?`,
    )
    .bind(
      ...readable.params,
      generationId,
      PASSAGE_CAP,
      DOCUMENT_CAP,
      bounds.shortest,
      bounds.longest,
      JSON.stringify(bounds.initials),
      WORD_CAP,
    )
    .all<KnownWord>();
  return rows.results;
}

/**
 * The query with each word that matches nothing readable swapped for the closest word the principal's own documents
 * use, or null when there's nothing to correct. `suspects` are the words the exact search found in none of its
 * matches. No model call.
 */
export async function correctQuery(
  db: SqlExecutor,
  generationId: string,
  principal: Principal,
  query: string,
  suspects: SuspectWord[],
): Promise<string | null> {
  // The exact search reads a bounded number of matches, so a word missing from them may still be in the documents.
  const nowhere = await wordsFoundNowhere(db, generationId, principal, suspects.map(({ word }) => word));
  const typos = suspects.filter(({ word }) => nowhere.has(word));
  if (typos.length === 0) {
    return null;
  }
  const known = await readableWords(db, generationId, principal, candidateBounds(typos));
  const corrections = new Map<string, string>();
  for (const typo of typos) {
    const word = closestWord(typo, known);
    if (word) corrections.set(typo.word, word);
  }
  return corrections.size > 0 ? replaceWords(query, corrections) : null;
}
