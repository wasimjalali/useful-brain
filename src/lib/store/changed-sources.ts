import { readableCatalogRow, type Principal } from "../acl/access";
import {
  cellKey,
  claimChecker,
  normalizeSupportText,
  paragraphClaims,
  previousChunkPassages,
  quotesFlatTable,
  stillHoldsFlatTable,
  type Claim,
  type GroundedAnswerParagraph,
} from "../answer/contract";
import { NO_HEADING, splitSections } from "../ingest/chunker";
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
/** A list item's indent and marker: a bullet, or "1." and "1)". Four digits are a year. */
const BULLET = /^([ \t]*)[-*+][ \t]+/u;
const NUMBERED = /^([ \t]*)\d{1,3}[.)][ \t]+/u;
/** A line that starts with a capital or a figure starts something new: a PDF, scan or CSV has one item per line. Emphasis may come first. */
const NEW_LINE = /\n(?=[ \t*_]*[\p{Lu}\p{N}])/gu;
/** Stand in the gap between two words: a list opens here, or a line starts here without a blank one before it. */
const OPENS = "\u0001";
const LINE = "\u0002";
/** The text without what only formats it: links (their words stay) and line break tags. */
const unformatted = (text: string) =>
  text
    .replace(/!?\[([^[\]\n]*)\]\((?:[^()\s]|\([^()\s]*\))*(?:[ \t]+"[^"\n]*")?\)/gu, "$1")
    .replace(/<br[ \t]*\/?>/giu, " ")
    .replace(/<\/?a(?:[ \t][^<>\n]*)?>/giu, "");

/**
 * Each line with its list marker taken off, and the marker's indent. A number only marks an item where one can start:
 * after a blank line, another item, a heading or a finished sentence. Elsewhere it may be a figure that opens a line.
 */
function listLines(text: string): Array<{ line: string; indent: number | null }> {
  let canNumber = true;
  return text.split("\n").map((line) => {
    const item = BULLET.exec(line) ?? (canNumber ? NUMBERED.exec(line) : null);
    canNumber = item !== null || /^[ \t]*(?:#.*)?$|[.:;!?][ \t]*$/u.test(line);
    return item ? { line: line.slice(item[0].length), indent: item[1].length } : { line, indent: null };
  });
}

const withoutListMarkers = (text: string) =>
  listLines(text)
    .map(({ line }) => line)
    .join("\n");

/** The text with each list item as its own block and no marker. A list that opens, or nests under an item, is marked. */
function listBlocks(text: string): string {
  let open: number | null = null;
  let blank = true;
  return listLines(text)
    .map(({ line, indent }) => {
      if (indent === null) {
        // An unindented line ends the list only after a blank one, or as a heading or table row: else it's a wrap.
        if (/^\S/u.test(line) && (blank || /^#|\|/u.test(line))) open = null;
        blank = line.trim() === "";
        return line;
      }
      const opens = open === null || indent > open;
      open = indent;
      blank = false;
      return `\n\n${opens ? OPENS : ""}${line}`;
    })
    .join("\n");
}

/** A line that opens with a short name and a colon: "Impact: Critical." */
const LABELLED = /^[^:.!?|#]*\p{L}[^:.!?|#]*:\s/u;
/** The longest such sentence that Brightwell repeats under several headings of one document has 7 words. */
const SHORT_FACT_WORDS = 8;

/**
 * The text cut before each line that opens with a label, so that facts without a full stop aren't read as one sentence.
 * Such a line starts with a capital or a figure: a small letter is a sentence that wrapped.
 */
function labelledBlocks(text: string): string[] {
  const blocks: string[] = [];
  for (const line of text.split("\n")) {
    if (blocks.length === 0 || (/^[\s*_]*[\p{Lu}\p{N}]/u.test(line) && LABELLED.test(cellKey(line)))) {
      blocks.push(line);
    } else {
      blocks[blocks.length - 1] += `\n${line}`;
    }
  }
  return blocks;
}

const claimsOf = (text: string) => labelledBlocks(text).flatMap(paragraphClaims);

/**
 * The claims that are a short "Label: value" sentence at the start of a line. Its heading says what it's about, and
 * other sections often hold the same words, so it only counts as found in the section it was cited from.
 */
function shortFacts(text: string): Set<string> {
  const openings = labelledBlocks(text)
    .filter((block) => LABELLED.test(cellKey(block)))
    .flatMap((block) => paragraphClaims(block).slice(0, 1));
  return new Set(
    openings.flatMap((claim) =>
      claim.kind === "sentence" && claim.text.split(" ").length <= SHORT_FACT_WORDS ? [claim.text] : [],
    ),
  );
}

/**
 * A text as the grounding check compares it (its words, one space apart), and a copy of the same length that keeps
 * what stood between them: "." where a sentence ends, "|" where a block or cell does, "/" at a bare line break, "+"
 * where a list opens, "," inside a number (1,000 or 10.5), else a space.
 */
type Reading = { words: string; marks: string };

/**
 * `whole`: a document's full text. A passage may be cut anywhere, even inside a number, so where it starts proves
 * nothing, and where it stops only does after a sentence's end. `listed`: list items read without their markers, so a
 * renumbered list reads the same.
 */
function read(text: string, whole: boolean, listed: boolean): Reading {
  const source = (listed ? listBlocks(text) : text)
    .replace(NEW_LINE, `\n${LINE}`)
    .toLowerCase()
    .replace(OWN_LINE, "\n\n$&\n\n");
  const cut = (digit: boolean) => (whole ? "|" : digit ? "," : " ");
  const parts: string[] = [];
  let end = 0;
  for (const match of source.matchAll(WORD)) {
    const gap = source.slice(end, match.index);
    const inNumber = /^[.,]$/u.test(gap) && /\d/u.test(source[end - 1] ?? "") && /^\d/u.test(match[0]);
    const mark = inNumber
      ? ","
      : gap.includes(OPENS)
        ? "+"
        : /[.!?]\S*\s/u.test(gap)
          ? "."
          : /\n\s*\n|\|/u.test(gap)
            ? "|"
            : gap.includes(LINE)
              ? "/"
              : " ";
    parts.push(parts.length === 0 ? cut(/^\d/u.test(match[0])) : mark, match[0]);
    end = match.index + match[0].length;
  }
  parts.push(/[.!?]/u.test(source.slice(end)) ? "." : cut(/\d/u.test(source[end - 1] ?? "")));
  const marks = parts.join("");
  return { marks, words: marks.replace(/[,.|/+]/gu, " ") };
}

/** One place a sentence stands: whether it starts and stops there as the text does, and what stands beside it. */
type Place = { starts: boolean; stops: boolean; before: string; after: string };

/** Every place a sentence stands in a text. Part of a longer number isn't one: "1,000" doesn't hold "1". */
function placesOf(sentence: string, { words, marks }: Reading): Place[] {
  const places: Place[] = [];
  const wanted = ` ${sentence} `;
  for (let at = words.indexOf(wanted); at >= 0; at = words.indexOf(wanted, at + 1)) {
    const before = marks[at];
    const after = marks[at + wanted.length - 1];
    if (before !== "," && after !== ",") {
      places.push({ starts: before !== " ", stops: after !== " ", before, after });
    }
  }
  return places;
}

/**
 * Whether a sentence that stood in `then` still stands in `now`. Where it was a whole sentence it must be one still: in
 * "You may carry over 5 days only with approval", "You may carry over 5 days" isn't. A part quoted from a longer
 * sentence only has to be there.
 *
 * A list newly under it may set a condition. So may a line right above or below it, where none was before.
 */
function stillStands(then: Place[], now: Place[]): boolean {
  const best = then.reduce((a, b) => (Number(b.starts) * 2 + Number(b.stops) > Number(a.starts) * 2 + Number(a.stops) ? b : a));
  const listed = then.some((place) => place.after === "+");
  const lineAbove = then.some((place) => place.before === "/");
  const lineBelow = then.some((place) => place.after === "/");
  return now.some(
    (place) =>
      (place.starts || !best.starts) &&
      (place.stops || !best.stops) &&
      (listed || place.after !== "+") &&
      (lineAbove || !best.starts || place.before !== "/") &&
      (lineBelow || !best.stops || place.after !== "/"),
  );
}

/** A document's full text in one generation, read once and only when it's needed. */
class FullText {
  private readonly readings = new Map<boolean, Reading>();
  private tables: ((claim: Claim) => boolean) | undefined;
  private sections: Map<string, FullText> | undefined;
  constructor(private readonly body: string) {}
  places(sentence: string, listed: boolean): Place[] {
    const reading = this.readings.get(listed) ?? read(this.body, true, listed);
    this.readings.set(listed, reading);
    return placesOf(sentence, reading);
  }
  holdsFlatTable(lines: string): boolean {
    return stillHoldsFlatTable(lines, this.body);
  }
  holdsTable(claim: Claim): boolean {
    this.tables ??= claimChecker([this.body]);
    return this.tables(claim);
  }
  /** The section under this heading, or every one where several share it. Text under no heading has the whole document. */
  section(heading: string): FullText | undefined {
    if (heading === NO_HEADING) return this;
    if (!this.sections) {
      const texts = new Map<string, string>();
      for (const [name, text] of splitSections(this.body)) {
        const key = normalizeSupportText(name);
        texts.set(key, `${texts.get(key) ?? ""}# ${name}\n\n${text}\n\n`);
      }
      this.sections = new Map([...texts].map(([key, text]) => [key, new FullText(text)]));
    }
    return this.sections.get(normalizeSupportText(heading));
  }
}

/**
 * SQL that's true when a cited generation read the same file as `current`, a catalog row of the live one: the same
 * version, or the same bytes under another name or in another folder, which a Drive version covers too. Two exports of
 * one Google Doc version may differ in bytes, so either is enough. A manual replacement records an empty version and no
 * bytes, which says nothing about its file, and a document stored before the bytes were hashed has only its version.
 */
const sameFile = (current: string, cited: string) =>
  `EXISTS (
     SELECT 1 FROM document_catalog then_c
     WHERE then_c.document_id = ${current}.document_id AND then_c.generation_id = ${cited}.id
       AND ((json_extract(then_c.metadata, '$.source_sha') <> ''
             AND json_extract(then_c.metadata, '$.source_sha') = json_extract(${current}.metadata, '$.source_sha'))
         OR json_extract(then_c.metadata, '$.content_sha') = json_extract(${current}.metadata, '$.content_sha')))`;

/**
 * For each stored answer, by its id, the documents it cites that no longer state what it took from them. Answers quote
 * their sources word for word, so each sentence and table row is looked for in the live text: a re-index, a new name
 * or an edit elsewhere in the document changes nothing here. Nor does a file that was only read again, however the reader
 * words it this time.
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
  // One JSON parameter, however long the chat. A document whose text is the same in every version cited never leaves D1,
  // and a text that several versions share leaves it once.
  const { results: bodies } = await corpus
    .prepare(
      `WITH cited AS (
         SELECT json_extract(value, '$[0]') AS id, json_extract(value, '$[1]') AS document_id FROM json_each(?)
       ), live AS (
         SELECT c.document_id, c.generation_id,
           (SELECT json_group_array(g.id) FROM cited g WHERE g.document_id = c.document_id AND ${sameFile("c", "g")}) AS same_file
         FROM (SELECT DISTINCT document_id FROM cited) d
         JOIN corpus_state s ON s.singleton = 1
         JOIN document_catalog c ON c.document_id = d.document_id AND c.generation_id = s.active_generation_id
         WHERE EXISTS (SELECT 1 FROM cited g WHERE g.document_id = c.document_id AND NOT ${stillLive("c", "g")} AND NOT ${sameFile("c", "g")})
           AND ${readable.sql}
       )
       SELECT b.document_id, json_group_array(b.generation_id) AS generation_ids,
         MAX(b.generation_id = l.generation_id) AS is_live, l.same_file, b.body
       FROM live l JOIN document_bodies b ON b.document_id = l.document_id
       WHERE b.generation_id = l.generation_id
          OR b.generation_id IN (SELECT id FROM cited g WHERE g.document_id = l.document_id)
       GROUP BY b.document_id, b.body`,
    )
    .bind(JSON.stringify([...cited.values()]), ...readable.params)
    .all<{ document_id: string; generation_ids: string; is_live: number; same_file: string; body: string }>();
  const versions = new Map<string, FullText>();
  const live = new Map<string, FullText>();
  const readAgain = new Set<string>();
  for (const row of bodies) {
    const text = new FullText(unformatted(row.body));
    for (const generationId of JSON.parse(row.generation_ids) as string[]) {
      versions.set(`${generationId}|${row.document_id}`, text);
    }
    if (row.is_live) {
      live.set(row.document_id, text);
      for (const generationId of JSON.parse(row.same_file) as string[]) {
        readAgain.add(`${generationId}|${row.document_id}`);
      }
    }
  }

  const changed = new Map<string, string[]>();
  for (const { id, paragraphs, evidence } of answers) {
    const passages = evidence.map((row) => ({
      ...row,
      text: unformatted(row.text),
      chunkId: row.chunk_id,
      documentId: row.document_id,
    }));
    const documents = [...live].filter(([documentId, now]) =>
      paragraphs.some((paragraph) => {
        const taken = passages.filter(
          (row) => row.documentId === documentId && paragraph.citations.includes(row.citation_label),
        );
        // One answer reads one generation.
        const cites = `${taken[0]?.generation_id}|${documentId}`;
        if (taken.length === 0 || readAgain.has(cites)) {
          return false;
        }
        const texts = taken.flatMap((row) => [unformatted(row.section), row.text]);
        const inTables = claimChecker(texts, previousChunkPassages(taken, passages));
        const version = versions.get(cites);
        // The answer quotes its source's formatting too, so it's read the same way.
        const quoted = unformatted(paragraph.text);
        // A flat table's rows are looked for under their header, as a table's are: other tables can hold the same words.
        if (quotesFlatTable(quoted, taken.map((row) => row.text))) {
          return !now.holdsFlatTable(quoted);
        }
        const facts = shortFacts(withoutListMarkers(quoted));
        const changes = (claims: Claim[], listed: boolean) => {
          const readings = taken.map((row) => ({
            heading: unformatted(row.section),
            parts: [unformatted(row.section), row.text].map((text) => read(text, false, listed)),
          }));
          let unfound = false;
          const changedClaim = claims.some((claim) => {
            if (claim.kind === "table") {
              return inTables(claim) && !now.holdsTable(claim);
            }
            const holding = readings.filter(({ parts }) => parts.some(({ words }) => words.includes(` ${claim.text} `)));
            if (holding.length === 0) {
              unfound = true;
              return false;
            }
            const gone = (from: typeof holding, was: FullText | undefined, is: FullText | undefined) => {
              const then = was
                ? was.places(claim.text, listed)
                : from.flatMap(({ parts }) => parts.flatMap((part) => placesOf(claim.text, part)));
              return then.length > 0 && !stillStands(then, is?.places(claim.text, listed) ?? []);
            };
            return facts.has(claim.text)
              ? holding.some((row) => gone([row], version?.section(row.heading), now.section(row.heading)))
              : gone(holding, version, now);
          });
          return { changedClaim, unfound };
        };
        const { changedClaim, unfound } = changes(claimsOf(withoutListMarkers(quoted)), true);
        // A quote that isn't there without its markers may hold a figure taken for one: compare with them kept.
        return changedClaim || (unfound && changes(claimsOf(quoted), false).changedClaim);
      }),
    );
    if (documents.length > 0) {
      changed.set(id, documents.map(([documentId]) => documentId));
    }
  }
  return changed;
}
