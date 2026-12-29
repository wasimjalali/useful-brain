import { readableCatalogRow, type Principal } from "../acl/access";
import {
  claimChecker,
  paragraphClaims,
  previousChunkPassages,
  withoutMarkers,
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
/** A list item's indent and marker: a bullet, or "1." and "1)". */
const BULLET = /^([ \t]*)[-*+][ \t]+/u;
const NUMBERED = /^([ \t]*)\d+[.)][ \t]+/u;
/** A line that starts with a capital or a figure starts something new: a PDF, scan or CSV has one item per line. */
const NEW_LINE = /\n(?=[ \t]*[\p{Lu}\p{N}])/gu;
/** Stand in the gap between two words: a list opens here, or a line starts here without a blank one before it. */
const OPENS = "\u0001";
const LINE = "\u0002";
/** A footnote mark that has a note, as one private-use character per note's text. */
const NOTE = /[\u{F0000}-\u{FFFFD}]/gu;
const DEFINITION = /^[ \t]*(?:\[\^([^[\]\n]+)\]:|\[(\d{1,2})\]:?(?=[ \t])|([⁰¹²³⁴-⁹]+)(?=[ \t]))[ \t]*(.*)$/gmu;
// A superscript figure is a mark after a word or punctuation; "m²" keeps its own.
const MARK = /\[\^([^[\]\n]+)\]|\[(\d{1,2})\]|(?<=\p{L}{3}|[.,;:!?)])([⁰¹²³⁴-⁹]+)/gu;

/** Gives a note's text its character, the same one in every version. */
type Notes = (text: string) => string;

const noteCharacters = (): Notes => {
  const known = new Map<string, string>();
  return (text) => {
    const key = text.toLowerCase().match(WORD)?.join(" ") ?? "";
    const character = known.get(key) ?? String.fromCodePoint(0xf0000 + known.size);
    known.set(key, character);
    return character;
  };
};

/**
 * The text without what only formats it: footnote marks, links (their words stay) and line break tags. With `notes`,
 * a mark the text has a note for stays, as that note's character.
 */
function unformatted(source: string, notes?: Notes): string {
  // A linked number that points within the page is a footnote mark.
  let text = source.replace(/\[\d{1,2}\]\(#[^()\n]*\)/gu, "");
  const defined = new Map<string, string>();
  if (notes) {
    for (const match of text.matchAll(DEFINITION)) {
      defined.set(match[1] ?? match[2] ?? match[3], notes(match[4]));
    }
  }
  text = text
    .replace(DEFINITION, "$4")
    .replace(/!?\[([^[\]\n]*)\]\((?:[^()\n]|\([^()\n]*\))*\)/gu, "$1")
    .replace(MARK, (mark, caret?: string, bracket?: string, raised?: string) => {
      const note = defined.get(caret ?? bracket ?? raised ?? "");
      // Citation labels are left for `withoutMarkers`, which takes a run's commas with them.
      return note ?? (bracket ? mark : "");
    });
  return withoutMarkers(text)
    .replace(/<br[ \t]*\/?>/giu, " ")
    .replace(/<\/?a(?:[ \t][^<>\n]*)?>/giu, "");
}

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

/**
 * A text as the grounding check compares it (its words, one space apart), and a copy of the same length that keeps
 * what stood between them: "." where a sentence ends, "|" where a block or cell does, "/" at a bare line break, "+"
 * where a list opens, "," inside a number (1,000 or 10.5), else a space. `notes`: each footnote mark, and where.
 */
type Reading = { words: string; marks: string; notes: Array<[number, string]> };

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
  const notes: Reading["notes"] = [];
  let length = 0;
  let end = 0;
  const gapNotes = (gap: string) => {
    for (const [note] of gap.matchAll(NOTE)) notes.push([length, note]);
  };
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
    // A mark before the first word stands after nothing.
    if (parts.length > 0) gapNotes(gap);
    parts.push(parts.length === 0 ? cut(/^\d/u.test(match[0])) : mark, match[0]);
    length += 1 + match[0].length;
    end = match.index + match[0].length;
  }
  const rest = source.slice(end);
  gapNotes(rest);
  parts.push(/[.!?]/u.test(rest) ? "." : cut(/\d/u.test(source[end - 1] ?? "")));
  const marks = parts.join("");
  return { marks, notes, words: marks.replace(/[,.|/+]/gu, " ") };
}

/** One place a sentence stands: whether it starts and stops there as the text does, how it ends and its footnotes. */
type Place = { starts: boolean; stops: boolean; after: string; notes: string[] };

/** Every place a sentence stands in a text. Part of a longer number isn't one: "1,000" doesn't hold "1". */
function placesOf(sentence: string, { words, marks, notes }: Reading): Place[] {
  const places: Place[] = [];
  const wanted = ` ${sentence} `;
  for (let at = words.indexOf(wanted); at >= 0; at = words.indexOf(wanted, at + 1)) {
    const before = marks[at];
    const end = at + wanted.length - 1;
    const after = marks[end];
    if (before !== "," && after !== ",") {
      places.push({
        starts: before !== " ",
        stops: after !== " ",
        after,
        notes: notes.filter(([position]) => position > at && position <= end).map(([, note]) => note),
      });
    }
  }
  return places;
}

/**
 * Whether a sentence that stood in `then` still stands in `now`. Where it was a whole sentence it must be one still: in
 * "You may carry over 5 days only with approval", "You may carry over 5 days" isn't. A part quoted from a longer
 * sentence only has to be there.
 *
 * A list newly under it, or a footnote it didn't have, may set a condition. So may a new line where its full stop was.
 * `certain`: `then` is the cited text itself. A passage may be cut above a list or a note, so it proves neither.
 */
function stillStands(then: Place[], now: Place[], certain: boolean): boolean {
  const best = then.reduce((a, b) => (Number(b.starts) * 2 + Number(b.stops) > Number(a.starts) * 2 + Number(a.stops) ? b : a));
  const listed = !certain || then.some((place) => place.after === "+");
  const unstopped = then.some((place) => place.after !== ".");
  const noted = new Set(then.flatMap((place) => place.notes));
  return now.some(
    (place) =>
      (place.starts || !best.starts) &&
      (place.stops || !best.stops) &&
      (listed || place.after !== "+") &&
      (unstopped || place.after !== "/") &&
      (!certain || place.notes.every((note) => noted.has(note))),
  );
}

/** A document's full text in one generation, read once and only when it's needed. */
class FullText {
  private readonly readings = new Map<boolean, Reading>();
  private tables: ((claim: Claim) => boolean) | undefined;
  constructor(private readonly body: string) {}
  places(sentence: string, listed: boolean): Place[] {
    const reading = this.readings.get(listed) ?? read(this.body, true, listed);
    this.readings.set(listed, reading);
    return placesOf(sentence, reading);
  }
  holdsTable(claim: Claim): boolean {
    this.tables ??= claimChecker([this.body.replace(NOTE, "")]);
    return this.tables(claim);
  }
  /** The footnotes its table rows point at. */
  tableNotes(): string[] {
    return this.body
      .split("\n")
      .filter((line) => line.includes("|"))
      .flatMap((line) => line.match(NOTE) ?? []);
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
  // One JSON parameter, however long the chat. A document whose text is the same in every version cited never leaves D1,
  // and a text that several versions share leaves it once.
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
       SELECT b.document_id, json_group_array(b.generation_id) AS generation_ids,
         MAX(b.generation_id = l.generation_id) AS is_live, b.body
       FROM live l JOIN document_bodies b ON b.document_id = l.document_id
       WHERE b.generation_id = l.generation_id
          OR b.generation_id IN (SELECT id FROM cited g WHERE g.document_id = l.document_id)
       GROUP BY b.document_id, b.body`,
    )
    .bind(JSON.stringify([...cited.values()]), ...readable.params)
    .all<{ document_id: string; generation_ids: string; is_live: number; body: string }>();
  const notes = noteCharacters();
  const versions = new Map<string, FullText>();
  const live = new Map<string, FullText>();
  for (const row of bodies) {
    const text = new FullText(unformatted(row.body, notes));
    for (const generationId of JSON.parse(row.generation_ids) as string[]) {
      versions.set(`${generationId}|${row.document_id}`, text);
    }
    if (row.is_live) {
      live.set(row.document_id, text);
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
        if (taken.length === 0) {
          return false;
        }
        const texts = taken.flatMap((row) => [unformatted(row.section), row.text]);
        const inTables = claimChecker(texts, previousChunkPassages(taken, passages));
        // One answer reads one generation.
        const version = versions.get(`${taken[0].generation_id}|${documentId}`);
        // The answer quotes its source's formatting too, so it's read the same way.
        const quoted = unformatted(paragraph.text);
        const changes = (claims: Claim[], listed: boolean) => {
          const readings = texts.map((text) => read(text, false, listed));
          let unfound = false;
          const changedClaim = claims.some((claim) => {
            if (claim.kind === "table") {
              const noted = new Set(version?.tableNotes());
              return (
                inTables(claim) &&
                (!now.holdsTable(claim) || (version !== undefined && now.tableNotes().some((note) => !noted.has(note))))
              );
            }
            if (!readings.some(({ words }) => words.includes(` ${claim.text} `))) {
              unfound = true;
              return false;
            }
            const then = version
              ? version.places(claim.text, listed)
              : readings.flatMap((reading) => placesOf(claim.text, reading));
            return then.length > 0 && !stillStands(then, now.places(claim.text, listed), version !== undefined);
          });
          return { changedClaim, unfound };
        };
        const { changedClaim, unfound } = changes(paragraphClaims(withoutListMarkers(quoted)), true);
        // A quote that isn't there without its markers may hold a figure taken for one: compare with them kept.
        return changedClaim || (unfound && changes(paragraphClaims(quoted), false).changedClaim);
      }),
    );
    if (documents.length > 0) {
      changed.set(id, documents.map(([documentId]) => documentId));
    }
  }
  return changed;
}
