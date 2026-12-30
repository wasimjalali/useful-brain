import {
  normalizeSupportText,
  paragraphClaims,
  type CitedRetrievalResult,
  type GroundedAnswerParagraph,
} from "./contract";
import { askedTerms } from "./question-terms";

/**
 * A figure no document states, worked out from two that the answer cites (decision 0024). The model only points at the
 * two figures and the operation, on one line of its draft:
 *
 *   CALC: 10 minutes [2] + 10 minutes [2]
 *
 * The line never reaches the reader. The host checks both figures against their passages, does the maths and writes the
 * sentence. A sum needs proof in the quoted sentences that the figures belong together. Without it there's no sum, and
 * the rest of the answer stands as it was.
 */
const CALC = String.raw`(?:CALC|[Cc]alc(?=[*_\x60]*:))(?![\p{L}\p{N}_-])[*_\x60]*`;
/** Figures and a sign right behind the word, which no text of a document has. */
const FIGURES = String.raw`:?[ \t*_\x60]*\n?[ \t*_\x60]*(?:[A-Z]{0,3}[$€£])?\d[^\n]*?(?:[+×]|\s[x-]\s|\][ \t]*[x-])[^\n]*`;
/** A line of its own. The word inside a sentence is the document's. */
const CALC_LINE = new RegExp(String.raw`^[ \t>#*_\x60-]*(?:\d+[.)][ \t]*)?[*_\x60]*${CALC}(?:${FIGURES}|:[^\n]*|[ \t]*$)`, "gmu");
/** Figures written behind a quote's label would cost that quote its proof. They propose nothing. */
const BEHIND_LABEL = new RegExp(String.raw`(?<=\[\d{1,2}\][.*_\x60]*)[ \t*_\x60]+${CALC}${FIGURES}`, "gu");
const EMPTY_FENCE = /^[ \t]*(`{3,})[^\n]*\n\s*\1[ \t]*$/gmu;

/**
 * The draft without its CALC line, however it's marked up, and that line when there's exactly one. A draft that is
 * nothing else is kept.
 */
export function takeCalculation(draft: string): { draft: string; calculation: string | null } {
  const lines = draft.match(CALC_LINE) ?? [];
  const without = draft.replace(CALC_LINE, "\n\n").replace(BEHIND_LABEL, "\n\n");
  if (without === draft) return { draft, calculation: null };
  const rest = without.replace(EMPTY_FENCE, "").replace(/\s*\n\s*\n\s*/gu, "\n\n").trim();
  return { draft: rest || draft, calculation: lines.length === 1 ? lines[0].trim() : null };
}

const PROPOSAL = /^\W*(?:\d+[.)]\s*)?calc\s*:?\s+([^[\]]+?)\s*(\[\d{1,2}\])\s*([+x×-])\s*([^[\]]+?)\s*(\[\d{1,2}\])\.?$/iu;

const NUMBER = String.raw`\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d{1,12}(?:\.\d{1,2})?`;
const WORDS = ["an?|one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const TIME_UNIT = "(?:second|minute|hour|day|week|month|year)";
const TIME = String.raw`((?:(?:business|calendar|working)\s+)?${TIME_UNIT})s?`;
const CURRENCY = "([A-Z]{0,3}[$€£])";

/** `hundredths`: a figure has at most two decimals, so the maths is exact. `unit`: "$", "business day" or what a count counts. */
type Figure = { text: string; hundredths: bigint; kind: "money" | "time" | "count"; unit: string };

function hundredthsOf(number: string): bigint {
  const word = WORDS.findIndex((name) => new RegExp(`^(?:${name})$`, "iu").test(number));
  const [whole, decimals = ""] = number.replaceAll(",", "").split(".");
  return word < 0 ? BigInt(whole + decimals.padEnd(2, "0")) : BigInt((word + 1) * 100);
}

function parseFigure(text: string): Figure | null {
  const money = new RegExp(`^${CURRENCY}(${NUMBER})$`, "u").exec(text);
  if (money) return { text, hundredths: hundredthsOf(money[2]), kind: "money", unit: money[1] };
  const time = new RegExp(`^(${NUMBER})[ -]${TIME}$`, "iu").exec(text);
  if (time) return { text, hundredths: hundredthsOf(time[1]), kind: "time", unit: time[2].toLowerCase() };
  const count = new RegExp(String.raw`^(${NUMBER}) (?:[\p{L}-]+ ){0,2}(\p{L}+?)s?$`, "u").exec(text);
  return count && { text, hundredths: hundredthsOf(count[1]), kind: "count", unit: count[2].toLowerCase() };
}

/** The figures of this kind in a sentence, also those in words, as "1000 minute". */
function figuresIn(sentence: string, { kind, unit }: Figure): string[] {
  if (kind === "money") {
    return [...sentence.matchAll(new RegExp(`${CURRENCY}(${NUMBER})`, "gu"))].map((match) => `${hundredthsOf(match[2])} ${match[1]}`);
  }
  const noun = kind === "time" ? TIME : String.raw`(?:[\p{L}-]+\s+){0,2}?(${unit})s?`;
  const figures = new RegExp(String.raw`(?<![\p{L}\p{N}.,])(${NUMBER}|${WORDS.join("|")})[\s-]+${noun}(?!\p{L})`, "giu");
  return [...sentence.matchAll(figures)].map((match) => `${hundredthsOf(match[1])} ${match[2].toLowerCase()}`);
}

/** An amount as the reader sees it, or null for a part of a cent. */
function written(value: bigint, decimals: number, { kind, unit }: Figure): string | null {
  const digits = value.toString().padStart(decimals + 1, "0");
  const whole = digits.slice(0, -decimals).replace(/\B(?=(?:\d{3})+$)/gu, ",");
  const fraction = digits.slice(-decimals).replace(/0+$/u, "");
  if (kind === "money") {
    return fraction.length > 2 ? null : `${unit}${whole}${fraction && `.${fraction.padEnd(2, "0")}`}`;
  }
  const amount = fraction ? `${whole}.${fraction}` : whole;
  return `${amount} ${unit}${amount === "1" ? "" : "s"}`;
}

/** A sentence of a passage, without emphasis. `run` is the paragraph or the list it stands in, `item` the paragraph or list item. */
type Sentence = { text: string; at: number; run: number; item: number };
/** Where a figure stands in its passage, and what is right before and after it. */
type Place = { label: string; sentence: Sentence; before: string; after: string; passage: Sentence[] };

const LIST_ITEM = /^\s*(?:[-*+•]|\d{1,3}[.)])\s+/u;

/** A passage's sentences. A wrapped line doesn't end one, a list item does, and a table's rows and headings are left out. */
function sentencesOf(passage: string): Sentence[] {
  const blocks: Array<{ text: string; run: number }> = [];
  let run = 0;
  let open = false;
  let inList = false;
  for (const line of passage.split("\n")) {
    const item = LIST_ITEM.test(line);
    if (line.trim() === "" || line.includes("|") || /^\s*#/u.test(line)) {
      open = false;
      inList &&= line.trim() === "";
    } else if (open && !item) {
      blocks[blocks.length - 1].text += ` ${line.trim()}`;
    } else {
      if (!item || !inList) run += 1;
      blocks.push({ text: line.replace(LIST_ITEM, "").trim(), run });
      open = true;
      inList = item;
    }
  }
  return blocks
    .flatMap((block, item) =>
      block.text
        .replace(/[*_`]+/gu, "")
        .split(/(?<=[.!?])\s+/u)
        .map((text) => ({ text, run: block.run, item })),
    )
    .map((sentence, at) => ({ ...sentence, at }));
}

/** Where a passage holds a figure as a whole one: not a piece of "1.5 days", "CA$5", "$5 million" or "5-10 days". */
function placesOf(figure: string, sentence: string): Array<{ before: string; after: string }> {
  const places: Array<{ before: string; after: string }> = [];
  for (let at = sentence.indexOf(figure); at >= 0; at = sentence.indexOf(figure, at + 1)) {
    const before = sentence.slice(0, at);
    const after = sentence.slice(at + figure.length);
    if (!/[\p{L}\p{N}.,$€£–—-]$/u.test(before) && !/^(?:[\p{L}\p{N}%]|[.,–—-]\d|\s*(?:%|(?:thousand|million|billion|[km])\b))/iu.test(after)) {
      places.push({ before, after });
    }
  }
  return places;
}

/** The places of a figure in the passage it cites that a paragraph of the answer, under the same label, quotes. */
function quotedPlaces(
  figure: Figure,
  label: string,
  paragraphs: GroundedAnswerParagraph[],
  evidence: CitedRetrievalResult[],
): Place[] {
  const passage = sentencesOf(evidence.find((item) => item.citationLabel === label)?.text ?? "");
  const key = normalizeSupportText(figure.text);
  const quoted = paragraphs
    .filter((paragraph) => paragraph.citations.includes(label))
    .flatMap((paragraph) => paragraphClaims(paragraph.text))
    .flatMap((claim) => (claim.kind === "sentence" && ` ${claim.text} `.includes(` ${key} `) ? [claim.text] : []));
  return passage.flatMap((sentence) => {
    const words = normalizeSupportText(sentence.text);
    if (!quoted.some((text) => words.includes(text) || text.includes(words))) return [];
    return placesOf(figure.text, sentence.text).map((place) => ({ label, sentence, passage, ...place }));
  });
}

/** What a plain figure follows. Anything else ("about", "every", "than", "3 to", "not for") says that it isn't one. */
const PLAIN = /(?<!\b(?:not|never|longer)\s+)\b(?:after|for|in|within|takes?|lasts?|costs?|is|(?<!(?:min|max)imum\s+)of)\s+$/iu;
/** A figure that comes on top of the one before it. The corpus says "a further"; the other words mean the same. */
const STEP = /\b(?:further|additional|another|extra)\b/iu;
const ON_TOP = new RegExp(`${PLAIN.source.slice(0, -1)}(?:an?\\s+)?${STEP.source}\\s+$`, "iu");
/** Where its sentence, or that sentence's "if" part, has to end, so nothing behind it says whom or what it's for. */
const ENDS = /^(?:[.!]?$|, (?:the|it)\b)/iu;
const POSSIBLE = /\b(?:can|may|might|could)\b/iu;
/** "Leave for managers lasts": only for some. The "for" right before the figure is its lead. */
const NARROWED = /\b(?:for|who|whose|with)\s(?!\s*(?:an?\s+)?(?:further|additional|another|extra)\s+$)/iu;
/** What a count follows. "Within 45 days" is a deadline, not a count. */
const COUNTED = /\b(?:for|takes?|lasts?|is|(?<!(?:min|max)imum\s+)of)\s+$/iu;
const AT_MOST = /\b(?:at most|up to|no more than|maximum of)\s+$/iu;
/** The figure repeats, or what follows opens it again. */
const GOES_ON =
  /^\s+(?:(?:for\s+)?(?:per|each|every)|an?|(?:hour|dai|week|month|quarter|year)ly|annually|at (?:most|least)|of (?:that|those|this|these)|to \d)\b/iu;
/** "30 days of that period": a part of the figure before it. */
const PART_OF = /^\s+of\s+(?:that|those|this|these)\b/iu;
/** The sentence offers a choice, an exception or an average. */
const DOUBTFUL = /\b(?:or|either|unless|instead|except|average)\b/iu;

/** The places, plans and codes a sentence names. A first word only counts when the passage writes it so elsewhere too. */
function namesIn({ sentence, passage }: Place): string {
  const text = passage.map((other) => other.text).join(" ");
  const names = [...sentence.text.matchAll(/(?<![\p{L}\p{N}])\p{Lu}[\p{L}\p{N}-]*(?![$€£])/gu)].filter(
    ({ 0: name, index }) => index > 0 || /\d/u.test(name) || new RegExp(String.raw`[\p{Ll},] ${name}(?![\p{L}\p{N}])`, "u").test(text),
  );
  return [...new Set(names.map(([name]) => name))].sort().join(" ");
}

/** Whether a sentence opens with something that the question or the other sentence names: "Managers get" is about others. */
function isAbout({ before }: Place, question: string, other: Place): boolean {
  const [opens] = askedTerms(before);
  return opens !== undefined && askedTerms(`${question} ${other.sentence.text}`).has(opens);
}

const ASKS_TOTAL = /\b(?:total|altogether|combined|overall|most|least|maximum|minimum)\b/iu;
const ASKS_REST = /\b(?:left|remain(?:s|ing)?|difference)\b/iu;

/** Whether the question asks for a figure of this kind, in this unit when it names one ("how many weeks"). */
function asksFor(question: string, { kind, unit }: Figure): boolean {
  if (kind === "money") return /\b(?:how much|cost|price)\b/iu.test(question) || ASKS_TOTAL.test(question);
  const named = [...question.matchAll(new RegExp(String.raw`\bhow many\s+(?:[\p{L}-]+\s+){0,2}?(${TIME_UNIT})s?\b`, "giu"))];
  return named.length > 0
    ? named.some((match) => unit.endsWith(match[1].toLowerCase()))
    : /\bhow (?:long|soon|quickly|fast|far)\b/iu.test(question) || ASKS_TOTAL.test(question);
}

/**
 * The host's paragraph for a CALC line, or null when any check fails. `paragraphs` are the answer's checked ones, so
 * both figures stand in front of the reader, each in a sentence quoted from the passage it cites.
 */
export function workedOutParagraph(
  calculation: string,
  question: string,
  paragraphs: GroundedAnswerParagraph[],
  evidence: CitedRetrievalResult[],
): GroundedAnswerParagraph | null {
  const proposal = PROPOSAL.exec(calculation.replace(/[*_`]+/gu, "").trim());
  if (!proposal) return null;
  const [, leftText, leftLabel, sign, rightText, rightLabel] = proposal;
  const left = parseFigure(leftText);
  const right = parseFigure(rightText);
  if (!left || !right) return null;
  // Two documents are two rules: an old and a new policy, or two processes that only look alike.
  const documents = [leftLabel, rightLabel].map((label) => evidence.find((item) => item.citationLabel === label)?.documentId);
  if (!documents[0] || documents[0] !== documents[1]) return null;

  for (const a of quotedPlaces(left, leftLabel, paragraphs, evidence)) {
    for (const b of quotedPlaces(right, rightLabel, paragraphs, evidence)) {
      if (DOUBTFUL.test(a.sentence.text) || DOUBTFUL.test(b.sentence.text) || namesIn(a) !== namesIn(b)) continue;
      const sum =
        sign === "+" || sign === "-"
          ? chained(left, a, sign, right, b, question)
          : (multiplied(left, a, right, b, question) ?? multiplied(right, b, left, a, question));
      if (!sum || !asksFor(question, sum.unit)) continue;
      // A result the answer already states needs no second telling.
      if (paragraphs.some(({ text }) => placesOf(sum.result, text.replace(/[*_`]+/gu, "")).length > 0)) return null;
      return {
        text: `Worked out from the figures above: ${sum.terms} = ${sum.result}.`,
        citations: [...new Set([leftLabel, rightLabel])].sort((x, y) => Number(x.slice(1, -1)) - Number(y.slice(1, -1))),
        kind: "worked_out",
      };
    }
  }
  return null;
}

type Sum = { terms: string; result: string; unit: Figure };

/**
 * Two figures in one paragraph or list, each the only one in a sentence of its own, where the second says how it relates
 * to the first: "a further 10 minutes" comes on top, "30 days of that period" is a part.
 */
function chained(left: Figure, a: Place, sign: string, right: Figure, b: Place, question: string): Sum | null {
  const related =
    sign === "+"
      ? ON_TOP.test(b.before) &&
        ENDS.test(b.after) &&
        isAbout(b, question, a) &&
        !NARROWED.test(b.before) &&
        ![a, b].some(({ before }) => POSSIBLE.test(before))
      : PART_OF.test(b.after) && ASKS_REST.test(question);
  if (!related || !PLAIN.test(a.before) || GOES_ON.test(a.after) || STEP.test(a.sentence.text)) return null;
  if (left.kind === "count" || left.kind !== right.kind || left.unit !== right.unit || a.label !== b.label) return null;
  if (a.sentence.run !== b.sentence.run || a.sentence.at >= b.sentence.at) return null;
  if (figuresIn(a.sentence.text, left).length !== 1 || figuresIn(b.sentence.text, left).length !== 1) return null;
  const others = a.passage.filter(({ run, at }) => run === a.sentence.run && at !== a.sentence.at && at !== b.sentence.at);
  // Anything else there that is timed, costs money or comes on top may be a step this sum leaves out.
  const measured = left.kind === "money" ? /[$€£]/u : new RegExp(String.raw`\b${TIME_UNIT}s?\b`, "iu");
  if (others.some((other) => STEP.test(other.text) || (measured.test(other.text) && !restates(other, left, a, b)))) return null;
  // So may a sentence without a figure that the question is about: "to the VP" when these two only reach the manager.
  const told = askedTerms(`${a.sentence.text} ${b.sentence.text}`);
  const untold = askedTerms(others.flatMap(({ at, text }) => (at > a.sentence.at && at < b.sentence.at ? [] : [text])).join(" "));
  if ([...askedTerms(question)].some((term) => untold.has(term) && !told.has(term))) return null;
  const value = sign === "+" ? left.hundredths + right.hundredths : left.hundredths - right.hundredths;
  const amounts = [left.hundredths, right.hundredths, value].map((amount) => written(amount, 2, left));
  return value > 0 ? { terms: `${amounts[0]} ${sign} ${amounts[1]}`, result: amounts[2]!, unit: left } : null;
}

/**
 * Whether a sentence only tells the first figure again: the rule that the first one follows up ("must acknowledge a page
 * within 10 minutes. A page that is not ..."), or its own list item in words ("2 hours. ... waits two hours").
 */
function restates(other: Sentence, left: Figure, a: Place, b: Place): boolean {
  if (figuresIn(other.text, left).some((figure) => figure !== `${left.hundredths} ${left.unit}`)) return false;
  const [opens] = askedTerms(a.before);
  return other.at < a.sentence.at
    ? askedTerms(other.text).has(opens)
    : other.item === a.sentence.item && other.item !== b.sentence.item && !/\d/u.test(other.text);
}

/** Whether the rate names the thing counted: "$400 a week" and "3 weeks", "a flat payout of $2,500" and "5 payouts". */
function ratePer({ before, after }: Place, { unit }: Figure): boolean {
  return (
    // "$60 a day for each person" is a rate for two things.
    (new RegExp(String.raw`^\s+(?:for\s+)?(?:per|an?|each|every)\s+${unit}s?(?![\p{L}\p{N}])(?!.*\b(?:per|each|every)\b)`, "iu").test(after) &&
      !/\b(?:per|each|every)\b/iu.test(before)) ||
    new RegExp(String.raw`(?<![\p{L}\p{N}])an?\s+(?:[\p{L}-]+\s+)?${unit}\s+of\s+$`, "iu").test(before)
  );
}

function multiplied(rate: Figure, at: Place, count: Figure, counted: Place, question: string): Sum | null {
  if (rate.kind === "count" || count.kind === "money" || !ratePer(at, count) || GOES_ON.test(counted.after)) return null;
  if (!isAbout(counted, question, at)) return null;
  // Of its own unit: "30 minutes a day" holds a day too.
  const alone = (figure: Figure, { sentence }: Place) =>
    figuresIn(sentence.text, figure).filter((other) => other.endsWith(` ${figure.unit}`)).length === 1;
  if (!alone(rate, at) || !alone(count, counted)) return null;
  const limited = [at, counted].some(({ before }) => AT_MOST.test(before));
  if (!AT_MOST.test(at.before) && !PLAIN.test(at.before)) return null;
  if (!AT_MOST.test(counted.before) && !COUNTED.test(counted.before)) return null;
  const amounts = [written(rate.hundredths, 2, rate), written(rate.hundredths * count.hundredths, 4, rate)];
  if (amounts.includes(null)) return null;
  const times = count.kind === "time" ? written(count.hundredths, 2, count) : count.text;
  return { terms: `${amounts[0]} × ${times}`, result: `${limited ? "at most " : ""}${amounts[1]}`, unit: rate };
}
