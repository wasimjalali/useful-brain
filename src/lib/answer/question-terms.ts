const STOP_WORDS = new Set([
  "a",
  "an",
  "and",
  "are",
  "do",
  "does",
  "for",
  "how",
  "is",
  "of",
  "the",
  "to",
  "use",
  "uses",
  "what",
  "when",
  "which",
  "who",
]);

export function contentTerms(text: string): Set<string> {
  return new Set(
    (text.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? [])
      .map(normalizeTerm)
      .filter((term) => term.length > 1 && !STOP_WORDS.has(term)),
  );
}

/** Words that say nothing about what a question is about, next to STOP_WORDS (which the overlap fallback is tuned to). */
const FILLER_WORDS = new Set(
  ("about after again all also any as at back be because been before both but by can could did does down each first from get " +
    "gets give given go got had has have he her him his i if in into it its just last long many me month more much must my " +
    "need needs new next no not now on once one only or our out over own per quickly see she should so some someone still take " +
    "than that their them then there these they this those through time two until up us want wants was way we week were " +
    "while will with within without would year you your").split(" ").map(normalizeTerm),
);

/** What a text is about: its words, singular, without the ones above. */
export function askedTerms(text: string): Set<string> {
  return new Set([...contentTerms(text)].filter((term) => !FILLER_WORDS.has(term)));
}

function normalizeTerm(term: string): string {
  return term.length > 3 && term.endsWith("s") ? term.slice(0, -1) : term;
}
