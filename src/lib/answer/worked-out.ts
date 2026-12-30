import {
  normalizeSupportText,
  paragraphClaims,
  type CitedRetrievalResult,
  type GroundedAnswerParagraph,
} from "./contract";

/**
 * A figure no document states, worked out from two that the answer cites (decision 0024). The model only points at the
 * two figures and the operation, on one line of its draft:
 *
 *   CALC: 10 minutes [2] + 10 minutes [2]
 *
 * The line never reaches the reader. The host checks both figures against their passages, does the maths and writes the
 * sentence. Any doubt means no sentence, and the rest of the answer stands as it was.
 */
const CALC_LINE = /\s*^[^\p{L}\p{N}\n]*CALC:.*$\s*/gmu;

/** The draft without its CALC line, and that line when there's exactly one. A draft that is nothing else is kept. */
export function takeCalculation(draft: string): { draft: string; calculation: string | null } {
  const lines = draft.match(CALC_LINE);
  if (!lines) return { draft, calculation: null };
  return {
    draft: draft.replace(CALC_LINE, "\n\n").trim() || draft,
    calculation: lines.length === 1 ? lines[0].trim() : null,
  };
}

const PROPOSAL = /^CALC:\s+([^[\]]+?)\s+(\[\d{1,2}\])\s+([+x×-])\s+([^[\]]+?)\s+(\[\d{1,2}\])$/u;

const NUMBER = String.raw`\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d{1,12}(?:\.\d{1,2})?`;
const TIME_UNIT = "second|minute|hour|day|week|month|year";
const DAY_KIND = "business|calendar|working";
const MONEY = new RegExp(String.raw`^([A-Z]{0,3}[$€£])(${NUMBER})$`, "u");
const TIME = new RegExp(String.raw`^(${NUMBER})[ -](?:(${DAY_KIND}) )?(${TIME_UNIT})s?$`, "iu");
const COUNT = new RegExp(String.raw`^(${NUMBER}) ((?:[\p{L}-]+ ){0,2}[\p{L}-]+)$`, "u");

/** `hundredths`: every figure has at most two decimals, so the maths is exact. `unit` is compared as a whole. */
type Figure = {
  text: string;
  hundredths: bigint;
  kind: "money" | "time" | "count";
  unit: string;
  /** The thing counted, singular, and which kind of day it is: "business day" is "day" and "business". */
  noun: string;
  dayKind: string;
};

function singular(word: string): string {
  return word.toLowerCase().replace(/ies$/u, "y").replace(/(?<![siu])s$/u, "");
}

function hundredthsOf(number: string): bigint {
  const [whole, decimals = ""] = number.replaceAll(",", "").split(".");
  return BigInt(whole + decimals.padEnd(2, "0"));
}

function parseFigure(text: string): Figure | null {
  const money = MONEY.exec(text);
  if (money) {
    return { text, hundredths: hundredthsOf(money[2]), kind: "money", unit: money[1], noun: "", dayKind: "" };
  }
  const time = TIME.exec(text);
  if (time) {
    const [dayKind, noun] = [(time[2] ?? "").toLowerCase(), time[3].toLowerCase()];
    return { text, hundredths: hundredthsOf(time[1]), kind: "time", unit: `${dayKind} ${noun}`.trim(), noun, dayKind };
  }
  const count = COUNT.exec(text);
  if (!count) return null;
  return { text, hundredths: hundredthsOf(count[1]), kind: "count", unit: count[2], noun: singular(count[2].split(" ").at(-1)!), dayKind: "" };
}

/** A figure as the reader sees it, or null for a part of a cent. */
function written(value: bigint, decimals: number, { kind, unit }: Figure): string | null {
  const digits = value.toString().padStart(decimals + 1, "0");
  const whole = digits.slice(0, -decimals).replace(/\B(?=(?:\d{3})+$)/gu, ",");
  const fraction = digits.slice(-decimals).replace(/0+$/u, "");
  if (kind === "money") {
    return fraction.length > 2 ? null : `${unit}${whole}${fraction && `.${fraction.padEnd(2, "0")}`}`;
  }
  const amount = fraction ? `${whole}.${fraction}` : whole;
  return kind === "time" ? `${amount} ${unit}${amount === "1" ? "" : "s"}` : `${amount} ${unit}`;
}

/** Where a figure stands in its passage: its sentence without emphasis, and what is right before and after it. */
type Place = { label: string; sentence: string; before: string; after: string; bullet: boolean; passage: string };

const BULLET = /^\s*[-*+•]\s+/u;
const NUMBERED = /^\s*\d{1,3}[.)]\s+/u;

/** A passage's sentences. A list item and a paragraph end one, a wrapped line doesn't, and a table's rows are left out. */
function sentencesOf(passage: string): Array<{ sentence: string; bullet: boolean }> {
  const blocks: Array<{ text: string; bullet: boolean }> = [];
  let open = false;
  for (const line of passage.split("\n")) {
    const bullet = BULLET.test(line);
    if (line.trim() === "" || line.includes("|") || /^\s*#/u.test(line)) {
      open = false;
    } else if (open && !bullet && !NUMBERED.test(line)) {
      blocks[blocks.length - 1].text += ` ${line.trim()}`;
    } else {
      blocks.push({ text: line.replace(BULLET, "").replace(NUMBERED, "").trim(), bullet });
      open = true;
    }
  }
  return blocks.flatMap(({ text, bullet }) =>
    text
      .replace(/[*_`]+/gu, "")
      .split(/(?<=[.!?])\s+/u)
      .map((sentence) => ({ sentence, bullet })),
  );
}

/** Where a passage holds a figure as a whole one: not a piece of "1.5 days", "CA$5", "$5 million" or "5-10 days". */
function placesOf(figure: string, sentence: string): Array<{ before: string; after: string }> {
  const places: Array<{ before: string; after: string }> = [];
  for (let at = sentence.indexOf(figure); at >= 0; at = sentence.indexOf(figure, at + 1)) {
    const before = sentence.slice(0, at);
    const after = sentence.slice(at + figure.length);
    if (!/[\p{L}\p{N}.,$€£–—-]$/u.test(before) && !/^(?:[\p{L}\p{N}%]|[.,]\d|\s*(?:%|(?:thousand|million|billion|[km])\b))/iu.test(after)) {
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
  const passage = evidence.find((item) => item.citationLabel === label)?.text;
  if (!passage) return [];
  const key = normalizeSupportText(figure.text);
  const quoted = paragraphs
    .filter((paragraph) => paragraph.citations.includes(label))
    .flatMap((paragraph) => paragraphClaims(paragraph.text))
    .flatMap((claim) => (claim.kind === "sentence" && ` ${claim.text} `.includes(` ${key} `) ? [claim.text] : []));
  return sentencesOf(passage).flatMap(({ sentence, bullet }) => {
    const words = normalizeSupportText(sentence);
    if (!quoted.some((text) => words.includes(text) || text.includes(words))) return [];
    return placesOf(figure.text, sentence).map((place) => ({ label, sentence, bullet, passage, ...place }));
  });
}

const AT_MOST = /\b(?:at most|up to|no more than|not more than|maximum of)\s+$/iu;
const AT_LEAST = /\b(?:at least|no less than|not less than|minimum of)\s+$/iu;
/** An estimate, an open limit, an average or how often something happens: no figure to work with. */
const VAGUE =
  /\b(?:about|around|approximately|approx\.?|roughly|nearly|almost|over|under|above|below|than|every|each|averages?|average of)\s+$/iu;
const RANGE_BEFORE = /\d[\d.,]*(?:\s*(?:\p{L}+\s+){0,2}(?:to|or|[-–—])|\s+and)\s*$/u;
const RANGE_AFTER = /^\s*(?:to|[-–—])\s*[$€£]?\d/u;
const RATE_AFTER = /^\s+(?:per|an?|each|every)\b/iu;
/** The sentence sets its figure against another rule or a choice, so it may not be the one that applies. */
const OTHER_RULE = /\b(?:instead|previously|formerly|no longer|used to|whichever|either|alternatively|unless|except)\b|\bor\b.*\d/iu;

type Limit = "" | "at most " | "at least ";

/** Whether a figure is exact or a limit, or null when its sentence leaves it in doubt. */
function limitOf({ sentence, before, after }: Place): Limit | null {
  if (OTHER_RULE.test(sentence) || RANGE_BEFORE.test(before) || RANGE_AFTER.test(after)) return null;
  if (AT_MOST.test(before)) return "at most ";
  if (AT_LEAST.test(before)) return "at least ";
  return VAGUE.test(before) ? null : "";
}

/**
 * The places, plans and codes a sentence names. Its first word has a capital anyway, so it only counts when the passage
 * also writes it with one inside a sentence.
 */
function namesIn({ sentence, passage }: Place): Set<string> {
  const names = new Set<string>();
  for (const match of sentence.matchAll(/(?<![\p{L}\p{N}])\p{Lu}[\p{L}\p{N}-]*(?![$€£])/gu)) {
    const [name] = match;
    if (match.index > 0 || /\d/u.test(name) || new RegExp(String.raw`[\p{Ll},] ${name}(?![\p{L}\p{N}])`, "u").test(passage)) {
      names.add(name);
    }
  }
  return names;
}

/**
 * Whether two sentences may state alternatives or one rule twice, so that their figures don't belong together: one
 * sentence that two passages share, two bullets of a list, or each naming something the other doesn't ("Dublin" and
 * "Denver", "P1" and "P2").
 */
function mayBeAlternatives(left: Place, right: Place): boolean {
  if (left.sentence === right.sentence) return left.label !== right.label || left.before === right.before;
  if (left.bullet && right.bullet) return true;
  const [a, b] = [namesIn(left), namesIn(right)];
  return [...a].some((name) => !b.has(name)) && [...b].some((name) => !a.has(name));
}

/** "a further 10 minutes": says that one figure comes on top of another. */
const ON_TOP = /\b(?:further|another|additional|extra)\s+$/iu;

/** Whether the rate is paid or spent per thing counted: "$400 a week" and "3 weeks", "a flat payout of $2,500" and "5 payouts". */
function ratePer({ before, after }: Place, { noun, dayKind }: Figure): boolean {
  const things = String.raw`(?:per|an?|each|every)\s+((?:[\p{L}-]+\s+){0,2})${noun}s?`;
  const words =
    new RegExp(String.raw`^\s+(?:for\s+)?${things}(?![\p{L}\p{N}])`, "iu").exec(after) ??
    new RegExp(String.raw`(?<![\p{L}\p{N}])${things}\s+of\s+$`, "iu").exec(before);
  if (!words) return false;
  return (new RegExp(DAY_KIND, "iu").exec(words[1])?.[0].toLowerCase() ?? "") === dayKind;
}

const ASKS_TOTAL = /\b(?:total|altogether|combined|overall|most|least|maximum|minimum)\b/iu;

/** Whether the question asks for a figure of this kind, in this unit when it names one ("how many weeks"). */
function asksFor(question: string, { kind, noun }: Figure): boolean {
  if (kind === "money") return /\b(?:how much|cost|price)\b/iu.test(question) || ASKS_TOTAL.test(question);
  const named = [...question.matchAll(new RegExp(String.raw`\bhow many\s+(?:[\p{L}-]+\s+){0,2}?(${TIME_UNIT})s?\b`, "giu"))];
  return named.length > 0
    ? named.some((match) => match[1].toLowerCase() === noun)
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
  const proposal = PROPOSAL.exec(calculation);
  if (!proposal) return null;
  const [, leftText, leftLabel, sign, rightText, rightLabel] = proposal;
  const left = parseFigure(leftText);
  const right = parseFigure(rightText);
  if (!left || !right) return null;
  // Two documents are two rules: an old and a new policy, or two processes that only look alike.
  const documents = [leftLabel, rightLabel].map((label) => evidence.find((item) => item.citationLabel === label)?.documentId);
  if (!documents[0] || documents[0] !== documents[1]) return null;

  const leftPlaces = quotedPlaces(left, leftLabel, paragraphs, evidence);
  const rightPlaces = quotedPlaces(right, rightLabel, paragraphs, evidence);
  const pairs = leftPlaces.flatMap((a) => rightPlaces.map((b) => [a, b] as const)).filter(([a, b]) => !mayBeAlternatives(a, b));
  for (const [a, b] of pairs) {
    const sum = sign === "+" || sign === "-" ? added(left, a, right, b, sign) : (multiplied(left, a, right, b) ?? multiplied(right, b, left, a));
    if (!sum || !asksFor(question, sum.unit)) continue;
    // A result the answer already states needs no second telling.
    if (paragraphs.some(({ text }) => placesOf(sum.result, text.replace(/[*_`]+/gu, "")).length > 0)) return null;
    return {
      text: `Worked out from the figures above: ${sum.terms} = ${sum.limit}${sum.result}.`,
      citations: [...new Set([leftLabel, rightLabel])].sort((x, y) => Number(x.slice(1, -1)) - Number(y.slice(1, -1))),
      kind: "worked_out",
    };
  }
  return null;
}

type Sum = { terms: string; limit: Limit; result: string; unit: Figure };

function added(left: Figure, a: Place, right: Figure, b: Place, sign: "+" | "-"): Sum | null {
  if (left.kind === "count" || left.kind !== right.kind || left.unit !== right.unit) return null;
  if (RATE_AFTER.test(a.after) || RATE_AFTER.test(b.after)) return null;
  const limits = [limitOf(a), limitOf(b)];
  if (limits.includes(null)) return null;
  const [limit, other] = limits as Limit[];
  // "At least 5" and "at most 2" add up to neither, and a limit taken away turns round.
  if (limit && other && limit !== other) return null;
  if (sign === "-" && (limit || other || left.hundredths <= right.hundredths)) return null;
  // The same figure twice is most often one rule said twice.
  if (left.hundredths === right.hundredths && !ON_TOP.test(a.before) && !ON_TOP.test(b.before)) return null;
  const value = sign === "+" ? left.hundredths + right.hundredths : left.hundredths - right.hundredths;
  const [first, second, result] = [left.hundredths, right.hundredths, value].map((amount) => written(amount, 2, left));
  return first && second && result ? { terms: `${first} ${sign} ${second}`, limit: limit || other, result, unit: left } : null;
}

function multiplied(rate: Figure, at: Place, count: Figure, counted: Place): Sum | null {
  if (rate.kind === "count" || count.kind === "money" || !ratePer(at, count) || RATE_AFTER.test(counted.after)) return null;
  const limits = [limitOf(at), limitOf(counted)];
  if (limits.includes(null)) return null;
  const [limit, other] = limits as Limit[];
  if (limit && other && limit !== other) return null;
  const [first, second, result] = [
    written(rate.hundredths, 2, rate),
    written(count.hundredths, 2, count),
    written(rate.hundredths * count.hundredths, 4, rate),
  ];
  return first && second && result ? { terms: `${first} × ${second}`, limit: limit || other, result, unit: rate } : null;
}
