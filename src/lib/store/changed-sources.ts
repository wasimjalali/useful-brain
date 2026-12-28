import { readableCatalogRow, type Principal } from "../acl/access";
import {
  claimChecker,
  paragraphClaims,
  previousChunkPassages,
  type Claim,
  type GroundedAnswerParagraph,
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

const WORD = /[\p{L}\p{N}_]+/gu;
/** Lines that stand alone: a heading, or a table row. */
const OWN_LINE = /^(?:[ \t]*#{1,6}[ \t].*|.*\|.*)$/gmu;
const LIST_MARKER = /^[ \t]*(?:[-*+]|\d+[.)])[ \t]/gmu;
/** Between two words: a sentence's end, a blank line or a table cell's edge. */
const STOP = /[.!?]\S*\s|\n\s*\n|\|/u;

/**
 * A text as the grounding check compares it (its words, one space apart), and a copy of the same length that keeps
 * what stood between them: "|" where a sentence, line or cell ends, "," inside a number (1,000 or 10.5), else a space.
 */
type Reading = { words: string; marks: string };

/**
 * `whole`: a document's full text. A passage may be cut anywhere, even inside a number, so where it starts proves
 * nothing, and where it stops only does after a sentence's end.
 */
function read(text: string, whole: boolean): Reading {
  const source = text.toLowerCase().replace(OWN_LINE, "\n\n$&\n\n").replace(LIST_MARKER, "\n\n$&\n\n");
  const cut = (digit: boolean) => (whole ? "|" : digit ? "," : " ");
  const parts: string[] = [];
  let end = 0;
  for (const match of source.matchAll(WORD)) {
    const gap = source.slice(end, match.index);
    const inNumber = /^[.,]$/u.test(gap) && /\d/u.test(source[end - 1] ?? "") && /^\d/u.test(match[0]);
    const mark = inNumber ? "," : STOP.test(gap) ? "|" : " ";
    parts.push(parts.length === 0 ? cut(/^\d/u.test(match[0])) : mark, match[0]);
    end = match.index + match[0].length;
  }
  parts.push(/[.!?]/u.test(source.slice(end)) ? "|" : cut(/\d/u.test(source[end - 1] ?? "")));
  const marks = parts.join("");
  return { marks, words: marks.replace(/[,|]/gu, " ") };
}

/** Whether a sentence starts and stops where the text does, for one place it stands. */
type Place = { starts: boolean; stops: boolean };

/** Every place a sentence stands in a text. Part of a longer number isn't one: "1,000" doesn't hold "1". */
function placesOf(sentence: string, { words, marks }: Reading): Place[] {
  const places: Place[] = [];
  const wanted = ` ${sentence} `;
  for (let at = words.indexOf(wanted); at >= 0; at = words.indexOf(wanted, at + 1)) {
    const before = marks[at];
    const after = marks[at + wanted.length - 1];
    if (before !== "," && after !== ",") {
      places.push({ starts: before === "|", stops: after === "|" });
    }
  }
  return places;
}

/**
 * Whether a sentence that stood in `then` still stands in `now`. Where it was a whole sentence it must be one still: in
 * "You may carry over 5 days only with approval", "You may carry over 5 days" isn't. A part quoted from a longer
 * sentence only has to be there.
 */
function stillStands(then: Place[], now: Place[]): boolean {
  const best = then.reduce((a, b) => (Number(b.starts) * 2 + Number(b.stops) > Number(a.starts) * 2 + Number(a.stops) ? b : a));
  return now.some((place) => (place.starts || !best.starts) && (place.stops || !best.stops));
}

/** A document's full text in one generation, read once and only when it's needed. */
class FullText {
  private reading: Reading | undefined;
  private tables: ((claim: Claim) => boolean) | undefined;
  constructor(private readonly body: string) {}
  places(sentence: string): Place[] {
    this.reading ??= read(this.body, true);
    return placesOf(sentence, this.reading);
  }
  holdsTable(claim: Claim): boolean {
    this.tables ??= claimChecker([this.body]);
    return this.tables(claim);
  }
}

/**
 * For each stored answer, by its id, the documents it cites that no longer state what it took from them. Answers quote
 * their sources word for word, so each sentence and table row is looked for in the live text: a re-index, a new name
 * or an edit elsewhere in the document changes nothing here.
 *
 * The cited version's own text says where a quoted sentence started and stopped, which a passage cut from it can't.
 * Without that text, the passage is all there is to go by.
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
  // One JSON parameter, however long the chat. A document whose text is the same in every version cited never leaves D1.
  const { results: bodies } = await corpus
    .prepare(
      `WITH cited AS (
         SELECT json_extract(value, '$[0]') AS id, json_extract(value, '$[1]') AS document_id FROM json_each(?)
       ), live AS (
         SELECT c.document_id, c.generation_id FROM (SELECT DISTINCT document_id FROM cited) d
         JOIN corpus_state s ON s.singleton = 1
         JOIN document_catalog c ON c.document_id = d.document_id AND c.generation_id = s.active_generation_id
         WHERE EXISTS (SELECT 1 FROM cited g WHERE g.document_id = c.document_id AND NOT ${stillLive("c", "g")})
           AND ${readable.sql}
       )
       SELECT b.document_id, b.generation_id, b.generation_id = l.generation_id AS is_live, b.body
       FROM live l JOIN document_bodies b ON b.document_id = l.document_id
       WHERE b.generation_id = l.generation_id
          OR b.generation_id IN (SELECT id FROM cited g WHERE g.document_id = l.document_id)`,
    )
    .bind(JSON.stringify([...cited.values()]), ...readable.params)
    .all<{ document_id: string; generation_id: string; is_live: number; body: string }>();
  const versions = new Map<string, FullText>();
  const live = new Map<string, FullText>();
  for (const row of bodies) {
    const text = new FullText(row.body);
    versions.set(`${row.generation_id}|${row.document_id}`, text);
    if (row.is_live) {
      live.set(row.document_id, text);
    }
  }

  const changed = new Map<string, string[]>();
  for (const { id, paragraphs, evidence } of answers) {
    const passages = evidence.map((row) => ({ ...row, chunkId: row.chunk_id, documentId: row.document_id }));
    const documents = [...live].filter(([documentId, now]) =>
      paragraphs.some((paragraph) => {
        const taken = passages.filter(
          (row) => row.documentId === documentId && paragraph.citations.includes(row.citation_label),
        );
        if (taken.length === 0) {
          return false;
        }
        const texts = taken.flatMap((row) => [row.section, row.text]);
        const inTables = claimChecker(texts, previousChunkPassages(taken, passages));
        const readings = texts.map((text) => read(text, false));
        return paragraphClaims(paragraph.text).some((claim) => {
          if (claim.kind === "table") {
            return inTables(claim) && !now.holdsTable(claim);
          }
          if (!readings.some(({ words }) => words.includes(` ${claim.text} `))) {
            return false;
          }
          // One answer reads one generation.
          const version = versions.get(`${taken[0].generation_id}|${documentId}`);
          const then = version
            ? version.places(claim.text)
            : readings.flatMap((reading) => placesOf(claim.text, reading));
          return then.length > 0 && !stillStands(then, now.places(claim.text));
        });
      }),
    );
    if (documents.length > 0) {
      changed.set(id, documents.map(([documentId]) => documentId));
    }
  }
  return changed;
}
