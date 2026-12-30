/**
 * What a person's own file says about their question (decision 0028). It's shown beside the company's answer, never in
 * it: file words never join the evidence ledger, so no company check, label or sum can use them.
 */
import type { StructuredGroundedAnswer } from "./contract";
import { endsInColon, indexAt, leadsInto, readFileText, type FileText, type Lead, type Range } from "./file-text";

export const MAX_FILE_QUOTES = 6;
/** Longer than any sentence worth showing, with what leads into it. A cut is marked with an ellipsis. */
export const MAX_FILE_QUOTE_CHARS = 1_200;

/**
 * Host sentence under file quotes when no company document answers. Its "missing_part" kind counts the turn as answered,
 * never as fully answered. The words are ones a refusal check already knows, since later turns read them as history.
 */
export const NO_COMPANY_DOCUMENT_TEXT = "I can't find any information about this in the company documents you can read.";

const WORDS = /[\p{L}\p{N}_]+/gu;
/** The same with hyphenated words as one, so "agree-" at a line's end and "ment" on the next are "agreement". */
const JOINED_WORDS = /[\p{L}\p{N}_]+(?:[-\u2010\u2011\u00ad]\s?(?=\p{L})[\p{L}\p{N}_]+)*/gu;
const HYPHENS = /[-\u2010\u2011\u00ad]\s?/gu;

type Word = Range & { word: string };
/** Where words stand in the file. `before` and `after`: where the word before them ends and the one after starts. */
type Place = Range & { before: number; after: number };
/** Neighbouring sentences, items or rows, by segment, and the words in them that were quoted. */
type Unit = { from: number; to: number; matches: Range[]; rank: number };

const wordsOf = (text: string, pattern: RegExp): Word[] =>
  [...text.matchAll(pattern)].map((match) => ({
    word: match[0].replace(HYPHENS, "").toLowerCase(),
    start: match.index,
    end: match.index + match[0].length,
  }));

/** Every place the words stand in the file, one after another, whatever signs are between them. */
function* placesOf(words: Word[], file: Word[], end: number): Generator<Place> {
  for (let at = 0; words.length > 0 && at + words.length <= file.length; at += 1) {
    if (words.every(({ word }, offset) => file[at + offset].word === word)) {
      const last = at + words.length - 1;
      yield { start: file[at].start, end: file[last].end, before: file[at - 1]?.end ?? 0, after: file[last + 1]?.start ?? end };
    }
  }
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

/** The parts of a long text to show, each at most `room` long. Every match is inside one, or runs on into the next. */
function windowsOf(flat: string, body: Range, matches: Range[], room: number): Range[] {
  if (body.end - body.start <= room) return [body];
  const windows: Range[] = [];
  for (const match of matches.map((one) => withSigns(flat, one, body)).sort((a, b) => a.start - b.start)) {
    const last = windows.at(-1);
    if (last && match.end - last.start <= room) {
      last.end = Math.max(last.end, match.end);
      continue;
    }
    let from = last ? Math.max(last.end, match.start) : match.start;
    while (from < match.end) {
      const to = match.end - from <= room ? match.end : cutBefore(flat, from + room, from);
      windows.push({ start: from, end: to });
      from = to;
    }
  }
  return windows.map((one, index) => {
    const spare = room - (one.end - one.start);
    const lowest = windows[index - 1]?.end ?? body.start;
    const highest = windows[index + 1]?.start ?? body.end;
    let start = Math.max(lowest, one.start - (spare >> 1));
    const end = Math.min(highest, one.end + spare - (one.start - start));
    start = Math.max(lowest, Math.min(start, end - room));
    if (start > body.start) start = Math.min(one.start, cutAfter(flat, start, one.start));
    return { start, end: end === body.end ? end : Math.max(one.end, cutBefore(flat, end, one.end)) };
  });
}

/** What leads in gets at most half of a quote, and one line of it at most half of that. */
const LEAD_ROOM = MAX_FILE_QUOTE_CHARS / 2;

/** Too long a line that leads in keeps its end, where the "must not:" is. */
function endOf(flat: string, { start, end }: Range): string {
  if (end - start <= LEAD_ROOM / 2) return flat.slice(start, end);
  return `…${flat.slice(cutAfter(flat, end - LEAD_ROOM / 2 + 1, end), end)}`;
}

/** The outermost line and the nearest ones, as far as there's room. */
function fitting(flat: string, leads: Lead[]): Lead[] {
  const kept: Lead[] = [];
  let left = LEAD_ROOM;
  for (const lead of [...new Set([...leads.slice(-1), ...leads.slice(0, 1), ...[...leads].reverse()])]) {
    const length = endOf(flat, lead).length + 3;
    if (length > left) continue;
    left -= length;
    kept.push(lead);
  }
  return kept.sort((a, b) => a.start - b.start);
}

/**
 * A unit as it's shown: the file's own words and signs, with wrapped lines joined and items and rows on lines of their
 * own, under what leads into it. A long one is cut around its matches, with an ellipsis at each cut. More than one text
 * only when they're too far apart for one.
 */
function shown(file: FileText, { from, to, matches }: Unit): string[] {
  const { flat, segments } = file;
  const body = { start: segments[from].start, end: segments[to].end };
  const leads = leadsInto(file, from);
  /** What's left out between two lines gets a line with an ellipsis. */
  const under = (above: Range[], at: number, isCut: boolean) =>
    above
      .map((lead, index) => {
        const next = above[index + 1]?.start ?? at;
        const hasOwnMark = isCut && index === above.length - 1;
        return `${endOf(flat, lead)}\n${next > lead.end + 1 && !hasOwnMark ? "…\n" : ""}`;
      })
      .join("");
  // Nothing tells whether a guessed line still leads in, so all from there on is shown and the person can see it for themselves.
  const guess = leads.findIndex(({ isGuess }) => isGuess);
  if (guess >= 0) {
    const { start } = leads[guess];
    const whole = under(leads.slice(0, guess), start, false) + flat.slice(start, body.end);
    if (whole.length <= MAX_FILE_QUOTE_CHARS) return [whole];
  }
  const above = fitting(flat, leads);
  const room = MAX_FILE_QUOTE_CHARS - under(above, body.start, false).length;
  let windows = windowsOf(flat, body, matches, room);
  const inside = windows[0].start > body.start ? colonBefore(file, body.start, windows[0].start) : null;
  if (inside) windows = windowsOf(flat, body, matches, room - (inside.end - inside.start) - 1);
  return windows.map((part) => {
    const isCut = part.start > body.start;
    const over = inside && inside.end <= part.start ? [...above, inside] : above;
    return `${under(over, part.start, isCut)}${isCut ? "…" : ""}${flat.slice(part.start, part.end).trim()}${part.end < body.end ? "…" : ""}`;
  });
}

/** In a long text without items or sentences, the last line with a colon before a cut: it can lead into what's shown. */
function colonBefore(file: FileText, start: number, cut: number): Range | null {
  for (let at = indexAt(file.lines, cut); at >= 0 && file.lines[at].start >= start; at -= 1) {
    const line = file.lines[at];
    if (line.end <= cut && line.end - line.start <= LEAD_ROOM / 2 && endsInColon(file, line)) return line;
  }
  return null;
}

/** Whether the words are all there is between a sentence's, item's, row's or line's start and end. */
function fills(file: FileText, place: Place): boolean {
  const { segments, lines } = file;
  const [first, last] = [segments[indexAt(segments, place.start)], segments[indexAt(segments, place.end - 1)]];
  if (place.before <= first.body && place.after >= last.end) return true;
  return place.before <= lines[indexAt(lines, place.start)].start && place.after >= lines[indexAt(lines, place.end - 1)].end;
}

/** The one place a quote means, or null when it isn't in the file or nothing tells which of several was meant. */
function unitOf(file: FileText, places: Place[], isOneWord: boolean, rank: number): Unit | null {
  const whole = places.filter((place) => fills(file, place));
  let found: { unit: Unit; says: string } | null = null;
  // A whole sentence or line wins over the same words inside another. One word inside something says nothing.
  for (const place of whole.length > 0 || isOneWord ? whole : places) {
    const unit = { from: indexAt(file.segments, place.start), to: indexAt(file.segments, place.end - 1), matches: [{ start: place.start, end: place.end }], rank };
    const says = shown(file, unit).join("\n");
    if (found && found.says !== says) return null;
    found ??= { unit, says };
  }
  return found?.unit ?? null;
}

/**
 * The model's quotes as the file itself writes them, in the file's order. Only words that stand in the file one after
 * another count, and what's shown is the file's whole sentence, list item or row around them: a piece could leave out
 * the "not" before it, and the model's copy could lose a sign. Words that stand in several places that say different
 * things are left out, since nothing tells which was meant.
 */
export function quotesFromFile(text: string, wanted: string[]): string[] {
  const file = readFileText(text);
  const { flat } = file;
  const byPattern = [WORDS, JOINED_WORDS].map((pattern) => ({ pattern, words: wordsOf(flat, pattern) }));
  const units: Unit[] = [];
  for (const [rank, quote] of wanted.slice(0, MAX_FILE_QUOTES).entries()) {
    const places = byPattern.flatMap(({ pattern, words }) => [...placesOf(wordsOf(quote, pattern), words, flat.length)]);
    const unit = unitOf(file, places, wordsOf(quote, WORDS).length < 2, rank);
    if (unit) units.push(unit);
  }
  const merged: Unit[] = [];
  for (const unit of units.sort((a, b) => a.from - b.from)) {
    const last = merged.at(-1);
    if (last && unit.from <= last.to) {
      last.to = Math.max(last.to, unit.to);
      last.matches.push(...unit.matches);
      last.rank = Math.min(last.rank, unit.rank);
    } else {
      merged.push(unit);
    }
  }
  // The model puts the most useful first, so when long quotes need more than their share, the least useful go, whole.
  const texts = new Map<Unit, string[]>();
  let left = MAX_FILE_QUOTES;
  for (const unit of [...merged].sort((a, b) => a.rank - b.rank)) {
    const parts = shown(file, unit);
    if (parts.length > left) continue;
    left -= parts.length;
    texts.set(unit, parts);
  }
  return [...new Set(merged.flatMap((unit) => texts.get(unit) ?? []))];
}

/** The company's side of an answer that also quotes a file. With nothing on it, it says so instead of refusing. */
export function besideFileQuotes(company: StructuredGroundedAnswer, quotes: string[]): StructuredGroundedAnswer {
  return company.answerType === "insufficient_evidence" && quotes.length > 0
    ? { answerType: "grounded", paragraphs: [{ text: NO_COMPANY_DOCUMENT_TEXT, citations: [], kind: "missing_part" }] }
    : company;
}
