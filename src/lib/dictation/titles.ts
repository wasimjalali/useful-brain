import { editDistance } from "@/lib/search/typos";

import { isCommonWord } from "./common-words";

// Title correction: a dictated word that just misses a name in the titles this person can read becomes that name
// ("subprocesser register" -> "subprocessor register", "N D A" -> "NDA"). It runs on the person's own computer, after the
// clean-up. The speech model has never seen the company's names, but a wrong guess costs more than a missed one, so:
//   - a common English word, a word with a digit in it and a word already in a title stay as heard;
//   - one word alone needs five letters and the same first letter; a shorter one needs the rest of its title around it;
//   - it must be within one letter (two from nine letters) of one name, and at least two further from the next.

/** Shorter words have too many neighbours to guess from ("visa" and "vista"). */
const MIN_LENGTH = 5;
const TWO_EDITS_FROM = 9;
/** How much further away the next best name has to be. */
const CLEAR_GAP = 2;

const LETTERS = /\p{L}+/gu;
const ACRONYM = /^\p{Lu}{3,5}$/u;

const editsAllowed = (word: string): number => (word.length >= TWO_EDITS_FROM ? 2 : 1);
/** The word without its ending: "workflows" is the title's "workflow", not a near miss of it. */
const base = (word: string): string => word.replace(/(?:ies|es|s|ed|d|ing|er|ly|y|e)$/, "");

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
  const right = title.length - wrong.length;
  if (wrong.length === 0 || right === 0) return null;
  let edits = 0;
  for (const i of wrong) {
    const { low, exact } = heard[at + i];
    if (exact || known.has(low) || isCommonWord(low)) return null;
    // Short words are often another acronym ("FDA policy"), so more of the title has to be right.
    if (Math.min(low.length, title[i].length) < MIN_LENGTH && right < 2) return null;
    const target = title[i].toLowerCase();
    const off = editDistance(low, target);
    if (off > editsAllowed(low) || base(low) === base(target)) return null;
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

function singles(heard: readonly Heard[], names: ReadonlyMap<string, string>): Fix[] {
  return heard.flatMap(({ text, low, start, end, exact }) => {
    if (exact || low.length < MIN_LENGTH || names.has(low) || isCommonWord(low)) return [];
    const reach = editsAllowed(low);
    const near = [...names.keys()]
      .filter((name) => Math.abs(name.length - low.length) < reach + CLEAR_GAP)
      .map((name) => ({ name, edits: editDistance(low, name) }))
      .sort((a, b) => a.edits - b.edits);
    const [best, next] = near;
    if (!best || best.edits > reach || (next && next.edits - best.edits < CLEAR_GAP)) return [];
    const target = names.get(best.name)!;
    if (best.name[0] !== low[0] || best.name.length < MIN_LENGTH) return [];
    if (isCommonWord(best.name) || ACRONYM.test(target) || base(best.name) === base(low)) return [];
    return [{ start, end, text: inPlaceOf(text, target) }];
  });
}

/** `text` with the words that just miss a name in `titles` replaced by it. */
export function correctTitles(text: string, titles: readonly string[]): string {
  if (titles.length === 0) return text;
  const words = titles.map((title) => title.match(LETTERS) ?? []);
  const names = new Map(words.flat().map((word) => [word.toLowerCase(), word]));
  const known = new Set(names.keys());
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
    ...singles(heard, names),
  ];
  let out = "";
  let at = 0;
  // The surest kind of fix comes first above, and the sort keeps that order for the same place.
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
