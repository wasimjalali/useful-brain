import { searchTerms } from "./match";

/** Shorter words have too many near neighbours to guess from ("visa" and "vista"). */
const MIN_TYPO_LENGTH = 5;
const MAX_TYPO_LENGTH = 32;
/** From this length a word may be two edits off. */
const TWO_EDIT_LENGTH = 8;

/** The longest word read from the documents: what a half-typed word may still become. */
const MAX_KNOWN_LENGTH = 64;

const WORD = /[\p{L}\p{N}_]+/gu;
/**
 * Letters of the scripts a spelling guess works in. Others are left alone: Chinese, Japanese and Thai write no spaces, so
 * a "word" is a phrase, and one changed letter is another meaning.
 */
const SPELLED = /^[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}]+$/u;

/**
 * Everyday words a question holds that the documents may not: spelled right, so never "corrected"
 * ("could", "cloud"), and never what a typo is taken for ("bring", "being").
 */
const COMMON_WORDS = new Set([
  "about", "after", "again", "against", "always", "anyone", "because", "before", "being", "below", "between",
  "could", "doing", "during", "every", "found", "going", "having", "might", "never", "other", "ought", "please",
  "shall", "should", "since", "still", "their", "there", "these", "thing", "things", "think", "those", "through",
  "under", "until", "using", "wants", "where", "whether", "while", "whose", "within", "without", "would", "yours",
]);

/** A word of a search that may be a typo. `last` is the word still being typed, as far as the search can tell. */
export type SuspectWord = { word: string; last: boolean };

/** A word from a document the person can read, and how often those documents use it. */
export type KnownWord = { word: string; uses: number };

const editsAllowed = (word: string) => (word.length >= TWO_EDIT_LENGTH ? 2 : 1);

/**
 * The searched words a typo search may replace: letters only and long enough. Never a word that appears inside a code
 * (anything unspaced that holds a digit, as BW-PL-2027) or a contraction ("doesn't"), in all capitals (SCORM), or
 * capitalised after the first word (a name).
 */
export function suspectWords(query: string): SuspectWord[] {
  const typed = query.match(WORD) ?? [];
  const kept = new Set(
    [
      ...query
        .split(/\s+/)
        .filter((token) => /[\p{N}'\u2019]/u.test(token))
        .flatMap((token) => token.match(WORD) ?? []),
      ...typed.filter((word, at) => /^\p{Lu}/u.test(word) && (at > 0 || word === word.toUpperCase())),
    ].map((word) => word.toLowerCase()),
  );
  const last = typed.at(-1)?.toLowerCase();
  return searchTerms(query)
    .filter(
      (word) =>
        SPELLED.test(word) &&
        word.length >= MIN_TYPO_LENGTH &&
        word.length <= MAX_TYPO_LENGTH &&
        !kept.has(word) &&
        !COMMON_WORDS.has(word),
    )
    .map((word) => ({ word, last: word === last }));
}

/**
 * What a known word must look like to matter to any of `suspects`: bounds the words read from the database. For the last
 * word that includes the longer ones it may still become.
 */
export function candidateBounds(suspects: SuspectWord[]): { initials: string[]; shortest: number; longest: number } {
  return {
    initials: [...new Set(suspects.map(({ word }) => word[0]))],
    shortest: Math.min(...suspects.map(({ word }) => word.length - editsAllowed(word))),
    longest: Math.max(...suspects.map(({ word, last }) => (last ? MAX_KNOWN_LENGTH : word.length + editsAllowed(word)))),
  };
}

/** Letters added, dropped, changed or swapped with their neighbour to turn `a` into `b`. */
export function editDistance(a: string, b: string): number {
  let beforeLast: number[] = [];
  let last = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const changed = last[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1);
      row[j] = Math.min(last[j] + 1, row[j - 1] + 1, changed);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        row[j] = Math.min(row[j], beforeLast[j - 2] + 1);
      }
    }
    beforeLast = last;
    last = row;
  }
  return last[b.length];
}

/**
 * The known word closest to a typo, or null when none is close enough. It starts with the same letter (people rarely
 * miss the first one, and "paternity" isn't "maternity"); the most used wins a tie. The last word may be half typed: it's
 * left alone while a known word starts with it ("departme"), and a known word that is longer and ends in another letter
 * doesn't count ("expenc" may still become "expense").
 */
export function closestWord({ word, last }: SuspectWord, known: KnownWord[]): string | null {
  if (last && known.some((each) => each.word.startsWith(word))) return null;
  let best: (KnownWord & { edits: number }) | null = null;
  for (const { word: candidate, uses } of known) {
    if (candidate[0] !== word[0] || Math.abs(candidate.length - word.length) > editsAllowed(word)) continue;
    if (!SPELLED.test(candidate) || COMMON_WORDS.has(candidate)) continue;
    if (last && candidate.length > word.length && candidate.at(-1) !== word.at(-1)) continue;
    const edits = editDistance(word, candidate);
    if (edits > editsAllowed(word)) continue;
    const better =
      !best ||
      edits < best.edits ||
      (edits === best.edits && (uses > best.uses || (uses === best.uses && candidate < best.word)));
    if (better) best = { word: candidate, uses, edits };
  }
  return best?.word ?? null;
}

/** The query with each corrected word in place, everything else as typed. */
export function replaceWords(query: string, corrections: Map<string, string>): string {
  return query.replace(WORD, (word) => corrections.get(word.toLowerCase()) ?? word);
}
