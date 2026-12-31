/**
 * What a person's own file says about their question (decision 0028). It's shown beside the company's answer, never in
 * it: file words never join the evidence ledger, so no company check, label or sum can use them.
 */
import type { StructuredGroundedAnswer } from "./contract";
import { indexAt, readFileText, type FileText, type Range } from "./file-text";

export const MAX_FILE_QUOTES = 6;
/** Longer than any sentence worth showing. A cut at the start or the end is marked with an ellipsis. */
export const MAX_FILE_QUOTE_CHARS = 1_200;
/** What leads into a paragraph from further up than this would bury the sentence, as a letter's "Dear Ms. Jones:" does. */
const MAX_PARAGRAPH_LEAD_CHARS = 400;

/**
 * What's stored of the company's side when only the file has something. The page says it in a refusal's own words. These
 * are ones a refusal check already knows, since later turns read them as history.
 */
export const NO_COMPANY_DOCUMENT_TEXT = "I can't find any information about this in the company documents you can read.";
/** The same when the question was about one document, the only one searched. It isn't named: its title can change, and access to it can end. */
export const NO_ASKED_DOCUMENT_TEXT = "I can't find any information about this in the document you asked about.";

const WORDS = /[\p{L}\p{N}_]+/gu;
/** The same with hyphenated words as one, so "agree-" at a line's end and "ment" on the next are "agreement". */
const JOINED_WORDS = /[\p{L}\p{N}_]+(?:[-\u2010\u2011\u00ad]\s?(?=\p{L})[\p{L}\p{N}_]+)*/gu;
const HYPHENS = /[-\u2010\u2011\u00ad]\s?/gu;

type Word = Range & { word: string };
/** Where words stand in the file. `before` and `after`: where the word before them ends and the one after starts. */
type Place = Range & { before: number; after: number };
/**
 * What has to be shown of a quote. With room left, a piece of a long sentence is shown with more of it, from `low` up to
 * `high`. `lead`: where it would start with all that leads into it.
 */
type Quote = Range & { low: number; high: number; lead: number; rank: number };

const wordsOf = (text: string, pattern: RegExp): Word[] =>
  [...text.matchAll(pattern)].map((match) => ({
    word: match[0].replace(HYPHENS, "").toLowerCase(),
    start: match.index,
    end: match.index + match[0].length,
  }));

/** Words that stand in more places than this mean none of them, and a file made to be slow isn't searched any further. */
const MAX_PLACES = 200;

/** The places the words stand in the file, one after another, whatever signs are between them. None when there are too many. */
function placesOf(words: Word[], file: Word[], end: number): Place[] {
  const places: Place[] = [];
  for (let at = 0; words.length > 0 && at + words.length <= file.length; at += 1) {
    if (!words.every(({ word }, offset) => file[at + offset].word === word)) continue;
    if (places.length === MAX_PLACES) return [];
    const last = at + words.length - 1;
    places.push({ start: file[at].start, end: file[last].end, before: file[at - 1]?.end ?? 0, after: file[last + 1]?.start ?? end });
  }
  return places;
}

/** Longest word a cut goes around. In a longer one it goes through. */
const WORD_REACH = 40;

/** With the signs that touch the words: a cut there would lose the minus of "-$1,200". */
function withSigns(flat: string, { start, end }: Range, within: Range): Range {
  let [from, to] = [start, end];
  while (from > within.start && start - from < WORD_REACH && !/\s/u.test(flat[from - 1])) from -= 1;
  while (to < within.end && to - end < WORD_REACH && !/\s/u.test(flat[to])) to += 1;
  return { start: from, end: to };
}

/** The last place up to `to` where a cut splits no word, or `to` itself. */
function cutBefore(flat: string, to: number, from: number): number {
  for (let at = to; at > from && to - at <= WORD_REACH; at -= 1) if (/\s/u.test(flat[at])) return at;
  return /[\udc00-\udfff]/.test(flat[to]) ? to - 1 : to;
}

/** The first place from `from` where a cut splits no word, or `from` itself. */
function cutAfter(flat: string, from: number, to: number): number {
  for (let at = from; at < to && at - from <= WORD_REACH; at += 1) if (/\s/u.test(flat[at])) return at + 1;
  return /[\udc00-\udfff]/.test(flat[from]) ? from + 1 : from;
}

/**
 * The sentences, item or rows around the words, from the line that leads into them. When that doesn't fit, from the
 * nearest such line, then the item alone, and when a sentence alone doesn't, the words. Several only when the words themselves are too long for one.
 */
function quotesAt({ flat, segments }: FileText, place: Place, rank: number): Quote[] {
  const { start: low, item, lead, near, isListed } = segments[indexAt(segments, place.start)];
  const high = segments[indexAt(segments, place.end - 1)].end;
  const isNear = (start: number) => high - start <= MAX_FILE_QUOTE_CHARS && (isListed || low - start <= MAX_PARAGRAPH_LEAD_CHARS);
  const whole = [lead, near, item, low].find(isNear);
  if (whole !== undefined) return [{ start: whole, end: high, low: whole, high, lead, rank }];
  const words = withSigns(flat, place, { start: low, end: high });
  const parts: Quote[] = [];
  for (let start = words.start; start < words.end; start = parts.at(-1)!.end) {
    const end = words.end - start <= MAX_FILE_QUOTE_CHARS ? words.end : cutBefore(flat, start + MAX_FILE_QUOTE_CHARS, start);
    parts.push({ start, end, low, high, lead, rank });
  }
  return parts;
}

/** The one unbroken stretch of the file that's shown for a quote. */
function stretchOf(flat: string, { start, end, low, high }: Quote): Range {
  if (high - low <= MAX_FILE_QUOTE_CHARS) return { start: low, end: high };
  const spare = MAX_FILE_QUOTE_CHARS - (end - start);
  const to = Math.min(high, end + (spare >> 1) + Math.max(0, (spare >> 1) - (start - low)));
  const from = Math.max(low, to - MAX_FILE_QUOTE_CHARS);
  return {
    start: from === low ? low : Math.min(start, cutAfter(flat, from, start)),
    end: to === high ? high : Math.max(end, cutBefore(flat, to, end)),
  };
}

/** The file's own words and signs, with wrapped lines joined. An ellipsis stands for a lead-in that's missing too. */
function shown(flat: string, quote: Quote): string {
  const { start, end } = stretchOf(flat, quote);
  return `${start > quote.lead ? "…" : ""}${flat.slice(start, end).trim()}${end < quote.high ? "…" : ""}`;
}

/** Whether the words are all there is between a sentence's, item's, row's or line's start and end. */
function fills(file: FileText, place: Place): boolean {
  const { segments, lines } = file;
  const [first, last] = [segments[indexAt(segments, place.start)], segments[indexAt(segments, place.end - 1)]];
  if (place.before <= first.body && place.after >= last.end) return true;
  return place.before <= lines[indexAt(lines, place.start)].start && place.after >= lines[indexAt(lines, place.end - 1)].end;
}

/** What to show for the one place a quote means: nothing when nothing tells which of several was meant. */
function meantBy(file: FileText, places: Place[], isOneWord: boolean, rank: number): Quote[] {
  const whole = places.filter((place) => fills(file, place));
  let found: { quotes: Quote[]; says: string } | null = null;
  // One word inside a line says which line was meant only when it stands in the file once.
  const isClear = !isOneWord || new Set(places.map(({ start }) => start)).size === 1;
  // A whole sentence or line wins over the same words inside another.
  for (const place of whole.length > 0 || !isClear ? whole : places) {
    const quotes = quotesAt(file, place, rank);
    // The same item under two lines that are too far up to show can still mean two things.
    const missing = quotes[0].low > quotes[0].lead ? quotes[0].lead : "";
    const says = [missing, ...quotes.map((quote) => shown(file.flat, quote))].join("\n");
    if (found && found.says !== says) return [];
    found ??= { quotes, says };
  }
  return found?.quotes ?? [];
}

/** Two quotes whose stretches touch are one, as long as all that has to be shown of both fits. */
function joined(flat: string, a: Quote, b: Quote): Quote | null {
  const [start, end] = [Math.min(a.start, b.start), Math.max(a.end, b.end)];
  const both = { start, end, low: Math.min(a.low, b.low), high: Math.max(a.high, b.high), lead: Math.min(a.lead, b.lead), rank: Math.min(a.rank, b.rank) };
  const touch = stretchOf(flat, b).start <= stretchOf(flat, a).end + 1;
  return touch && end - start <= MAX_FILE_QUOTE_CHARS ? both : null;
}

/**
 * The model's quotes as the file itself writes them, in the file's order. Only words that stand in the file one after
 * another count, and what's shown is the file's whole sentence, list item or row around them, as one unbroken stretch: a
 * piece could leave out the "not" before it, and the model's copy could lose a sign. Words that stand in several places that say different
 * things are left out, since nothing tells which was meant.
 */
export function quotesFromFile(text: string, wanted: string[]): string[] {
  const file = readFileText(text);
  const { flat } = file;
  const byPattern = [WORDS, JOINED_WORDS].map((pattern) => ({ pattern, words: wordsOf(flat, pattern) }));
  const found = wanted.slice(0, MAX_FILE_QUOTES).flatMap((quote, rank) => {
    const places = byPattern.flatMap(({ pattern, words }) => placesOf(wordsOf(quote, pattern), words, flat.length));
    return meantBy(file, places, wordsOf(quote, WORDS).length < 2, rank);
  });
  const quotes: Quote[] = [];
  for (const quote of found.sort((a, b) => a.start - b.start || a.end - b.end)) {
    const both = quotes.length > 0 ? joined(flat, quotes.at(-1)!, quote) : null;
    if (both) quotes[quotes.length - 1] = both;
    else quotes.push(quote);
  }
  // The model puts the most useful first, so when long quotes need more than their share, the least useful go.
  const kept = new Set([...quotes].sort((a, b) => a.rank - b.rank).slice(0, MAX_FILE_QUOTES));
  return [...new Set(quotes.filter((quote) => kept.has(quote)).map((quote) => shown(flat, quote)))];
}

/**
 * The company's side of an answer that also quotes a file. With nothing on it, it's a refusal like any other, for the
 * person and for admins, that says it speaks of the documents alone. `oneDocument`: the question was about one document,
 * so that says nothing about the others.
 */
export function besideFileQuotes(company: StructuredGroundedAnswer, quotes: string[], oneDocument = false): StructuredGroundedAnswer {
  return company.answerType === "insufficient_evidence" && quotes.length > 0
    ? { ...company, paragraphs: [{ text: oneDocument ? NO_ASKED_DOCUMENT_TEXT : NO_COMPANY_DOCUMENT_TEXT, citations: [] }] }
    : company;
}
