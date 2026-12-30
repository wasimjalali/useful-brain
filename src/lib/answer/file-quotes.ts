/**
 * What a person's own file says about their question (decision 0028). It's shown beside the company's answer, never in
 * it: file words never join the evidence ledger, so no company check, label or sum can use them.
 */
import type { StructuredGroundedAnswer } from "./contract";

export const MAX_FILE_QUOTES = 6;
/** Longer than any sentence worth showing. What's cut ends in an ellipsis. */
export const MAX_FILE_QUOTE_CHARS = 1_200;

/**
 * Host sentence under file quotes when no company document answers. Its "missing_part" kind counts the turn as answered,
 * never as fully answered. The words are ones a refusal check already knows, since later turns read them as history.
 */
export const NO_COMPANY_DOCUMENT_TEXT = "I can't find any information about this in the company documents you can read.";

type Range = { start: number; end: number };
/** `block`: the paragraph, list item or table row it's part of. */
type Segment = Range & { block: number };

/** A line that stands alone: a list item, a heading or a table row. */
const OWN_LINE = /^\s*(?:[-*+•]\s|\d{1,3}(?:\.\d+)*[.)]\s|\([a-z\d]{1,3}\)\s|#{1,6}\s)|\|/iu;
/** The end of a sentence. Not before a small letter or a figure, so "approx. 5" stays whole. */
const SENTENCE_END = /[.!?]["'”’)\]]*(?=\s+["'“‘([]*\p{Lu})/gu;
/** "4." in front of its clause is no sentence. */
const NUMBER_ALONE = /^\s*\d{1,3}\.$/u;
const WORDS = /[\p{L}\p{N}_]+/gu;

/** The file as sentences, list items and table rows, in order. */
function segmentsOf(text: string): Segment[] {
  const blocks: Range[] = [];
  let open: Range | null = null;
  let at = 0;
  for (const line of text.split("\n")) {
    const end = at + line.length;
    if (line.trim() === "") {
      open = null;
    } else if (open === null || OWN_LINE.test(line)) {
      open = { start: at, end };
      blocks.push(open);
      // A row is its line alone. A list item can wrap.
      if (line.includes("|")) open = null;
    } else {
      open.end = end;
    }
    at = end + 1;
  }
  return blocks.flatMap(({ start, end }, block) => {
    const body = text.slice(start, end);
    const out: Segment[] = [];
    let from = 0;
    // A row's cells can hold sentences, and a piece of a row would lose its label.
    const ends = body.includes("|")
      ? []
      : [...body.matchAll(SENTENCE_END)].map((match) => match.index + match[0].length).filter((to) => !NUMBER_ALONE.test(body.slice(0, to)));
    for (const to of [...ends, body.length]) {
      out.push({ start: start + from, end: start + to, block });
      from = to;
    }
    return out;
  });
}

/** Every place the words stand in the file, one after another, whatever is between them. */
function* placesOf(words: string[], file: Array<Range & { word: string }>): Generator<Range> {
  for (let at = 0; at + words.length <= file.length; at += 1) {
    if (words.every((word, offset) => file[at + offset].word === word)) {
      yield { start: file[at].start, end: file[at + words.length - 1].end };
    }
  }
}

const wordsOf = (text: string) =>
  [...text.matchAll(WORDS)].map((match) => ({
    word: match[0].toLowerCase(),
    start: match.index,
    end: match.index + match[0].length,
  }));

/** Which segment holds this character. They lie one after another, and every word is in one. */
function segmentAt(segments: Segment[], at: number): number {
  let [low, high] = [0, segments.length - 1];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (segments[middle].end <= at) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** Whole segments as they're shown: the file's own words and signs, with wrapped lines joined and rows on lines of their own. */
function shown(text: string, segments: Segment[]): string {
  const lines: string[] = [];
  let last = -1;
  for (const { start, end, block } of segments) {
    const words = text.slice(start, end).replace(/\s+/gu, " ").trim();
    if (block === last) lines[lines.length - 1] += ` ${words}`;
    else lines.push(words);
    last = block;
  }
  const quote = lines.join("\n");
  if (quote.length <= MAX_FILE_QUOTE_CHARS) return quote;
  const cut = quote.slice(0, MAX_FILE_QUOTE_CHARS);
  return `${cut.slice(0, cut.search(/\s\S*$/u) || undefined).trimEnd()}…`;
}

/**
 * The model's quotes as the file itself writes them, in the file's order. Only words that stand in the file one after
 * another count, and what's shown is the file's whole sentence, list item or row around them: a piece could leave out
 * the "not" before it, and the model's copy could lose a sign. Words that stand in several places that say different
 * things are left out, since nothing tells which was meant.
 */
export function quotesFromFile(text: string, wanted: string[]): string[] {
  const file = wordsOf(text);
  const segments = segmentsOf(text);
  /** From which segment up to which. */
  const taken: Array<[number, number]> = [];
  for (const quote of wanted.slice(0, MAX_FILE_QUOTES)) {
    const words = wordsOf(quote).map(({ word }) => word);
    // One word alone says nothing.
    if (words.length < 2) continue;
    let found: { at: [number, number]; says: string } | null = null;
    for (const { start, end } of placesOf(words, file)) {
      const at: [number, number] = [segmentAt(segments, start), segmentAt(segments, end - 1)];
      if (found && found.at[0] === at[0] && found.at[1] === at[1]) continue;
      const says = shown(text, segments.slice(at[0], at[1] + 1));
      if (found && found.says !== says) {
        found = null;
        break;
      }
      found ??= { at, says };
    }
    if (found) taken.push(found.at);
  }
  const merged: Array<[number, number]> = [];
  for (const [from, to] of taken.sort((a, b) => a[0] - b[0])) {
    const last = merged.at(-1);
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else merged.push([from, to]);
  }
  return [...new Set(merged.map(([from, to]) => shown(text, segments.slice(from, to + 1))))];
}

/** The company's side of an answer that also quotes a file. With nothing on it, it says so instead of refusing. */
export function besideFileQuotes(company: StructuredGroundedAnswer, quotes: string[]): StructuredGroundedAnswer {
  return company.answerType === "insufficient_evidence" && quotes.length > 0
    ? { answerType: "grounded", paragraphs: [{ text: NO_COMPANY_DOCUMENT_TEXT, citations: [], kind: "missing_part" }] }
    : company;
}
