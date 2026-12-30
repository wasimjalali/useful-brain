import { stemOf } from "@/lib/search/porter";
import { editDistance } from "@/lib/search/typos";

import { isCommonWord } from "./common-words";

// Title correction: when what was said is nearly a whole title this person can read, the words that just miss become the
// title's ("subprocesser register" -> "subprocessor register", "N D A" -> "NDA"). It runs on the person's own computer,
// after the clean-up. The speech model has never seen the company's names, but a word put wrong changes the question and
// nobody sees it, so in doubt it stays as heard:
//   - the rest of the title has to be there, word for word. One word alone is never corrected, a person's name least of all;
//   - a word that can be ordinary English stays: a common word, a title's word, another form of one, or one with a prefix
//     ("unscheduled" beside "Scheduled Maintenance Policy" is the opposite, not a slip);
//   - so does a short word, often another acronym, and anything with a digit in it;
//   - it must start with the same letter and be within one letter (two from nine letters), and no other title as near.

/** Shorter words have too many neighbours to guess from ("visa" and "vista", "SLA" and "SLO"). */
const MIN_LENGTH = 5;
const TWO_EDITS_FROM = 9;
/** How much further away the next best title has to be. */
const CLEAR_GAP = 2;
/** What makes another word of a word, often its opposite. Not "sub": the model hears "subprocesser". */
const PREFIXES =
  "un in im il ir non dis de re pre pro mis over under out up inter intra extra hyper hypo macro micro multi anti counter co ex".split(
    " ",
  );

const LETTERS = /\p{L}+/gu;
const ACRONYM = /^\p{Lu}{3,5}$/u;

const editsAllowed = (word: string): number => (word.length >= TWO_EDITS_FROM ? 2 : 1);

/** Whether `low` can be a word of its own beside the title's `target`. `known`: the stems of every title's words. */
function isItsOwnWord(low: string, target: string, known: ReadonlySet<string>): boolean {
  const real = (word: string) => isCommonWord(word) || known.has(stemOf(word));
  // Two sides of one deal: "assigner" and "assignee".
  if (real(low) || low.endsWith("ee") !== target.endsWith("ee")) return true;
  return PREFIXES.some((prefix) => {
    const rest = low.startsWith(prefix) ? low.slice(prefix.length) : "";
    return rest.length > 2 && (real(rest) || target.endsWith(rest));
  });
}

/** `name` as it should read where `heard` stood: names with capitals inside keep them, others take the heard capital. */
function inPlaceOf(heard: string, name: string): string {
  if (/\p{L}\p{Lu}/u.test(name)) return name;
  return /^\p{Lu}/u.test(heard) ? name[0].toUpperCase() + name.slice(1).toLowerCase() : name.toLowerCase();
}

type Heard = { text: string; low: string; start: number; end: number; exact: boolean };

/** The words of `text`. One that belongs to something longer ("ERR-7702", "can't") is `exact`: it's never replaced. */
function heardWords(text: string): Heard[] {
  return [...text.matchAll(LETTERS)].map((found) => {
    const start = found.index;
    const end = start + found[0].length;
    const joined = /[\p{N}_@./'’]/u;
    const possessive = /^['’]s(?![\p{L}\p{N}])/u.test(text.slice(end));
    const after = text[end] ?? "";
    const exact =
      joined.test(text[start - 1] ?? "") ||
      (!possessive && joined.test(after) && /^.[\p{L}\p{N}]/u.test(text.slice(end))) ||
      /\p{N}/u.test(after) ||
      /^-\p{N}/u.test(text.slice(end));
    return { text: found[0], low: found[0].toLowerCase(), start, end, exact };
  });
}

type Fix = { start: number; end: number; text: string };

/** A run of 3 to 5 single letters that spells an acronym in a title: "N D A", "n.d.a.". */
function spelled(text: string, acronyms: ReadonlySet<string>): Fix[] {
  const runs = text.matchAll(/(?<![\p{L}\p{N}'’.])\p{L}(?:(?:\. ?| )\p{L}(?![\p{L}\p{N}'’])){2,}/gu);
  return [...runs].flatMap((run) => {
    const letters = run[0].replace(/[. ]/g, "").toUpperCase();
    return acronyms.has(letters) ? [{ start: run.index, end: run.index + run[0].length, text: letters }] : [];
  });
}

/** The words that differ when the heard words from `at` are nearly the title `title`, or null when they aren't. */
function nearTitle(heard: readonly Heard[], at: number, title: readonly string[], known: ReadonlySet<string>) {
  if (at + title.length > heard.length) return null;
  const wrong: number[] = [];
  for (let i = 0; i < title.length; i += 1) if (heard[at + i].low !== title[i].toLowerCase()) wrong.push(i);
  if (wrong.length === 0 || wrong.length === title.length) return null;
  let edits = 0;
  for (const i of wrong) {
    const { low, exact } = heard[at + i];
    const target = title[i].toLowerCase();
    if (exact || low[0] !== target[0] || Math.min(low.length, target.length) < MIN_LENGTH) return null;
    const off = editDistance(low, target);
    if (off > editsAllowed(low) || isItsOwnWord(low, target, known)) return null;
    edits += off;
  }
  return { edits, wrong };
}

/** Whether only spaces or hyphens stand between the heard words from `at`. */
const unbroken = (text: string, heard: readonly Heard[], at: number, count: number): boolean =>
  heard.slice(at + 1, at + count).every((word, i) => /^[ -]$/.test(text.slice(heard[at + i].end, word.start)));

function phrases(
  text: string,
  heard: readonly Heard[],
  titles: readonly string[][],
  known: ReadonlySet<string>,
): Fix[] {
  const fixes: Fix[] = [];
  for (let at = 0; at < heard.length; at += 1) {
    const near = titles
      .flatMap((title) => {
        const found = nearTitle(heard, at, title, known);
        return found && unbroken(text, heard, at, title.length) ? [{ ...found, title }] : [];
      })
      .sort((a, b) => a.edits - b.edits);
    if (near.length === 0 || (near.length > 1 && near[1].edits - near[0].edits < CLEAR_GAP)) continue;
    for (const i of near[0].wrong) {
      const word = heard[at + i];
      fixes.push({ start: word.start, end: word.end, text: inPlaceOf(word.text, near[0].title[i]) });
    }
  }
  return fixes;
}

/** `text` with the words that just miss a title in `titles` put right. */
export function correctTitles(text: string, titles: readonly string[]): string {
  if (titles.length === 0) return text;
  const words = titles.map((title) => title.match(LETTERS) ?? []);
  const known = new Set(words.flat().map((word) => stemOf(word.toLowerCase())));
  const heard = heardWords(text);
  const whole = [
    // One title of each spelling: the same title twice would look like two candidates.
    ...new Map(
      words
        .filter((title, i) => title.length > 1 && !/\p{N}/u.test(titles[i]))
        .map((title) => [title.join(" ").toLowerCase(), title]),
    ).values(),
  ];
  const fixes = [
    ...spelled(text, new Set(words.flat().filter((word) => ACRONYM.test(word)))),
    ...phrases(text, heard, whole, known),
  ];
  let out = "";
  let at = 0;
  for (const fix of fixes.sort((a, b) => a.start - b.start)) {
    if (fix.start < at) continue;
    out += text.slice(at, fix.start) + fix.text;
    at = fix.end;
  }
  return out + text.slice(at);
}

/** The names in `titles` that keep their capital in the middle of a sentence, in small letters: all but plain English. */
export function titleNames(titles: readonly string[]): ReadonlySet<string> {
  const words = titles.flatMap((title) => title.match(LETTERS) ?? []);
  return new Set(
    words
      .filter((word) => /^\p{Lu}/u.test(word) && word.length > 2 && !isCommonWord(word))
      .map((word) => word.toLowerCase()),
  );
}
