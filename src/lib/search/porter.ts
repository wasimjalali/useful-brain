// The stem FTS5's `porter unicode61` tokenizer gives a word, so a search can mark the words the index matched.
// Follows SQLite's fts5_tokenize.c, not a textbook Porter: workers/brain/test/search-typos.test.ts compares the two.

/** Is the letter at `at` a consonant? A `y` is one only at the start or after a vowel. */
function isConsonant(word: string, at: number): boolean {
  const letter = word[at];
  if ("aeiou".includes(letter)) return false;
  return letter !== "y" || at === 0 || !isConsonant(word, at - 1);
}

/** Porter's m: how many times a run of vowels is followed by a run of consonants. */
function measure(stem: string): number {
  let count = 0;
  for (let at = 1; at < stem.length; at += 1) {
    if (isConsonant(stem, at) && !isConsonant(stem, at - 1)) count += 1;
  }
  return count;
}

const hasVowel = (stem: string) => [...stem].some((_, at) => !isConsonant(stem, at));

/** Ends consonant, vowel, consonant, the last not w, x or y ("hop", not "snow"). */
function endsShort(stem: string): boolean {
  const end = stem.length - 1;
  return (
    end >= 2 &&
    isConsonant(stem, end) &&
    !isConsonant(stem, end - 1) &&
    isConsonant(stem, end - 2) &&
    !"wxy".includes(stem[end])
  );
}

const STEP_2: Array<[string, string]> = [
  ["ational", "ate"], ["tional", "tion"], ["enci", "ence"], ["anci", "ance"], ["izer", "ize"], ["logi", "log"],
  ["bli", "ble"], ["alli", "al"], ["entli", "ent"], ["eli", "e"], ["ousli", "ous"], ["ization", "ize"],
  ["ation", "ate"], ["ator", "ate"], ["alism", "al"], ["iveness", "ive"], ["fulness", "ful"], ["ousness", "ous"],
  ["aliti", "al"], ["iviti", "ive"], ["biliti", "ble"],
];
const STEP_3: Array<[string, string]> = [
  ["icate", "ic"], ["ative", ""], ["alize", "al"], ["iciti", "ic"], ["ical", "ic"], ["ful", ""], ["ness", ""],
];
const STEP_4: Array<[string, string]> = [
  "al", "ance", "ence", "er", "ic", "able", "ible", "ant", "ement", "ment", "ent", "ion", "ou", "ism", "ate", "iti",
  "ous", "ive", "ize",
].map((suffix) => [suffix, ""]);

/** Swaps the first listed suffix the word ends in, when what's left measures more than `least`. */
function swapSuffix(word: string, rules: Array<[string, string]>, least: number): string {
  const rule = rules.find(([suffix]) => word.length > suffix.length && word.endsWith(suffix));
  if (!rule) return word;
  const stem = word.slice(0, -rule[0].length);
  if (measure(stem) <= least || (rule[0] === "ion" && !/[st]$/.test(stem))) return word;
  return stem + rule[1];
}

/** Drops a plural, then -eed, -ed or -ing, and mends what's left ("hopping" to "hop", "filing" to "file"). */
function dropInflection(input: string): string {
  let word = input;
  if (/(sses|ies)$/.test(word)) word = word.slice(0, -2);
  else if (/[^s]s$/.test(word)) word = word.slice(0, -1);

  if (word.endsWith("eed")) return measure(word.slice(0, -3)) > 0 ? word.slice(0, -1) : word;
  const stem = word.replace(/(ed|ing)$/, "");
  if (stem === word || !hasVowel(stem)) return word;
  if (/(at|bl|iz)$/.test(stem)) return `${stem}e`;
  if (/([^aeioulsz])\1$/.test(stem)) return stem.slice(0, -1);
  return measure(stem) === 1 && endsShort(stem) ? `${stem}e` : stem;
}

/** The stem of one word: lowercased, accents off, then Porter. FTS5 leaves words under 3 or over 64 letters whole. */
export function stemOf(raw: string): string {
  let word = raw.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
  if (word.length < 3 || word.length > 64) return word;
  word = dropInflection(word);
  if (word.endsWith("y") && hasVowel(word.slice(0, -1))) word = `${word.slice(0, -1)}i`;
  word = swapSuffix(word, STEP_2, 0);
  word = swapSuffix(word, STEP_3, 0);
  word = swapSuffix(word, STEP_4, 1);
  if (word.endsWith("e")) {
    const stem = word.slice(0, -1);
    const size = measure(stem);
    if (size > 1 || (size === 1 && !endsShort(stem))) word = stem;
  }
  return word.endsWith("ll") && measure(word.slice(0, -1)) > 1 ? word.slice(0, -1) : word;
}
