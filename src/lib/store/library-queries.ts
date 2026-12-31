import { readableCatalogRow, readableCitedRow, readableDocumentPredicate, type Principal } from "../acl/access";
import { WorkerNotFoundError } from "../cf/worker-errors";
import { findRelianceSentences } from "../answer/sentence-match";
import type {
  ChatSearchHit,
  DocumentDates,
  DocumentReaders,
  DocumentResponse,
  DocumentSearchHit,
  DocumentSection,
  DocumentSpan,
  LibraryDocument,
  LibraryMatch,
} from "../contracts/library";
import { findMatches, ftsAnyPrefixQuery, matchedTerms, snippetAround, termCounts, withoutMarks } from "../search/match";
import type { SuspectWord } from "../search/typos";
import type { SqlExecutor } from "./corpus-d1";
import { datesOf, fileNameOf, type DatesRow } from "./document-catalog";
import type { OperationsDatabase } from "./conversations";
import { originalKeySql } from "./originals";

type CatalogRow = {
  document_id: string;
  title: string;
  department: string | null;
  version: string | null;
  headings_json: string;
  access_scope: string;
  allowed_roles: string;
  allowed_departments: string;
  file_name: string;
  chunk_count: number;
} & DatesRow;

const CATALOG_COLUMNS = `c.document_id, c.title, c.department, c.version, c.effective_date, c.review_by,
  c.headings_json, c.access_scope, c.allowed_roles, c.allowed_departments, c.file_name, c.chunk_count`;

function parseList(value: string): string[] {
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

export function readersOf(row: Pick<CatalogRow, "access_scope" | "allowed_roles" | "allowed_departments">): DocumentReaders {
  switch (row.access_scope) {
    case "department":
      return { kind: "departments", names: parseList(row.allowed_departments) };
    case "role":
      return { kind: "roles", names: parseList(row.allowed_roles) };
    case "private":
      return { kind: "private", names: [] };
    default:
      return { kind: "everyone", names: [] };
  }
}

export async function listLibrary(
  db: SqlExecutor,
  generationId: string,
  principal: Principal,
): Promise<LibraryDocument[]> {
  const readable = readableDocumentPredicate(generationId, principal);
  const rows = await db
    .prepare(
      `SELECT ${CATALOG_COLUMNS} FROM document_catalog c WHERE ${readable.sql}
       ORDER BY c.title COLLATE NOCASE, c.document_id`,
    )
    .bind(...readable.params)
    .all<CatalogRow>();
  return rows.results.map((row) => ({
    id: row.document_id,
    title: row.title,
    department: row.department,
    readers: readersOf(row),
    ...datesOf(row),
    headings: parseList(row.headings_json),
  }));
}

/**
 * The active generation and, of the given documents, the ones the principal can read in it with their titles and
 * section headings. One query, so all describe the same generation. A document that isn't there or can't be read is
 * simply absent.
 */
export async function readableTitles(
  db: SqlExecutor,
  principal: Principal,
  documentIds: readonly string[],
): Promise<{ generationId: string | null; titles: Map<string, string>; headings: Map<string, string[]> }> {
  const readable = readableCatalogRow(principal);
  const { results } = await db
    .prepare(
      `SELECT s.active_generation_id AS generation_id, c.document_id AS document_id, c.title AS title,
              c.headings_json AS headings_json
       FROM corpus_state s
       LEFT JOIN document_catalog c ON c.generation_id = s.active_generation_id
         AND c.document_id IN (SELECT value FROM json_each(?)) AND ${readable.sql}
       WHERE s.singleton = 1`,
    )
    .bind(JSON.stringify(documentIds), ...readable.params)
    .all<{ generation_id: string | null; document_id: string | null; title: string | null; headings_json: string | null }>();
  return {
    generationId: results[0]?.generation_id ?? null,
    titles: new Map(results.flatMap((row) => (row.document_id ? [[row.document_id, row.title ?? row.document_id]] : []))),
    headings: new Map(results.flatMap((row) => (row.document_id ? [[row.document_id, parseList(row.headings_json ?? "[]")]] : []))),
  };
}

/** Throws the uniform NOT_FOUND unless the principal can read the document in this generation. */
export async function resolveScopedDocument(
  db: SqlExecutor,
  generationId: string,
  principal: Principal,
  documentId: string,
): Promise<string> {
  const readable = readableDocumentPredicate(generationId, principal);
  const row = await db
    .prepare(`SELECT c.document_id FROM document_catalog c WHERE c.document_id = ? AND ${readable.sql}`)
    .bind(documentId, ...readable.params)
    .first<{ document_id: string }>();
  if (!row) {
    throw new WorkerNotFoundError();
  }
  return row.document_id;
}

export type ParsedSection = DocumentSection & { bodyStart: number; bodyEnd: number };

/**
 * Splits a markdown body on heading lines. Sections without text are dropped, unless `keepBareHeadings` asks for the
 * headings that hold none too. One that only repeats `fallbackHeading`, the document's title, always goes.
 */
export function splitSections(body: string, fallbackHeading: string, keepBareHeadings = false): ParsedSection[] {
  const headings: Array<{ heading: string; lineStart: number; textFrom: number }> = [];
  for (const match of body.matchAll(/^#{1,6}[ \t]+(.+?)[ \t]*$/gm)) {
    const lineStart = match.index ?? 0;
    headings.push({ heading: match[1], lineStart, textFrom: lineStart + match[0].length });
  }
  const parts: Array<{ heading: string; from: number; to: number }> = [];
  const firstLine = headings.length > 0 ? headings[0].lineStart : body.length;
  parts.push({ heading: fallbackHeading, from: 0, to: firstLine });
  headings.forEach((entry, index) => {
    parts.push({
      heading: entry.heading,
      from: entry.textFrom,
      to: index + 1 < headings.length ? headings[index + 1].lineStart : body.length,
    });
  });
  const sections: ParsedSection[] = [];
  for (const part of parts) {
    const raw = body.slice(part.from, part.to);
    const lead = raw.length - raw.trimStart().length;
    const text = raw.trim();
    if (text.length === 0 && !(keepBareHeadings && part.heading !== fallbackHeading)) {
      continue;
    }
    sections.push({
      heading: part.heading,
      text,
      bodyStart: part.from + lead,
      bodyEnd: part.from + lead + text.length,
    });
  }
  return sections;
}

type LoadedDocument = {
  row: CatalogRow;
  /** Where its original file is stored; null when it has none. Never leaves the server. */
  originalKey: string | null;
  body: string;
  reconstructed: boolean;
  sections: ParsedSection[];
};

export async function loadReadableDocument(
  db: SqlExecutor,
  generationId: string,
  principal: Principal,
  documentId: string,
): Promise<LoadedDocument> {
  const readable = readableDocumentPredicate(generationId, principal);
  const original = originalKeySql(generationId, documentId);
  const row = await db
    .prepare(
      `SELECT ${CATALOG_COLUMNS}, b.body AS body, b.reconstructed AS reconstructed, ${original.sql} AS original_key
       FROM document_catalog c
       JOIN document_bodies b ON b.document_id = c.document_id AND b.generation_id = c.generation_id
       WHERE c.document_id = ? AND ${readable.sql}`,
    )
    .bind(...original.params, documentId, ...readable.params)
    .first<CatalogRow & { body: string; reconstructed: number; original_key: string | null }>();
  if (!row) {
    throw new WorkerNotFoundError();
  }
  return {
    row,
    originalKey: row.original_key,
    body: row.body,
    reconstructed: row.reconstructed === 1,
    sections: splitSections(row.body, row.title),
  };
}

export function documentResponse(loaded: LoadedDocument): DocumentResponse {
  const { row } = loaded;
  return {
    id: row.document_id,
    title: row.title,
    version: row.version,
    ...datesOf(row),
    ownerDepartment: row.department,
    // A synced document stores its repository path; the contract names the file alone.
    fileName: fileNameOf(row.file_name),
    readers: readersOf(row),
    sections: loaded.sections.map(({ heading, text }) => ({ heading, text })),
    hasOriginal: loaded.originalKey !== null,
  };
}

/**
 * The dates of the version of this document the caller's own message cited,
 * read from the generation that answer used: the live version may have others
 * since. Null when the message isn't the caller's or didn't cite the document,
 * and when the caller can't read that version now.
 */
export async function loadCitedDates(
  operations: OperationsDatabase,
  corpus: SqlExecutor,
  principal: Principal,
  documentId: string,
  messageId: string,
): Promise<DocumentDates | null> {
  // One answer reads one generation, so any of its citations of the document names it.
  const cited = await operations
    .prepare(
      `SELECT e.generation_id FROM evidence_snapshots e
       JOIN messages m ON m.id = e.message_id
       JOIN conversations cv ON cv.id = m.conversation_id
       WHERE e.message_id = ? AND e.document_id = ? AND e.generation_id IS NOT NULL AND cv.owner_principal_id = ?
       LIMIT 1`,
    )
    .bind(messageId, documentId, principal.userId)
    .first<{ generation_id: string }>();
  if (!cited) {
    return null;
  }
  const readable = readableCitedRow(principal);
  const row = await corpus
    .prepare(
      `SELECT c.effective_date, c.review_by FROM document_catalog c
       WHERE c.document_id = ? AND c.generation_id = ? AND ${readable.sql}`,
    )
    .bind(documentId, cited.generation_id, ...readable.params)
    .first<DatesRow>();
  return row ? datesOf(row) : null;
}

export type EvidenceDates = { effectiveDate: string | null; reviewBy: string | null };

export const evidenceDatesKey = (generationId: string, documentId: string) => `${generationId}|${documentId}`;

/**
 * What a quote card may say about each cited document's dates, by `evidenceDatesKey`: the effective date of the
 * version it was cited from, and the live version's review date (a document reviewed since is no longer overdue).
 * Both versions must be readable by the principal now, as when they open the document from the card; one that's
 * restricted, deleted or unknown has no entry.
 */
export async function loadEvidenceDates(
  corpus: SqlExecutor,
  principal: Principal,
  cited: Iterable<{ generationId: string; documentId: string }>,
): Promise<Map<string, EvidenceDates>> {
  const pairs = new Map(
    [...cited].map(({ generationId, documentId }) => [
      evidenceDatesKey(generationId, documentId),
      [generationId, documentId],
    ]),
  );
  if (pairs.size === 0) {
    return new Map();
  }
  const readable = readableCatalogRow(principal);
  const readableCited = readableCitedRow(principal);
  const [versions, live] = await Promise.all([
    corpus
      .prepare(
        `SELECT c.generation_id, c.document_id, c.effective_date FROM json_each(?) p
         JOIN document_catalog c
           ON c.generation_id = json_extract(p.value, '$[0]') AND c.document_id = json_extract(p.value, '$[1]')
         WHERE ${readableCited.sql}`,
      )
      .bind(JSON.stringify([...pairs.values()]), ...readableCited.params)
      .all<{ generation_id: string; document_id: string; effective_date: string | null }>(),
    corpus
      .prepare(
        `SELECT c.document_id, c.review_by FROM corpus_state s
         JOIN document_catalog c ON c.generation_id = s.active_generation_id
         WHERE s.singleton = 1 AND c.document_id IN (SELECT value FROM json_each(?)) AND ${readable.sql}`,
      )
      .bind(JSON.stringify([...new Set([...pairs.values()].map(([, documentId]) => documentId))]), ...readable.params)
      .all<{ document_id: string; review_by: string | null }>(),
  ]);
  const reviewBy = new Map(live.results.map((row) => [row.document_id, row.review_by]));
  const dates = new Map<string, EvidenceDates>();
  for (const row of versions.results) {
    const review = reviewBy.get(row.document_id);
    if (review !== undefined) {
      dates.set(evidenceDatesKey(row.generation_id, row.document_id), {
        effectiveDate: row.effective_date,
        reviewBy: review,
      });
    }
  }
  return dates;
}

type MessageRow = { structured_paragraphs_json: string | null };
type EvidenceRow = { citation_label: string; chunk_id: string };
type ChunkRow = { content: string; start_offset: number; end_offset: number };

/**
 * Highlight spans for the sentences a caller's own answer relied on inside this
 * document. Throws NOT_FOUND unless the caller owns the message. Returns null
 * when the message did not cite the document or the body is reconstructed.
 */
export async function loadReliedOnSpans(
  operations: OperationsDatabase,
  corpus: SqlExecutor,
  generationId: string,
  principal: Principal,
  loaded: LoadedDocument,
  messageId: string,
  activeCitation: string | null,
): Promise<DocumentSpan[] | null> {
  const message = await operations
    .prepare(
      `SELECT m.structured_paragraphs_json FROM messages m
       JOIN conversations cv ON cv.id = m.conversation_id
       WHERE m.id = ? AND m.role = 'assistant' AND cv.owner_principal_id = ?`,
    )
    .bind(messageId, principal.userId)
    .first<MessageRow>();
  if (!message) {
    throw new WorkerNotFoundError();
  }
  if (loaded.reconstructed) {
    return null;
  }
  const evidence = await operations
    .prepare(
      `SELECT citation_label, chunk_id FROM evidence_snapshots WHERE message_id = ? AND document_id = ?`,
    )
    .bind(messageId, loaded.row.document_id)
    .all<EvidenceRow>();
  if (evidence.results.length === 0 || !message.structured_paragraphs_json) {
    return null;
  }
  let paragraphs: unknown;
  try {
    paragraphs = JSON.parse(message.structured_paragraphs_json);
  } catch {
    return null;
  }
  if (!Array.isArray(paragraphs)) {
    return null;
  }
  const spans: DocumentSpan[] = [];
  const seen = new Set<string>();
  for (const item of evidence.results) {
    const chunk = await corpus
      .prepare(
        `SELECT content, start_offset, end_offset FROM chunks
         WHERE chunk_id = ? AND document_id = ? AND generation_id = ?`,
      )
      .bind(item.chunk_id, loaded.row.document_id, generationId)
      .first<ChunkRow>();
    if (!chunk || loaded.body.slice(chunk.start_offset, chunk.end_offset) !== chunk.content) {
      continue;
    }
    for (const paragraph of paragraphs as Array<{ text?: unknown; citations?: unknown; kind?: unknown }>) {
      if (
        // The host's own sum is no quote; the paragraphs above it are what its figures were read from.
        paragraph.kind === "worked_out" ||
        typeof paragraph.text !== "string" ||
        !Array.isArray(paragraph.citations) ||
        !paragraph.citations.includes(item.citation_label)
      ) {
        continue;
      }
      for (const range of findRelianceSentences(chunk.content, paragraph.text)) {
        const bodyStart = chunk.start_offset + range.start;
        const bodyEnd = chunk.start_offset + range.end;
        const index = loaded.sections.findIndex(
          (section) => bodyStart >= section.bodyStart && bodyEnd <= section.bodyEnd,
        );
        if (index < 0) {
          continue;
        }
        const start = bodyStart - loaded.sections[index].bodyStart;
        const end = bodyEnd - loaded.sections[index].bodyStart;
        const key = `${index}:${start}:${end}:${item.citation_label}`;
        if (seen.has(key)) {
          continue;
        }
        seen.add(key);
        spans.push({ section: index, start, end, citation: item.citation_label, active: false });
      }
    }
  }
  if (spans.length === 0) {
    return null;
  }
  spans.sort((a, b) => a.section - b.section || a.start - b.start);
  const active = activeCitation ? spans.find((span) => span.citation === activeCitation) : spans[0];
  (active ?? spans[0]).active = true;
  return spans;
}

/* ----------------------------- search ----------------------------- */

const SEARCH_RESULT_LIMIT = 8;

/**
 * Upper bound on readable matches scored locally, per channel. The SQL orders them by how many words each one
 * contains, computed over readable rows only, so documents the caller can't read never decide which rows make the cap.
 */
const SEARCH_CANDIDATE_CAP = 300;

/** A readable document a search matched, with the passages of its body that matched (none for a title-only hit). */
type SearchCandidate = {
  documentId: string;
  title: string;
  department: string | null;
  headings: string[];
  passages: SearchPassage[];
};

type SearchPassage = { heading: string; content: string };

type CatalogMatchRow = { document_id: string; title: string; department: string | null; headings_json: string };
type ChunkMatchRow = CatalogMatchRow & { heading: string; content: string };

const BM25_K1 = 1.2;
const BM25_B = 0.75;

const wordCount = (text: string) => (text.match(/[\p{L}\p{N}_]+/gu) ?? []).length;

/** BM25 over the given passages alone, each term matched as a word prefix (what FTS5 matched). */
function passageScores(passages: SearchPassage[], terms: string[]): Array<{ covered: number; score: number }> {
  const counts = passages.map((passage) => termCounts(passage.content, terms, "prefix"));
  const lengths = passages.map((passage) => wordCount(passage.content));
  const average = lengths.reduce((sum, length) => sum + length, 0) / Math.max(1, lengths.length) || 1;
  const frequency = terms.map((_, t) => counts.filter((count) => count[t] > 0).length);
  return counts.map((count, index) => {
    let score = 0;
    count.forEach((tf, t) => {
      if (tf === 0) return;
      const idf = Math.log(1 + (passages.length - frequency[t] + 0.5) / (frequency[t] + 0.5));
      score += (idf * tf * (BM25_K1 + 1)) / (tf + BM25_K1 * (1 - BM25_B + (BM25_B * lengths[index]) / average));
    });
    return { covered: count.filter((tf) => tf > 0).length, score };
  });
}

type RankedDocument = { candidate: SearchCandidate; passage: SearchPassage | null };

/**
 * Orders readable matches, best first. More of the searched words found in the document (title, headings or its best
 * passage) ranks higher; then words in the title, then in headings, then the best passage's BM25, then title and id.
 * Every statistic comes from the candidates alone, so the order never depends on documents the caller can't read.
 */
function rankDocuments(candidates: SearchCandidate[], terms: string[]): RankedDocument[] {
  const allPassages = candidates.flatMap((candidate) => candidate.passages);
  const scores = new Map(passageScores(allPassages, terms).map((score, index) => [allPassages[index], score]));
  return candidates
    .map((candidate) => {
      let passage: SearchPassage | null = null;
      for (const next of candidate.passages) {
        const a = passage ? scores.get(passage)! : null;
        const b = scores.get(next)!;
        if (!a || b.covered > a.covered || (b.covered === a.covered && b.score > a.score)) {
          passage = next;
        }
      }
      const inTitle = matchedTerms(candidate.title, terms, "prefix");
      const inHeadings = matchedTerms(candidate.headings.join("\n"), terms, "prefix");
      const inPassage = passage ? matchedTerms(`${passage.heading}\n${passage.content}`, terms, "prefix") : new Set<string>();
      return {
        ranked: { candidate, passage },
        covered: new Set([...inTitle, ...inHeadings, ...inPassage]).size,
        title: inTitle.size,
        headings: inHeadings.size,
        score: passage ? scores.get(passage)!.score : 0,
      };
    })
    .sort(
      (a, b) =>
        b.covered - a.covered ||
        b.title - a.title ||
        b.headings - a.headings ||
        b.score - a.score ||
        a.ranked.candidate.title.toLowerCase().localeCompare(b.ranked.candidate.title.toLowerCase()) ||
        (a.ranked.candidate.documentId < b.ranked.candidate.documentId ? -1 : 1),
    )
    .map((entry) => entry.ranked);
}

/** The chunker names text before the first heading "Body", and a top heading repeats the title: neither is a section. */
function sectionOf(heading: string, title: string): string | null {
  const trimmed = heading.trim();
  return trimmed === "" || trimmed === "Body" || trimmed.toLowerCase() === title.trim().toLowerCase() ? null : trimmed;
}

/** The suspects none of the matched documents holds, the way the index matches them. */
function unmatchedWords(candidates: SearchCandidate[], suspects: SuspectWord[]): SuspectWord[] {
  let left = suspects;
  // Word starts first: they explain nearly every match, and stemming every passage costs more.
  for (const mode of ["prefix", "stem"] as const) {
    for (const { title, headings, passages } of candidates) {
      if (left.length === 0) return left;
      const texts = [title, ...headings, ...passages.map((passage) => passage.content)];
      left = left.filter(({ word }) => !texts.some((text) => findMatches(text, [word], mode).length > 0));
    }
  }
  return left;
}

/**
 * Documents by their body text (chunks_fts), title and headings (document_catalog_fts), any word matching as a word
 * prefix. One row per document with its best passage, cut to a snippet and whole. The ACL predicate is in every SQL statement:
 * a chunk or catalog row of a document the caller can't read never leaves the database, so neither does its text.
 * Keyword only: no Vectorize and no Workers AI, so typing costs no model calls. `unmatched` are the
 * `suspects` (words that may be typos) no matched document holds, for `correctQuery`.
 */
export async function searchDocuments(
  db: SqlExecutor,
  generationId: string,
  principal: Principal,
  terms: string[],
  suspects: SuspectWord[],
): Promise<{ documents: DocumentSearchHit[]; unmatched: SuspectWord[] }> {
  const match = ftsAnyPrefixQuery(terms);
  if (!match) {
    return { documents: [], unmatched: [] };
  }
  const readable = readableDocumentPredicate(generationId, principal);
  const coverage = (column: string) => terms.map(() => `(instr(lower(${column}), ?) > 0)`).join(" + ");
  const [catalog, chunks] = await Promise.all([
    db
      .prepare(
        `SELECT c.document_id, c.title, c.department, c.headings_json
         FROM document_catalog_fts f
         JOIN document_catalog c ON c.id = f.rowid
         WHERE document_catalog_fts MATCH ? AND ${readable.sql}
         ORDER BY (${coverage("c.title")}) DESC, (${coverage("c.headings_json")}) DESC, c.document_id
         LIMIT ?`,
      )
      .bind(match, ...readable.params, ...terms, ...terms, SEARCH_CANDIDATE_CAP)
      .all<CatalogMatchRow>(),
    db
      .prepare(
        `WITH readable AS MATERIALIZED (
           SELECT c.document_id, c.title, c.department, c.headings_json FROM document_catalog c WHERE ${readable.sql}
         )
         SELECT r.document_id, r.title, r.department, r.headings_json, kc.heading, kc.content
         FROM chunks_fts f
         JOIN chunks kc ON kc.id = f.rowid
         JOIN readable r ON r.document_id = kc.document_id
         WHERE chunks_fts MATCH ? AND kc.generation_id = ?
         ORDER BY (${coverage("kc.content")}) DESC, kc.id
         LIMIT ?`,
      )
      .bind(...readable.params, match, generationId, ...terms, SEARCH_CANDIDATE_CAP)
      .all<ChunkMatchRow>(),
  ]);

  const candidates = new Map<string, SearchCandidate>();
  const candidateOf = (row: CatalogMatchRow) => {
    let candidate = candidates.get(row.document_id);
    if (!candidate) {
      candidate = {
        documentId: row.document_id,
        title: row.title,
        department: row.department,
        headings: parseList(row.headings_json),
        passages: [],
      };
      candidates.set(row.document_id, candidate);
    }
    return candidate;
  };
  catalog.results.forEach(candidateOf);
  for (const row of chunks.results) {
    candidateOf(row).passages.push({ heading: row.heading, content: row.content });
  }
  const top = rankDocuments([...candidates.values()], terms).slice(0, SEARCH_RESULT_LIMIT);

  // A title or heading hit with no matching passage shows the section its heading names, else the first one.
  const titleOnly = top.filter((entry) => entry.passage === null).map((entry) => entry.candidate.documentId);
  const opening = new Map<string, SearchPassage[]>();
  if (titleOnly.length > 0) {
    // The predicate again, so no statement here reads a chunk without it.
    const rows = await db
      .prepare(
        `SELECT k1.document_id, k1.heading, k1.content FROM chunks k1
         JOIN document_catalog c ON c.document_id = k1.document_id AND c.generation_id = k1.generation_id
         WHERE k1.document_id IN (${titleOnly.map(() => "?").join(",")}) AND ${readable.sql}
           AND ((${coverage("k1.heading")}) > 0
                OR k1.chunk_index = (SELECT MIN(k2.chunk_index) FROM chunks k2
                                     WHERE k2.generation_id = k1.generation_id AND k2.document_id = k1.document_id))
         ORDER BY k1.document_id, k1.chunk_index`,
      )
      .bind(...titleOnly, ...readable.params, ...terms)
      .all<{ document_id: string; heading: string; content: string }>();
    for (const row of rows.results) {
      const list = opening.get(row.document_id) ?? [];
      list.push({ heading: row.heading, content: row.content });
      opening.set(row.document_id, list);
    }
  }

  const documents = top.map(({ candidate, passage }) => {
    const shown =
      passage ??
      (() => {
        const list = opening.get(candidate.documentId) ?? [];
        return list.find((item) => matchedTerms(item.heading, terms, "prefix").size > 0) ?? list[0] ?? null;
      })();
    return {
      id: candidate.documentId,
      title: candidate.title,
      department: candidate.department,
      titleMatches: findMatches(candidate.title, terms, "stem"),
      section: shown ? sectionOf(shown.heading, candidate.title) : null,
      snippet: shown ? snippetAround(withoutMarks(shown.content, { citations: false }), terms, "stem") : null,
      passage: shown ? { text: shown.content, matches: findMatches(shown.content, terms, "stem") } : null,
    };
  });
  return { documents, unmatched: unmatchedWords([...candidates.values()], suspects) };
}

/** `column` holds `json_each` value `w` as plain text: how a heading is checked for a word without another match. */
const holdsWord = (column: string) => `SELECT COUNT(*) FROM json_each(?) w WHERE instr(lower(${column}), w.value) > 0`;

/**
 * For the Library's own list: every readable document whose title, headings or body hold all the words, each matched
 * as a word prefix by the same indexes Cmd+K reads. Unlike `searchDocuments` there is no result cap, so the
 * department filter and counts see every match.
 *
 * One statement, because the index also holds every stored generation: each word is matched once per index and joined
 * to the active generation's rows by id (CROSS JOIN keeps that order), the ACL predicate runs once per document, and
 * one passage comes back for each listed document, the one with the most words, then the most in its heading.
 * Nothing of an unreadable document leaves the database.
 */
export async function findDocumentsByContent(
  db: SqlExecutor,
  generationId: string,
  principal: Principal,
  terms: string[],
): Promise<LibraryMatch[]> {
  if (terms.length === 0) {
    return [];
  }
  const readable = readableDocumentPredicate(generationId, principal);
  const matches = JSON.stringify(terms.map((term) => ftsAnyPrefixQuery([term])));
  const words = JSON.stringify(terms);
  const { results } = await db
    .prepare(
      `WITH readable AS MATERIALIZED (
         SELECT c.id, c.document_id, c.title, c.department, c.headings_json FROM document_catalog c WHERE ${readable.sql}
       ),
       hits AS MATERIALIZED (
         SELECT t.key AS term, kc.document_id, kc.id AS chunk
         FROM json_each(?) t
         CROSS JOIN chunks_fts f
         CROSS JOIN chunks kc ON kc.id = f.rowid
         WHERE chunks_fts MATCH t.value AND kc.generation_id = ?
         UNION ALL
         SELECT t.key, r.document_id, NULL
         FROM json_each(?) t
         CROSS JOIN document_catalog_fts d
         CROSS JOIN readable r ON r.id = d.rowid
         WHERE document_catalog_fts MATCH t.value
       ),
       held AS MATERIALIZED (
         SELECT r.document_id, r.title, r.department, r.headings_json FROM readable r
         JOIN hits h ON h.document_id = r.document_id
         GROUP BY r.document_id HAVING COUNT(DISTINCT h.term) = ?
       ),
       best AS (
         SELECT kc.document_id, kc.heading, kc.content,
                ROW_NUMBER() OVER (
                  PARTITION BY kc.document_id
                  ORDER BY COUNT(*) DESC, (${holdsWord("kc.heading")}) DESC, kc.id
                ) AS place
         FROM hits h
         JOIN chunks kc ON kc.id = h.chunk
         WHERE kc.document_id IN (SELECT document_id FROM held)
         GROUP BY kc.id
       )
       SELECT held.document_id, held.title, held.department, held.headings_json, best.heading, best.content
       FROM held LEFT JOIN best ON best.document_id = held.document_id AND best.place = 1`,
    )
    .bind(...readable.params, matches, generationId, matches, terms.length, words)
    .all<CatalogMatchRow & { heading: string | null; content: string | null }>();
  const candidates = results.map((row) => ({
    documentId: row.document_id,
    title: row.title,
    department: row.department,
    headings: parseList(row.headings_json),
    passages: row.content === null ? [] : [{ heading: row.heading ?? "", content: row.content }],
  }));
  // Cmd+K's ordering, over the passage each document is listed with.
  return rankDocuments(candidates, terms).map(({ candidate, passage }) => {
    // Words only in the title or headings: no passage to quote, so the heading that holds one says where.
    const heading =
      passage?.heading ?? candidate.headings.find((each) => matchedTerms(each, terms, "prefix").size > 0) ?? "";
    return {
      id: candidate.documentId,
      section: sectionOf(heading, candidate.title),
      snippet: passage ? snippetAround(withoutMarks(passage.content, { citations: false }), terms, "stem") : null,
    };
  });
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/**
 * The caller's own chats that contain every word, in any order, across the title and the messages. Owner is part of
 * the WHERE, never a post-filter. A chat whose newest answer was a refusal ranks last; otherwise more words in the
 * title rank first, then the most recently updated.
 */
export async function searchChats(
  operations: OperationsDatabase,
  principalId: string,
  terms: string[],
): Promise<ChatSearchHit[]> {
  if (terms.length === 0) {
    return [];
  }
  const likes = terms.map((term) => `%${escapeLike(term)}%`);
  const like = (column: string) => `${column} LIKE ? ESCAPE '\\'`;
  const sum = (column: string) => terms.map(() => `(${like(column)})`).join(" + ");
  const rows = await operations
    .prepare(
      `SELECT cv.id AS id, cv.title AS title,
         (SELECT m.content FROM messages m
          WHERE m.conversation_id = cv.id AND (${terms.map(() => like("m.content")).join(" OR ")})
          ORDER BY (${sum("m.content")}) DESC, m.created_at, m.id LIMIT 1) AS message,
         COALESCE((SELECT a.answer_type = 'insufficient_evidence' FROM messages a
          WHERE a.conversation_id = cv.id AND a.role = 'assistant' AND a.status = 'completed'
          ORDER BY a.created_at DESC, a.id DESC LIMIT 1), 0) AS refused
       FROM conversations cv
       WHERE cv.owner_principal_id = ?
         AND ${terms
           .map(
             () =>
               `(${like("cv.title")} OR EXISTS (SELECT 1 FROM messages m2 WHERE m2.conversation_id = cv.id AND ${like("m2.content")}))`,
           )
           .join(" AND ")}
       ORDER BY refused, (${sum("cv.title")}) DESC, cv.updated_at DESC, cv.id DESC
       LIMIT ?`,
    )
    .bind(
      ...likes,
      ...likes,
      principalId,
      ...likes.flatMap((pattern) => [pattern, pattern]),
      ...likes,
      SEARCH_RESULT_LIMIT,
    )
    .all<{ id: string; title: string; message: string | null; refused: number }>();
  return rows.results.map((row) => ({
    id: row.id,
    title: row.title,
    titleMatches: findMatches(row.title, terms, "substring"),
    snippet: row.message ? snippetAround(withoutMarks(row.message, { citations: true }), terms, "substring") : null,
    ...(row.refused ? { refused: true } : {}),
  }));
}
