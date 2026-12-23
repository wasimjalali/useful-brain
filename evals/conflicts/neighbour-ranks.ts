// Where each labelled conflict of the tuning set ranks among its passages' nearest neighbours in other documents.
// Offline: it reads the vectors a tuning run left in eval-output/conflicts/cache. This is why the detector's pair
// limit cuts by neighbour rank and why it has no reranker.
//
//   npx jiti evals/conflicts/neighbour-ranks.ts
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { EMBEDDING_MODEL, embeddingPayload } from "../../src/lib/embeddings/instructions";
import { parseEmbeddingVectors } from "../../src/lib/embeddings/workers-ai-embed";
import { chunkDocument } from "../../src/lib/ingest/chunker";
import { matchingPairs, type FlagSide } from "./score";
import { loadSet } from "./sets";

const BATCH = 20; // the batch run.ts embeds, so the cache keys match
const { documents, pairs } = loadSet("tuning");
const chunks = documents.flatMap(({ documentId, body }) => chunkDocument({ documentId, content: body }));
const vectors: number[][] = [];
for (let index = 0; index < chunks.length; index += BATCH) {
  const texts = chunks.slice(index, index + BATCH).map((chunk) => chunk.content);
  const request = JSON.stringify({ model: EMBEDDING_MODEL, input: embeddingPayload({ kind: "documents", texts }) });
  const file = `eval-output/conflicts/cache/${createHash("sha256").update(request).digest("hex")}.json`;
  for (const vector of parseEmbeddingVectors(JSON.parse(readFileSync(file, "utf8")), texts.length)) {
    const norm = Math.hypot(...vector);
    vectors.push(vector.map((value) => value / norm));
  }
}

const found = new Map<string, { left: number; right: number; rank: number; score: number }>();
vectors.forEach((vector, index) => {
  vectors
    .map((other, at) => ({ at, score: vector.reduce((sum, value, i) => sum + value * other[i], 0) }))
    .filter(({ at }) => chunks[at].documentId !== chunks[index].documentId)
    .sort((left, right) => right.score - left.score)
    .forEach(({ at, score }, position) => {
      const [left, right] = index < at ? [index, at] : [at, index];
      const key = `${left}-${right}`;
      const rank = Math.min(position + 1, found.get(key)?.rank ?? Infinity);
      found.set(key, { left, right, rank, score });
    });
});

const side = (index: number): FlagSide => {
  const { documentId, charStart, charEnd } = chunks[index];
  return { documentId, chunk: [charStart, charEnd], quote: [charStart, charEnd] };
};
const ranked = [...found.values()].sort((left, right) => right.score - left.score);
console.log("conflict  best neighbour rank  cosine  position among all pairs by cosine");
for (const [position, { left, right, rank, score }] of ranked.entries()) {
  for (const pair of matchingPairs({ a: side(left), b: side(right) }, pairs!, documents)) {
    if (pair.label === "conflict") {
      console.log(`${pair.id}     ${rank}                    ${score.toFixed(3)}   ${position + 1}`);
    }
  }
}
