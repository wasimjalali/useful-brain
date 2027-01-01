/**
 * From which similarity two passages are worth checking for a contradiction (`similarityFloor` in
 * src/lib/conflicts/config.ts). 0.5 was set for BGE-M3, and another model's similarities lie elsewhere. This embeds the
 * tuning conflict set and Brightwell with both models and counts, floor by floor, which known contradictions stay and
 * how many pairs the answer model would have to read. The held-out set isn't opened.
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import { rankPairs, type NearHits } from "../../src/lib/conflicts/candidates";
import { CONFLICT_DETECTOR } from "../../src/lib/conflicts/config";
import { chunkDocument } from "../../src/lib/ingest/chunker";
import { matchingPairs, type FlagSide } from "../conflicts/score";
import { loadSet } from "../conflicts/sets";
import { oneFirst, type Client } from "./client";
import { BATCH, cosine, embed } from "./embeddings";
import { count, sum, table, verdict, type Step } from "./report";
import { BARS, CONFLICT_EMBEDDERS, type Embedder } from "./shortlist";

const SIDE_BY_SIDE = 4;
const FLOORS = Array.from({ length: 11 }, (_, index) => (20 + index * 5) / 100);
const BRIGHTWELL_FLAGS = "../results/2026-12-23-conflict-detector/brightwell-v3/result.json";
/** How that run's write-up reads its 9 flags, in order. The last one is no contradiction, so it doesn't count here. */
const READINGS = ["real", "real", "real", "debatable", "debatable", "debatable", "real", "real", "wrong"];

type Chunk = { chunkId: string; documentId: string; content: string };
/** A known contradiction, as every pair of chunks that holds it. */
type Known = { id: string; reading: string; chunks: Set<string> };
type ConflictSet = { name: string; chunks: Chunk[]; known: Known[] };
const keyOf = (left: string, right: string) => [left, right].sort().join("|");

export function loadConflictSets(): ConflictSet[] {
  const [tuning, brightwell] = (["tuning", "brightwell"] as const).map((name) => {
    const { documents, pairs } = loadSet(name);
    return { documents, pairs, chunks: documents.flatMap(({ documentId, body }) => chunkDocument({ documentId, content: body })) };
  });
  const side = ({ documentId, charStart, charEnd }: (typeof tuning.chunks)[number]): FlagSide => ({ documentId, chunk: [charStart, charEnd], quote: [charStart, charEnd] });
  const conflicts = tuning.pairs!.filter(({ label }) => label === "conflict").map(({ id }): Known => ({ id, reading: "labelled", chunks: new Set() }));
  const labelled = new Map(conflicts.map((known) => [known.id, known.chunks]));
  tuning.chunks.forEach((left, index) => {
    for (const right of tuning.chunks.slice(index + 1)) {
      if (left.documentId === right.documentId) continue;
      for (const { id } of matchingPairs({ a: side(left), b: side(right) }, tuning.pairs!, tuning.documents)) labelled.get(id)?.add(keyOf(left.chunkId, right.chunkId));
    }
  });
  const { flags } = JSON.parse(readFileSync(path.join(__dirname, BRIGHTWELL_FLAGS), "utf8")) as { flags: Array<Record<"a" | "b", { chunkId: string }>> };
  const found = flags.flatMap(({ a, b }, index): Known[] =>
    READINGS[index] === "wrong" ? [] : [{ id: `Brightwell ${index + 1}`, reading: READINGS[index], chunks: new Set([keyOf(a.chunkId, b.chunkId)]) }],
  );
  return [
    { name: "Tuning", chunks: tuning.chunks, known: conflicts },
    { name: "Brightwell", chunks: brightwell.chunks, known: found },
  ];
}

/** What one model makes of one set: each known pair's place, and what every floor keeps. */
export function measure({ chunks, known }: ConflictSet, vectors: number[][]) {
  const ordered = chunks.map(({ chunkId, documentId }): NearHits => ({ chunkId, documentId, hits: [] }));
  chunks.forEach((left, index) => {
    for (let at = index + 1; at < chunks.length; at += 1) {
      const right = chunks[at];
      if (left.documentId === right.documentId) continue;
      const score = cosine(vectors[index], vectors[at]);
      ordered[index].hits.push({ chunkId: right.chunkId, documentId: right.documentId, score });
      ordered[at].hits.push({ chunkId: left.chunkId, documentId: left.documentId, score });
    }
  });
  for (const { hits } of ordered) hits.sort((left, right) => right.score - left.score);
  const byId = new Map(ordered.map(({ chunkId, hits }) => [chunkId, hits]));
  const places = known.map(({ id, chunks: holding }) => {
    const found = [...holding].flatMap((key) => {
      const [left, right] = key.split("|");
      return [[left, right], [right, left]].map(([from, to]) => {
        const index = byId.get(from)?.findIndex(({ chunkId }) => chunkId === to) ?? -1;
        if (index < 0) throw new Error("a known pair isn't in the passages");
        return { rank: index + 1, similarity: byId.get(from)![index].score };
      });
    });
    if (found.length === 0) throw new Error("no passages hold a known pair");
    return { id, ...found.sort((left, right) => left.rank - right.rank || right.similarity - left.similarity)[0] };
  });
  const near = ordered.map((item) => ({ ...item, hits: item.hits.slice(0, CONFLICT_DETECTOR.neighbours) }));
  const floors = FLOORS.map((floor) => {
    const { pairs, overLimit } = rankPairs(near, { similarityFloor: floor, maxPairs: CONFLICT_DETECTOR.maxPairs });
    const read = new Set(pairs.map(({ a, b }) => keyOf(a, b)));
    return { floor, kept: known.filter(({ chunks: holding }) => [...holding].some((key) => read.has(key))).map(({ id }) => id), pairs: pairs.length + overLimit, overLimit };
  });
  return { places, floors };
}

/** Every chunk's vector, or null when a call failed for good. */
async function embedAll(client: Client, models: Embedder[], chunks: Chunk[]) {
  const batches = Array.from({ length: Math.ceil(chunks.length / BATCH) }, (_, index) => index);
  const jobs = models.flatMap((model) => batches.map((batch) => ({ model, batch })));
  const { done, stopped } = await oneFirst(jobs, models.length * SIDE_BY_SIDE, ({ model }) => model.name, async ({ model, batch }) => {
    const reply = await embed(client, model, "passage", chunks.slice(batch * BATCH, (batch + 1) * BATCH).map(({ content }) => content));
    return { model, batch, reply, refused: "refused" in reply && reply.refused };
  });
  const byModel = models.map((model) => {
    const replies = done.filter((call) => call.model === model).sort((left, right) => left.batch - right.batch).map(({ reply }) => reply);
    const vectors = replies.flatMap((reply) => ("vectors" in reply ? reply.vectors : []));
    return {
      vectors: vectors.length === chunks.length ? vectors : null,
      usd: sum(replies.map((reply) => ("vectors" in reply ? (reply.usd ?? 0) : 0))),
      failures: replies.flatMap((reply) => ("failed" in reply ? [reply.failed] : [])),
    };
  });
  return { byModel, stopped };
}

export const conflictsStep: Step = async ({ client, log, keep }) => {
  const sets = loadConflictSets();
  const { byModel, stopped } = await embedAll(client, CONFLICT_EMBEDDERS, sets.flatMap(({ chunks }) => chunks));
  const results = CONFLICT_EMBEDDERS.map((model, index) => {
    const { vectors, usd, failures } = byModel[index];
    let from = 0;
    const measured = vectors && sets.map((set) => ({ set: set.name, ...measure(set, vectors.slice(from, (from += set.chunks.length))) }));
    return { model: model.name, usd, failures, sets: measured };
  });
  // Without the vectors: they're large and can be made again for a cent or two.
  keep(results);
  const [today, next] = results.map(({ sets: measured }) => measured);
  if (!today || !next) return { lines: [], stopped: stopped?.message ?? "not every passage has a vector from both models" };
  log(`conflicts: ${sets.map(({ name, chunks, known }) => `${name}, ${chunks.length} passages, ${known.length} known pairs`).join("; ")}`);

  const { todaysFloor, morePairs } = BARS.conflicts;
  const wanted = today.map(({ floors }) => floors.find(({ floor }) => floor === todaysFloor)!);
  const shown = ({ pairs, overLimit }: { pairs: number; overLimit: number }) => (overLimit > 0 ? `${pairs} (${pairs - overLimit} read)` : pairs);
  const judged = FLOORS.map((floor, index) => {
    const ours = next.map(({ floors }) => floors[index]);
    const bars: Array<[string, boolean]> = sets.flatMap(({ name }, at) => {
      const lost = count(wanted[at].kept, (id) => !ours[at].kept.includes(id));
      return [
        [`${lost} lost in ${name}`, lost === 0] as [string, boolean],
        [`too many pairs in ${name}`, ours[at].pairs <= wanted[at].pairs * morePairs] as [string, boolean],
      ];
    });
    const cells = sets.flatMap(({ known }, at) => {
      const theirs = today[at].floors[index];
      return [`${ours[at].kept.length} / ${theirs.kept.length} of ${known.length}`, `${shown(ours[at])} / ${shown(theirs)}`];
    });
    return { floor, isMet: bars.every(([, met]) => met), row: [floor.toFixed(2), ...cells, verdict(bars)] };
  });
  const met = judged.filter(({ isMet }) => isMet).map(({ floor }) => floor);
  const highest = met.at(-1);
  // One step of room, as the known pairs are few.
  const chosen = highest === undefined ? undefined : (met.find((floor) => floor === FLOORS[FLOORS.indexOf(highest) - 1]) ?? highest);
  const [bge, cohere] = CONFLICT_EMBEDDERS.map(({ id }) => id);
  return {
    lines: [
      `Each cell: ${cohere} / ${bge}. The bar compares each floor with ${bge} at ${todaysFloor}.`,
      "",
      ...table(["Floor", ...sets.flatMap(({ name }) => [`${name}: known pairs kept`, `${name}: pairs to read`]), "Bar"], judged.map(({ row }) => row)),
      "",
      chosen === undefined ? "No floor meets the bar." : `Floor to set: ${chosen.toFixed(2)}. The highest that meets the bar is ${highest!.toFixed(2)}.`,
      "",
      ...table(
        ["Known pair", "Reading", `${cohere}: similarity`, "Neighbour", `${bge}: similarity`, "Neighbour"],
        sets.flatMap(({ known }, at) =>
          known.map(({ id, reading }, index) => [id, reading, ...[next, today].flatMap((model) => [model[at].places[index].similarity.toFixed(3), model[at].places[index].rank])]),
        ),
      ),
    ],
    stopped: stopped?.message ?? null,
  };
};
