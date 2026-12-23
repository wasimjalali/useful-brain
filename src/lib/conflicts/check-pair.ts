import type { ConflictDetectorConfig } from "./config";
import { verifyRequest } from "./prompts";
import { exactQuote } from "./quotes";
import { readReplyObject } from "./reply";
import type { CandidatePair, ConflictDocument, ConflictModel, ConflictSide, ModelReply } from "./types";

/** Longest line shown, so it stays under 80 characters. */
const MAX_DIFFERENCE = 79;

/** Why a pair isn't a conflict. All but "model" are host checks that overrule the model's yes. */
export type ClearReason = "model" | "misquoted" | "no_shared_situation" | "equal_claims" | "both_possible";

export type PairCheck =
  | {
      status: "conflict";
      a: ConflictSide;
      b: ConflictSide;
      /** One short plain line naming what differs. */
      difference: string;
      /** The situation both clauses cover. */
      situation: string;
    }
  | { status: "clear"; reason: ClearReason }
  /** The model's reply couldn't be read. Neither a conflict nor clear. */
  | { status: "unchecked" };

/** Stage 2: whether one candidate pair is a real conflict, read with its surrounding text. */
export async function checkPair(input: {
  pair: CandidatePair;
  documents: { a: ConflictDocument; b: ConflictDocument };
  model: ConflictModel;
  config: Pick<ConflictDetectorConfig, "clausesAround" | "verifyMaxTokens" | "votes">;
  signal?: AbortSignal;
}): Promise<PairCheck> {
  const { pair, documents, model, config, signal } = input;
  const options = { clausesAround: config.clausesAround, maxTokens: config.verifyMaxTokens };
  const a = { side: pair.a, document: documents.a };
  const b = { side: pair.b, document: documents.b };

  const first = readVerdict(await model(verifyRequest(a, b, options), signal), pair.a, pair.b);
  if (first.status !== "conflict" || config.votes === 1) {
    return first;
  }
  signal?.throwIfAborted();
  const second = readVerdict(await model(verifyRequest(b, a, options), signal), pair.b, pair.a);
  return second.status === "conflict" ? first : second;
}

const NOTHING = /^(?:none|no|n\/?a|null|unknown|not applicable|no (?:shared|such|common|overlapping|realistic) .*)[.!]?$/iu;

function sameClaim(left: string, right: string): boolean {
  const words = (text: string) => (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(" ");
  return words(left) === words(right);
}

function readVerdict(reply: ModelReply, sideA: ConflictSide, sideB: ConflictSide): PairCheck {
  const verdict = readReplyObject(reply);
  if (!verdict || typeof verdict.conflict !== "boolean") {
    return { status: "unchecked" };
  }
  if (!verdict.conflict) {
    return { status: "clear", reason: "model" };
  }
  const { situation, a_requires, b_requires, both_possible, quote_a, quote_b, difference } = verdict;
  if (
    typeof situation !== "string" ||
    typeof a_requires !== "string" ||
    typeof b_requires !== "string" ||
    typeof both_possible !== "string" ||
    typeof quote_a !== "string" ||
    typeof quote_b !== "string" ||
    typeof difference !== "string"
  ) {
    return { status: "unchecked" };
  }
  if (!situation.trim() || NOTHING.test(situation.trim())) {
    return { status: "clear", reason: "no_shared_situation" };
  }
  if (/^\W*yes\b/iu.test(both_possible)) {
    return { status: "clear", reason: "both_possible" };
  }
  const quoteA = exactQuote(quote_a, sideA.passage.content);
  const quoteB = exactQuote(quote_b, sideB.passage.content);
  if (quoteA === null || quoteB === null) {
    return { status: "clear", reason: "misquoted" };
  }
  if (sameClaim(a_requires, b_requires) || sameClaim(quoteA, quoteB)) {
    return { status: "clear", reason: "equal_claims" };
  }
  const line = differenceLine(difference);
  if (line === null) {
    return { status: "unchecked" };
  }
  return {
    status: "conflict",
    a: { passage: sideA.passage, quote: quoteA },
    b: { passage: sideB.passage, quote: quoteB },
    difference: line,
    situation: situation.trim(),
  };
}

/** The line without em dashes, cut at a word when it's too long to show. Null when it's empty. */
function differenceLine(raw: string): string | null {
  const line = raw
    .replace(/\s*\u2014\s*/gu, ", ")
    .replace(/\s+/gu, " ")
    .trim();
  if (line.length <= MAX_DIFFERENCE) {
    return line || null;
  }
  const cut = line.slice(0, MAX_DIFFERENCE);
  return `${cut.slice(0, cut.lastIndexOf(" ")).replace(/[\s,;:.]+$/u, "")}\u2026`;
}
