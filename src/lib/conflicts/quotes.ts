import type { ConflictSide } from "./types";

const SAME_CHARACTER: Record<string, string> = {
  "\u2018": "'",
  "\u2019": "'",
  "\u201c": '"',
  "\u201d": '"',
  "\u00a0": " ",
};

/** One character out for each one in, so positions in the folded text are positions in the original. */
function fold(text: string): string {
  return text.replace(/[\u2018\u2019\u201c\u201d\u00a0]/gu, (character) => SAME_CHARACTER[character]);
}

/**
 * Finds a quote in the text and returns it as the text writes it, or null when it isn't there word for word. Only
 * line wraps, curly quotes and quotation marks around the whole quote may differ, since models change those.
 */
export function exactQuote(quote: string, text: string): string | null {
  const wanted = fold(quote).trim().replace(/^"([\s\S]*)"$/u, "$1").trim();
  if (!wanted) {
    return null;
  }
  const pattern = wanted
    .split(/\s+/u)
    .map((word) => word.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"))
    .join("\\s+");
  const match = new RegExp(pattern, "u").exec(fold(text));
  return match ? text.slice(match.index, match.index + match[0].length) : null;
}

/** Where a side's quote sits in its document, as [start, end) offsets into the body. */
export function quoteSpan(side: ConflictSide): [number, number] {
  const at = side.passage.content.indexOf(side.quote);
  if (at < 0) {
    throw new Error(`the quote isn't in chunk ${side.passage.chunkId}`);
  }
  const start = side.passage.charStart + at;
  return [start, start + side.quote.length];
}

function sameClause(left: ConflictSide, right: ConflictSide): boolean {
  if (left.passage.documentId !== right.passage.documentId) {
    return false;
  }
  const [leftStart, leftEnd] = quoteSpan(left);
  const [rightStart, rightEnd] = quoteSpan(right);
  return leftStart < rightEnd && rightStart < leftEnd;
}

export type Sides = { a: ConflictSide; b: ConflictSide };

/** Whether two pairs are about the same clash: the same two documents, with overlapping quotes on both sides. */
export function samePair(left: Sides, right: Sides): boolean {
  return (
    (sameClause(left.a, right.a) && sameClause(left.b, right.b)) ||
    (sameClause(left.a, right.b) && sameClause(left.b, right.a))
  );
}

/** Keeps the first of every group of pairs about the same clash, so overlapping chunks report it once. */
export function dedupePairs<Pair extends Sides>(pairs: Pair[]): Pair[] {
  const kept: Pair[] = [];
  for (const pair of pairs) {
    if (!kept.some((earlier) => samePair(earlier, pair))) {
      kept.push(pair);
    }
  }
  return kept;
}
