import { BRAIN_NOT_ENOUGH_EVIDENCE, attachLabelParagraphs, sentenceSignalsInsufficientEvidence } from "./host-grounding";

/**
 * A capped turn whose draft answers some asked facts and then says it can't answer the rest.
 *
 * "Two facts found, one missing" and "a refusal that quotes two related sentences" look alike, and nothing here can
 * read the difference. So the bar is high and everything under it stays a refusal: three facts asked, two paragraphs
 * found, and the not-enough-evidence sentence alone at the end.
 */
const MIN_ASKED_FACTS = 3;
const MIN_FOUND_PARAGRAPHS = 2;

/**
 * A question word that opens a clause: at the start of a sentence, after a comma or after "and". One further inside
 * ("the day when", "anyone who") asks nothing, so a fact can be missed here but not made up.
 */
const ASKED_FACT_RE =
  /(?:^|[,;:]\s*(?:(?:and|or|plus|also)\s+)?|\b(?:and|or|plus)\s+)(?:(?:after|at|by|for|from|in|on|to|until|within)\s+)?(?:how|what|when|where|which|who|whose|why|do|does|did|is|are|can|must|should)\b/giu;

/** How many facts a question asks for, counted low when unsure. */
export function askedFactCount(question: string): number {
  return question
    .split(/(?<=[.!?])\s+/u)
    .filter((sentence) => sentence.includes("?"))
    .reduce((sum, sentence) => sum + (sentence.trim().match(ASKED_FACT_RE)?.length ?? 0), 0);
}

/**
 * The paragraphs a draft found before it ended with the not-enough-evidence sentence, or null when the draft is to be
 * refused whole. `grounds` is the finished answer's own check: a paragraph stays exactly as the model wrote it or goes.
 */
export function foundBeforeMissingPart(
  question: string,
  draft: string,
  grounds: (paragraph: string) => boolean,
): string | null {
  if (askedFactCount(question) < MIN_ASKED_FACTS) return null;
  const paragraphs = attachLabelParagraphs(
    draft.split(/\n\s*\n/u).map((paragraph) => paragraph.trim()).filter(Boolean),
  );
  if (paragraphs.pop() !== BRAIN_NOT_ENOUGH_EVIDENCE) return null;
  if (paragraphs.some(sentenceSignalsInsufficientEvidence)) return null;
  const found = [...new Set(paragraphs)].filter(grounds);
  return found.length >= MIN_FOUND_PARAGRAPHS ? found.join("\n\n") : null;
}
