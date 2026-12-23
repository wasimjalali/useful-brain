import { mapConcurrent } from "./concurrency";
import type { ConflictDetectorConfig } from "./config";
import { screenRequest, type PassagePair } from "./prompts";
import { dedupePairs, exactQuote } from "./quotes";
import { readReplyObject } from "./reply";
import type { CandidatePair, ConflictModel, ConflictPassage, ModelReply } from "./types";

export type Neighbour = { passage: ConflictPassage; score: number };

/**
 * The passages closest in meaning to one passage, best first, at most `limit`. It must return only what the person
 * running the scan may read. Hits in the passage's own document are dropped here, so leave them out to use the limit
 * fully.
 */
export type NeighbourLookup = (
  passage: ConflictPassage,
  limit: number,
  signal?: AbortSignal,
) => Promise<Neighbour[]>;

export type CandidateScan = {
  candidates: CandidatePair[];
  /** Pairs the model's reply couldn't be read for. They're unchecked, not clear. */
  unchecked: PassagePair[];
  /** Passage pairs sent to the screen. */
  screened: PassagePair[];
  /** Pairs above the similarity floor that `maxPairs` left out. They weren't checked. */
  overLimit: number;
  /** Clashes the screen named with a quote that isn't in its passage. */
  misquoted: number;
};

type ScreenConfig = Pick<
  ConflictDetectorConfig,
  "neighbours" | "similarityFloor" | "maxPairs" | "pairsPerCall" | "screenMaxTokens" | "concurrency"
>;

/** Stage 1: pairs of clauses in two different documents that may contradict each other. Cheap, and wrong often. */
export async function findCandidatePairs(input: {
  passages: ConflictPassage[];
  neighbours: NeighbourLookup;
  model: ConflictModel;
  config: ScreenConfig;
  signal?: AbortSignal;
}): Promise<CandidateScan> {
  const { config, signal } = input;
  const near = await mapConcurrent(input.passages, config.concurrency, async (passage) => {
    signal?.throwIfAborted();
    return { passage, hits: await input.neighbours(passage, config.neighbours, signal) };
  });
  const byPair = new Map<string, PassagePair & { rank: number }>();
  for (const { passage, hits } of near) {
    const elsewhere = hits.filter(
      (hit) => hit.passage.documentId !== passage.documentId && hit.score >= config.similarityFloor,
    );
    for (const [rank, hit] of elsewhere.entries()) {
      const [a, b] = passage.chunkId < hit.passage.chunkId ? [passage, hit.passage] : [hit.passage, passage];
      const key = JSON.stringify([a.chunkId, b.chunkId]);
      byPair.set(key, { a, b, score: hit.score, rank: Math.min(rank, byPair.get(key)?.rank ?? rank) });
    }
  }
  // Every passage's closest neighbour comes before anyone's second. Ordering by score alone would let topics that
  // many documents cover push out a clash on a rare one.
  const ranked = [...byPair.values()].sort(
    (left, right) =>
      left.rank - right.rank ||
      right.score - left.score ||
      left.a.chunkId.localeCompare(right.a.chunkId) ||
      left.b.chunkId.localeCompare(right.b.chunkId),
  );
  const screened = ranked.slice(0, config.maxPairs);

  const batches: PassagePair[][] = [];
  for (let index = 0; index < screened.length; index += config.pairsPerCall) {
    batches.push(screened.slice(index, index + config.pairsPerCall));
  }
  const replies = await mapConcurrent(batches, config.concurrency, async (pairs) => {
    signal?.throwIfAborted();
    const reply = await input.model(screenRequest(pairs, config.screenMaxTokens), signal);
    return { pairs, clashes: readClashes(reply, pairs) };
  });

  const found: CandidatePair[] = [];
  const unchecked: PassagePair[] = [];
  let misquoted = 0;
  for (const { pairs, clashes } of replies) {
    if (clashes === null) {
      unchecked.push(...pairs);
      continue;
    }
    for (const { pair, quoteA, quoteB } of clashes) {
      const a = exactQuote(quoteA, pair.a.content);
      const b = exactQuote(quoteB, pair.b.content);
      if (a === null || b === null) {
        misquoted += 1;
        continue;
      }
      found.push({ a: { passage: pair.a, quote: a }, b: { passage: pair.b, quote: b }, score: pair.score });
    }
  }
  return {
    candidates: dedupePairs(found),
    unchecked,
    screened,
    overLimit: ranked.length - screened.length,
    misquoted,
  };
}

/** The clashes a screening reply names, or null when any part of it isn't in the shape we asked for. */
function readClashes(
  reply: ModelReply,
  pairs: PassagePair[],
): Array<{ pair: PassagePair; quoteA: string; quoteB: string }> | null {
  const clashes = readReplyObject(reply)?.clashes;
  if (!Array.isArray(clashes)) {
    return null;
  }
  const read = [];
  for (const entry of clashes as unknown[]) {
    const clash = (entry ?? {}) as { pair?: unknown; quote_a?: unknown; quote_b?: unknown };
    const pair = typeof clash.pair === "number" ? pairs[clash.pair - 1] : undefined;
    if (!pair || typeof clash.quote_a !== "string" || typeof clash.quote_b !== "string") {
      return null;
    }
    read.push({ pair, quoteA: clash.quote_a, quoteB: clash.quote_b });
  }
  return read;
}
