import {
  claimChecker,
  normalizeSupportText,
  paragraphClaims,
  previousChunkPassages,
  quotesFactLine,
  withoutMarkers,
  type CitedRetrievalResult,
} from "../answer/contract";
import { askedTerms } from "../answer/question-terms";
import {
  BRAIN_NOT_ENOUGH_EVIDENCE,
  attachLabelParagraphs,
  citedMarkerIndexes,
  modelSignalsInsufficientEvidence,
  sentenceSignalsInsufficientEvidence,
} from "./host-grounding";

/**
 * A capped turn whose draft answers some asked facts and then says it can't answer the rest.
 *
 * "Two facts found, one missing" and "a refusal that quotes two related sentences" look alike, and nothing here can
 * read the difference. So the bar is high and everything under it stays a refusal: three facts asked, two different
 * paragraphs found, and the not-enough-evidence sentence alone at the end. A paragraph found alone, or for a question
 * with two asked facts, has to pass `answersOwnPart` instead.
 */
export const MIN_ASKED_FACTS = 3;
const MIN_FOUND_PARAGRAPHS = 2;

/** Where a clause can open: at the start of a sentence, after a comma or after "and". */
const OPENS = String.raw`(?:^|[,;:]\s*(?:(?:and|or|plus|also)\s+)?|\b(?:and|or|plus)\s+)(?:(?:after|at|by|for|from|in|on|to|until|within)\s+)?`;
const VERB = String.raw`(?:do|does|did|is|are|was|were|can|could|must|should|will|would|has|have)\b`;
/** "When does it end" asks, "When I leave" and "what it pays" don't: a when or where needs its verb next, and no question word is followed by its subject. "How are you?" is a greeting. */
const QUESTION_WORD_RE = new RegExp(
  String.raw`${OPENS}(?:(?:when|where)(?=\s+${VERB}|['’]s\b)|(?:how|what|which|who|whose|why)(?!\s+(?:i|we|you|he|she|it|they|are\s+you)\b)\b)`,
  "giu",
);
/** "Can you tell me" and "do you know" ask for help, not for a fact. */
const YES_NO_RE = new RegExp(String.raw`${OPENS}(?:do|does|did|is|are|can|must|should)\b(?!\s+you\b)`, "iu");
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

const TIME_UNIT = String.raw`(?:(?:business|calendar|working)[\s-]+)?(?:second|minute|hour|day|week|month|year)s?\b`;
const NUMBER = String.raw`(?:\d[\d.,]*|one|two|three|four|five|six|seven|eight|nine|ten|twelve)`;
/** A part that asks for a length of time or an amount of money, and what a sentence that answers it holds. */
const ASKS_FIGURE: Array<{ asks: RegExp; answers: RegExp }> = [
  {
    asks: new RegExp(String.raw`^how\s+(?:quickly|fast|long|soon|far\s+(?:ahead|in\s+advance)|many\s+${TIME_UNIT})\b`, "iu"),
    answers: new RegExp(String.raw`\b${NUMBER}[\s-]+${TIME_UNIT}`, "iu"),
  },
  { asks: /^how\s+much\b/iu, answers: /[$€£]\s?\d|\d\s?%/u },
];
/** "How quickly does Legal answer" asks for the rule. "How quickly did it", "has it" or "so far" ask what happened. */
const FIRST_VERB_RE = /\b(?:do|does|did|is|are|was|were|has|have|had|can|could|may|might|must|should|will|would)\b/iu;
const RULE_VERB_RE = /^(?:do|does|is|are|can|may|must|should|will)$/iu;
/** Words `askedTerms` leaves out. "Today" and the like it keeps, and no rule holds them. */
const WHEN_RE = /\b(?:last|now)\b/iu;
/** "How long does it run" is about another part, so what answers it can't be told without that part. */
const POINTS_BACK_RE = /\b(?:it|its|they|them|their|theirs|this|that|these|those|there|ones?)\b/iu;
/** Verbs a source words its own way ("Legal aims to respond" for "does Legal answer"). They aren't what a part is about. */
const VERBS_ASIDE = askedTerms("answer cost reply respond run take");
const MIN_SHARED_TERMS = 3;

/** The question's parts, each from its question word on, and the rest: the situation the asker describes. */
function questionParts(question: string): { parts: string[]; situation: string } {
  const parts: string[] = [];
  const situation: string[] = [];
  const opener = new RegExp(`${QUESTION_WORD_RE.source}|${YES_NO_RE.source}`, "giu");
  for (const sentence of question.split(/(?<=[.!?])\s+/u)) {
    const starts = sentence.includes("?") ? [...sentence.matchAll(opener)].map((match) => match.index) : [];
    situation.push(sentence.slice(0, starts[0]));
    starts.forEach((start, at) => {
      parts.push(sentence.slice(start, starts[at + 1]).replace(/^[\s,;:]*(?:(?:and|or|plus|also)\s+)?/iu, ""));
    });
  }
  return { parts, situation: situation.join(" ") };
}

/**
 * Whether a found paragraph answers a part of the question that stands on its own, so the missing parts don't change
 * what it means. A related fact beside a refusal ("Send receipts to Finance" for a gym allowance that doesn't exist)
 * must not pass, so every doubt is a no:
 *
 * - The part asks how long or how much, and the paragraph holds such a figure. Any other count could be of anything.
 * - It asks for the rule, not for what happened: no document here says how many pages came in last week.
 * - It points back at nothing ("how long does it run").
 * - The asker's situation already names what it's about. Else only another part, maybe a missing one, does.
 * - All its words (`VERBS_ASIDE` aside), at least three, stand in the quoted sentence or the one right before it.
 */
function answersOwnPart(question: string, paragraph: string, evidence: CitedRetrievalResult[]): boolean {
  const { parts, situation } = questionParts(question);
  const known = askedTerms(situation);
  const text = withoutMarkers(paragraph);
  const beside = quotedWithSentenceBefore(paragraph, evidence).map(askedTerms);
  return parts.some((part) => {
    const kind = ASKS_FIGURE.find(({ asks }) => asks.test(part));
    if (!kind || !kind.answers.test(text) || POINTS_BACK_RE.test(part) || WHEN_RE.test(part)) return false;
    if (!RULE_VERB_RE.test(FIRST_VERB_RE.exec(part)?.[0] ?? "")) return false;
    const asked = [...askedTerms(part.replace(kind.asks, ""))].filter((term) => !VERBS_ASIDE.has(term));
    return (
      asked.length >= MIN_SHARED_TERMS &&
      asked.some((term) => known.has(term)) &&
      beside.some((terms) => asked.every((term) => terms.has(term)))
    );
  });
}

/** Each place a cited passage holds the paragraph's first sentence, with the sentence before it in the same block. */
function quotedWithSentenceBefore(paragraph: string, evidence: CitedRetrievalResult[]): string[] {
  const labels = new Set(citedMarkerIndexes(paragraph).map((index) => `[${index}]`));
  const first = paragraphClaims(withoutMarkers(paragraph))[0];
  // A table row leans on its header and its neighbours, which no sentence rule reads.
  if (first?.kind !== "sentence") return [];
  return evidence
    .filter((item) => labels.has(item.citationLabel))
    .flatMap((item) => item.text.split(/\n\s*\n/u))
    .flatMap((block) => {
      const sentences = paragraphClaims(block).flatMap((claim) => (claim.kind === "sentence" ? [claim.text] : []));
      return sentences.flatMap((sentence, at) =>
        sentence.includes(first.text) ? [`${sentences[at - 1] ?? ""} ${sentence}`] : [],
      );
    });
}

/** Whether a draft of several paragraphs ends with one that only says there isn't enough evidence. */
export function draftSaysPartMissing(draft: string): boolean {
  const paragraphs = draft.split(/\n\s*\n/u).map((paragraph) => paragraph.trim()).filter(Boolean);
  return paragraphs.length > 1 && modelSignalsInsufficientEvidence(paragraphs.at(-1));
}

export function withoutLastParagraph(draft: string): string {
  return draft.trim().split(/\n\s*\n/u).slice(0, -1).join("\n\n");
}

/** Ends in a colon or a question mark, inside bold or quotes too. */
const LEADS_IN_RE = /[:?][^\p{L}\p{N}]*$/u;

/** The only lead-ins that go: they say where the answer comes from, and nothing about what it says, covers or lacks. */
const EMPTY_LEAD_IN = [
  String.raw`(?:(?:sure|certainly|of course)[,.!] )?here(?:['\u2019]s| is) what (?:i found|the (?:documents say|policy says))(?: in the documents)?(?: about (?:it|this|that))?`,
  String.raw`(?:(?:sure|certainly|of course)[,.!] )?here(?:['\u2019]s| is) the answer`,
  "(?:(?:sure|certainly|of course)[,.!] )?here are the details",
  "i found (?:this|the following)(?: information)?(?: in the documents)?",
  "the documents say(?: this| the following)?",
  "(?:according to|based on|from) the (?:retrieved )?(?:documents|policy)",
  "(?:the |die )?(?:answer|antwort)",
  "hier ist,? was ich(?: dazu)?(?: in den dokumenten)? gefunden habe",
  "hier (?:ist die antwort|sind die details)",
  "(?:das|folgendes) (?:habe ich(?: dazu)?(?: in den dokumenten)? gefunden|steht(?: dazu)? in den dokumenten)",
  "laut (?:den dokumenten|der richtlinie)",
].join("|");
const EMPTY_LEAD_IN_RE = new RegExp(String.raw`(?<=^\s*|\n\s*\n)[*_]*(?:${EMPTY_LEAD_IN})[*_]*[:.]?[*_]*[^\S\n]*\n\s*\n`, "giu");

/** The draft without the model's empty lead-ins ("Here's what I found:"), which cite nothing and would have it refused whole. */
export function withoutEmptyLeadIns(draft: string): string {
  return draft.replace(EMPTY_LEAD_IN_RE, "");
}

/**
 * Whether a line that fails the checks stands above a cited paragraph: one without a citation, or one that leads in to
 * the next. "Superseded caps:" or "If you're a contractor:" changes what follows, and no word list can tell, so what's
 * under it isn't shown without it.
 */
export function unprovenLeadIn(draft: string, grounds: (paragraph: string) => boolean): boolean {
  const paragraphs = attachLabelParagraphs(draft.split(/\n\s*\n/u).map((paragraph) => paragraph.trim()).filter(Boolean));
  const isCited = (paragraph: string) => citedMarkerIndexes(paragraph).length > 0;
  return paragraphs.some(
    (paragraph, at) =>
      (!isCited(paragraph) || LEADS_IN_RE.test(withoutMarkers(paragraph))) &&
      paragraphs.slice(at + 1).some(isCited) &&
      !grounds(paragraph),
  );
}

/** Whether a paragraph quotes a passage it cites. The section's heading grounds a paragraph too, but states no fact. */
function quotesPassage(paragraph: string, evidence: CitedRetrievalResult[]): boolean {
  const labels = new Set(citedMarkerIndexes(paragraph).map((index) => `[${index}]`));
  const cited = evidence.filter((item) => labels.has(item.citationLabel));
  const texts = cited.map((item) => item.text);
  const context = previousChunkPassages(cited, evidence);
  return (
    paragraphClaims(withoutMarkers(paragraph)).some(claimChecker(texts, context)) ||
    quotesFactLine(paragraph, texts, context)
  );
}

/** Whether a checked answer states a fact from a passage it cites: a heading or a lead-in on its own is none. */
export function statesCitedFact(answer: string, evidence: CitedRetrievalResult[]): boolean {
  return attachLabelParagraphs(answer.split(/\n\s*\n/u)).some(
    (paragraph) => quotesPassage(paragraph, evidence) && !LEADS_IN_RE.test(withoutMarkers(paragraph)),
  );
}

/**
 * The paragraphs a draft found before it ended with the not-enough-evidence sentence, or null when the draft is to be
 * refused whole. `grounds` is the finished answer's own check: a paragraph stays exactly as the model wrote it or goes.
 * One whose words all stand in another counts, and shows, once. One that ends in a colon or a question mark only leads in
 * to the next: it shows, since "Never share these:" changes what follows, but doesn't count. Below that bar, only the
 * paragraphs that answer a part of their own are kept. Without one, `sure` is false: they stand in the documents, and
 * whether they answer anything that was asked is still open.
 */
export function foundBeforeMissingPart(
  question: string,
  draft: string,
  evidence: CitedRetrievalResult[],
  grounds: (paragraph: string) => boolean,
): { prose: string; sure: boolean } | null {
  const asked = askedFactCount(question);
  if (asked < 2) return null;
  const paragraphs = attachLabelParagraphs(
    draft.split(/\n\s*\n/u).map((paragraph) => paragraph.trim()).filter(Boolean),
  );
  if (paragraphs.pop() !== BRAIN_NOT_ENOUGH_EVIDENCE) return null;
  if (paragraphs.some(sentenceSignalsInsufficientEvidence) || unprovenLeadIn(draft, grounds)) return null;
  const found = paragraphs
    .filter((paragraph) => grounds(paragraph) && quotesPassage(paragraph, evidence))
    .map((paragraph) => ({ paragraph, words: ` ${normalizeSupportText(withoutMarkers(paragraph))} ` }));
  const different = found.filter(
    ({ words }, at) =>
      !found.some((other, index) => index !== at && other.words.includes(words) && (other.words !== words || index < at)),
  );
  const facts = different.filter(({ paragraph }) => !LEADS_IN_RE.test(withoutMarkers(paragraph)));
  if (facts.length === 0) return null;
  const prose = (kept: typeof found) => kept.map(({ paragraph }) => paragraph).join("\n\n");
  if (asked >= MIN_ASKED_FACTS && facts.length >= MIN_FOUND_PARAGRAPHS) return { prose: prose(different), sure: true };
  const own = facts.filter(({ paragraph }) => answersOwnPart(question, paragraph, evidence));
  if (own.length > 0) return { prose: prose(own), sure: true };
  // A paragraph that fails may say what the others leave out, so an open case shows all the model wrote or nothing.
  return paragraphs.every(grounds) ? { prose: prose(different), sure: false } : null;
}
