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

/** What ranking needs of a passage: which one it is and whose. */
type PassageRef = { chunkId: string; documentId: string };
export type NearHits = PassageRef & { hits: Array<PassageRef & { score: number }> };
/** Two passages by chunk id, in id order. */
export type RankedPair = { a: string; b: string; score: number };

/**
 * The passage pairs to screen, at most `maxPairs`, and how many it left out. Every passage's closest neighbour comes
 * before anyone's second: ordering by score alone would let topics that many documents cover push out a clash on a
 * rare one.
 */
export function rankPairs(
  near: NearHits[],
  config: Pick<ConflictDetectorConfig, "similarityFloor" | "maxPairs">,
): { pairs: RankedPair[]; overLimit: number } {
  const byPair = new Map<string, RankedPair & { rank: number }>();
  for (const { chunkId, documentId, hits } of near) {
    const elsewhere = hits.filter((hit) => hit.documentId !== documentId && hit.score >= config.similarityFloor);
    for (const [rank, hit] of elsewhere.entries()) {
      const [a, b] = chunkId < hit.chunkId ? [chunkId, hit.chunkId] : [hit.chunkId, chunkId];
      const key = JSON.stringify([a, b]);
      byPair.set(key, { a, b, score: hit.score, rank: Math.min(rank, byPair.get(key)?.rank ?? rank) });
    }
  }
  const ranked = [...byPair.values()].sort(
    (left, right) =>
      left.rank - right.rank ||
      right.score - left.score ||
      left.a.localeCompare(right.a) ||
      left.b.localeCompare(right.b),
  );
  const pairs = ranked.slice(0, config.maxPairs).map(({ a, b, score }) => ({ a, b, score }));
  return { pairs, overLimit: ranked.length - pairs.length };
}

/** Asks the model which of these pairs may clash, several to a call. Overlapping chunks can name one clash twice. */
export async function screenPairs(input: {
  pairs: PassagePair[];
  model: ConflictModel;
  config: Pick<ConflictDetectorConfig, "pairsPerCall" | "screenMaxTokens" | "concurrency">;
  signal?: AbortSignal;
}): Promise<
  Pick<CandidateScan, "candidates" | "unchecked" | "misquoted"> & {
    /** The pairs behind `misquoted`: part of what the model said about them is lost, so they aren't fully answered. */
    misquotedPairs: PassagePair[];
  }
> {
  const { pairs, config, signal } = input;
  const batches: PassagePair[][] = [];
  for (let index = 0; index < pairs.length; index += config.pairsPerCall) {
    batches.push(pairs.slice(index, index + config.pairsPerCall));
  }
  const replies = await mapConcurrent(batches, config.concurrency, async (batch) => {
    signal?.throwIfAborted();
    const reply = await input.model(screenRequest(batch, config.screenMaxTokens), signal);
    return { batch, clashes: readClashes(reply, batch) };
  });

  const candidates: CandidatePair[] = [];
  const unchecked: PassagePair[] = [];
  const misquotedPairs: PassagePair[] = [];
  for (const { batch, clashes } of replies) {
    if (clashes === null) {
      unchecked.push(...batch);
      continue;
    }
    for (const { pair, quoteA, quoteB } of clashes) {
      const a = exactQuote(quoteA, pair.a.content);
      const b = exactQuote(quoteB, pair.b.content);
      if (a === null || b === null) {
        misquotedPairs.push(pair);
        continue;
      }
      candidates.push({ a: { passage: pair.a, quote: a }, b: { passage: pair.b, quote: b }, score: pair.score });
    }
  }
  return { candidates, unchecked, misquoted: misquotedPairs.length, misquotedPairs };
}

/** Stage 1: pairs of clauses in two different documents that may contradict each other. Cheap, and wrong often. */
export async function findCandidatePairs(input: {
  passages: ConflictPassage[];
  neighbours: NeighbourLookup;
  model: ConflictModel;
  config: ScreenConfig;
  signal?: AbortSignal;
}): Promise<CandidateScan> {
  const { config, model, signal } = input;
  const byId = new Map<string, ConflictPassage>();
  const near = await mapConcurrent(input.passages, config.concurrency, async (passage): Promise<NearHits> => {
    signal?.throwIfAborted();
    const hits = await input.neighbours(passage, config.neighbours, signal);
    for (const known of [passage, ...hits.map((hit) => hit.passage)]) {
      byId.set(known.chunkId, known);
    }
    const { chunkId, documentId } = passage;
    return {
      chunkId,
      documentId,
      hits: hits.map((hit) => ({ chunkId: hit.passage.chunkId, documentId: hit.passage.documentId, score: hit.score })),
    };
  });
  const ranked = rankPairs(near, config);
  const screened = ranked.pairs.map(({ a, b, score }): PassagePair => ({ a: byId.get(a)!, b: byId.get(b)!, score }));
  const { candidates, unchecked, misquoted } = await screenPairs({ pairs: screened, model, config, signal });
  return { candidates: dedupePairs(candidates), unchecked, screened, overLimit: ranked.overLimit, misquoted };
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
