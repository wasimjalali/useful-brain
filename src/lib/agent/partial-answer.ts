import {
  claimChecker,
  normalizeSupportText,
  paragraphClaims,
  previousChunkPassages,
  withoutMarkers,
  type CitedRetrievalResult,
} from "../answer/contract";
import {
  BRAIN_NOT_ENOUGH_EVIDENCE,
  attachLabelParagraphs,
  citedMarkerIndexes,
  sentenceSignalsInsufficientEvidence,
} from "./host-grounding";

/**
 * A capped turn whose draft answers some asked facts and then says it can't answer the rest.
 *
 * "Two facts found, one missing" and "a refusal that quotes two related sentences" look alike, and nothing here can
 * read the difference. So the bar is high and everything under it stays a refusal: three facts asked, two different
 * paragraphs found, and the not-enough-evidence sentence alone at the end.
 */
const MIN_ASKED_FACTS = 3;
const MIN_FOUND_PARAGRAPHS = 2;

/** Where a clause can open: at the start of a sentence, after a comma or after "and". */
const OPENS = String.raw`(?:^|[,;:]\s*(?:(?:and|or|plus|also)\s+)?|\b(?:and|or|plus)\s+)(?:(?:after|at|by|for|from|in|on|to|until|within)\s+)?`;
const VERB = String.raw`(?:do|does|did|is|are|was|were|can|could|must|should|will|would|has|have)\b`;
/** "When does it end" asks, "When I leave" and "what it pays" don't: a when or where needs its verb next, and no question word is followed by its subject. */
const QUESTION_WORD_RE = new RegExp(
  String.raw`${OPENS}(?:(?:when|where)(?=\s+${VERB}|['’]s\b)|(?:how|what|which|who|whose|why)(?!\s+(?:i|we|you|he|she|it|they)\b)\b)`,
  "giu",
);
const YES_NO_RE = new RegExp(String.raw`${OPENS}(?:do|does|did|is|are|can|must|should)\b`, "iu");
/**
 * A who or which clause between commas that only describes ("my manager, who is away, ..."): it opens on "is" or "has",
 * or no other question follows it.
 */
const DESCRIBES_RE = new RegExp(
  String.raw`,\s*(?:who|which|whose)\s+(?:(?:is|are|was|were|has|have|had)\b(?!\s+to\b)[^,?]*,|[^,?]*,(?!\s*(?:(?:and|or|plus|also)\s+)?(?:how|what|when|where|which|who|whose|why)\b))`,
  "giu",
);

/**
 * How many facts a question asks for, counted low when unsure, since a count under three keeps the refusal. Yes or no
 * clauses count once together: "is it 5 days, is it 10 days or is it something else" asks one fact. Words can't always
 * tell: "How do I reach Sam, who runs payroll, who covers for them, ..." reads like a list of questions and counts high.
 */
export function askedFactCount(question: string): number {
  const asking = question
    .split(/(?<=[.!?])\s+/u)
    .filter((sentence) => sentence.includes("?"))
    .map((sentence) => sentence.trim().replace(DESCRIBES_RE, ","));
  const words = asking.reduce((sum, sentence) => sum + (sentence.match(QUESTION_WORD_RE)?.length ?? 0), 0);
  return words + (asking.some((sentence) => YES_NO_RE.test(sentence)) ? 1 : 0);
}

/** Whether a paragraph quotes a passage it cites. The section's heading grounds a paragraph too, but states no fact. */
function quotesPassage(paragraph: string, evidence: CitedRetrievalResult[]): boolean {
  const labels = new Set(citedMarkerIndexes(paragraph).map((index) => `[${index}]`));
  const cited = evidence.filter((item) => labels.has(item.citationLabel));
  return paragraphClaims(withoutMarkers(paragraph)).some(
    claimChecker(cited.map((item) => item.text), previousChunkPassages(cited, evidence)),
  );
}

/**
 * The paragraphs a draft found before it ended with the not-enough-evidence sentence, or null when the draft is to be
 * refused whole. `grounds` is the finished answer's own check: a paragraph stays exactly as the model wrote it or goes.
 * One whose words all stand in another counts, and shows, once.
 */
export function foundBeforeMissingPart(
  question: string,
  draft: string,
  evidence: CitedRetrievalResult[],
  grounds: (paragraph: string) => boolean,
): string | null {
  if (askedFactCount(question) < MIN_ASKED_FACTS) return null;
  const paragraphs = attachLabelParagraphs(
    draft.split(/\n\s*\n/u).map((paragraph) => paragraph.trim()).filter(Boolean),
  );
  if (paragraphs.pop() !== BRAIN_NOT_ENOUGH_EVIDENCE) return null;
  if (paragraphs.some(sentenceSignalsInsufficientEvidence)) return null;
  const found = paragraphs
    .filter((paragraph) => grounds(paragraph) && quotesPassage(paragraph, evidence))
    .map((paragraph) => ({ paragraph, words: ` ${normalizeSupportText(withoutMarkers(paragraph))} ` }));
  const different = found.filter(
    ({ words }, at) =>
      !found.some((other, index) => index !== at && other.words.includes(words) && (other.words !== words || index < at)),
  );
  return different.length >= MIN_FOUND_PARAGRAPHS ? different.map(({ paragraph }) => paragraph).join("\n\n") : null;
}
