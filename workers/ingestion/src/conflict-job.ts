import type { WorkflowStep } from "cloudflare:workers";

import { rankPairs, screenPairs, type NearHits } from "../../../src/lib/conflicts/candidates";
import { checkPair } from "../../../src/lib/conflicts/check-pair";
import { mapConcurrent } from "../../../src/lib/conflicts/concurrency";
import { CONFLICT_DETECTOR } from "../../../src/lib/conflicts/config";
import { dedupePairs } from "../../../src/lib/conflicts/quotes";
import type { ConflictDocument, ConflictModel, ConflictPassage } from "../../../src/lib/conflicts/types";
import { sanitizedErrorName } from "../../../src/lib/ingest/draft-checks";
import type { VectorPort } from "../../../src/lib/ingest/draft-index";
import { buildVectorizeQuery } from "../../../src/lib/retrieve/cloudflare-query";
import type { VectorizeIndex } from "../../../src/lib/retrieve/cloudflare-pipeline";
import {
  finishConflictScan,
  loadScanDocuments,
  loadScanPassages,
  markPairsChecked,
  saveConflict,
  scanAclGroups,
  scanPassageIds,
  uncheckedPairs,
  type ConflictScan,
  type StoredPassage,
} from "../../../src/lib/store/conflicts";
import type { SqlExecutor } from "../../../src/lib/store/corpus-d1";

export type ConflictHost = {
  db: SqlExecutor;
  model: ConflictModel;
  vectors: (Pick<VectorPort, "getByIds"> & Pick<VectorizeIndex, "query">) | null;
};

/** Passages one step looks up, pairs it screens and pairs it checks. A step that fails runs again whole. */
const LOOKUP_PAGE = 60;
const SCREEN_PAGE = CONFLICT_DETECTOR.pairsPerCall * CONFLICT_DETECTOR.concurrency;
const CHECK_PAGE = 6;
/** Vectors one read of the index takes. */
const VECTOR_GET_LIMIT = 20;
/** Hits asked for per passage. The index can't leave out a passage's own document, so its own passages come back too. */
const LOOKUP_TOP_K = 50;

/** Workers AI's limit is per minute and shared by the whole account, so a refused call waits for a later minute. */
const MODEL_STEP = {
  retries: { limit: 10, delay: "20 seconds", backoff: "linear" },
  timeout: "10 minutes",
} as const;
const DATA_STEP = {
  retries: { limit: 3, delay: "5 seconds", backoff: "exponential" },
  timeout: "10 minutes",
} as const;

/** A possible clash between steps: chunk ids and quotes, never whole passages. */
type Candidate = {
  a: string;
  quoteA: string;
  b: string;
  quoteB: string;
  score: number;
  /** Every clash the screen named for this pair is a candidate, so checking those answers for the pair. */
  whole: boolean;
};

const pairKey = ({ a, b }: { a: string; b: string }) => JSON.stringify([a, b]);
const keyOfPassages = ({ a, b }: { a: ConflictPassage; b: ConflictPassage }) => pairKey({ a: a.chunkId, b: b.chunkId });

function pagesOf<Item>(items: Item[], size: number): Item[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size));
}

/**
 * Finds passages that disagree, in durable steps: each passage's nearest ones in other documents, a cheap screen of
 * those pairs, then a strict check of what's left. Every read goes through the rights the scan's admin had, so a
 * passage they can't read never reaches the model. It only stores what it found: it changes no document and no draft.
 */
export async function runConflictJob(host: ConflictHost, step: WorkflowStep, scan: ConflictScan): Promise<void> {
  try {
    const end = await scanForConflicts(host, step, scan);
    await step.do("conflict-finish", DATA_STEP, () => finishConflictScan(host.db, scan.id, { status: "done", ...end }));
  } catch (error) {
    console.error("conflict scan failed", sanitizedErrorName(error));
    await step.do("conflict-fail", DATA_STEP, () =>
      finishConflictScan(host.db, scan.id, { status: "failed", unchecked: 0, overLimit: 0 }),
    );
  }
}

async function scanForConflicts(
  host: ConflictHost,
  step: WorkflowStep,
  scan: ConflictScan,
): Promise<{ unchecked: number; overLimit: number }> {
  const { db, model } = host;
  const target = await step.do("conflict-target", DATA_STEP, async () => ({
    passages: await scanPassageIds(db, scan),
    aclGroups: await scanAclGroups(db, scan),
  }));

  const near: NearHits[] = [];
  let unchecked = 0;
  for (const [page, ids] of pagesOf(target.passages, LOOKUP_PAGE).entries()) {
    const found = await step.do(`conflict-near-${page}`, DATA_STEP, () => nearestPassages(host, scan, ids, target.aclGroups));
    near.push(...found);
    unchecked += ids.length - found.length;
  }
  const { pairs, overLimit } = rankPairs(near, CONFLICT_DETECTOR);

  const candidates: Candidate[] = [];
  for (const [page, batch] of pagesOf(pairs, SCREEN_PAGE).entries()) {
    const screened = await step.do(`conflict-screen-${page}`, MODEL_STEP, async () => {
      const passages = await loadScanPassages(db, scan, "chunk_id", [...new Set(batch.flatMap(({ a, b }) => [a, b]))]);
      const stored = batch.flatMap(({ a, b, score }) => {
        const [left, right] = [passages.get(a), passages.get(b)];
        return left && right ? [{ a: left, b: right, score }] : [];
      });
      const open = await uncheckedPairs(db, stored);
      const result = await screenPairs({
        pairs: open.map(({ a, b, score }) => ({ a: a.passage, b: b.passage, score })),
        model,
        config: CONFLICT_DETECTOR,
      });
      const misquoted = new Set(result.misquotedPairs.map(keyOfPassages));
      const found = result.candidates.map(({ a, b, score }): Candidate => {
        const pair = { a: a.passage.chunkId, b: b.passage.chunkId };
        return { ...pair, quoteA: a.quote, quoteB: b.quote, score, whole: !misquoted.has(pairKey(pair)) };
      });
      const notClear = new Set([...misquoted, ...result.unchecked.map(keyOfPassages), ...found.map(pairKey)]);
      const clear = open.filter(({ a, b }) => !notClear.has(keyOfPassages({ a: a.passage, b: b.passage })));
      await markPairsChecked(db, clear.map(({ a, b }) => ({ a, b, found: false })));
      return { unchecked: result.unchecked.length, candidates: found };
    });
    unchecked += screened.unchecked;
    candidates.push(...screened.candidates);
  }

  const toCheck = await step.do("conflict-merge", DATA_STEP, async () => {
    const passages = await loadScanPassages(db, scan, "chunk_id", [...new Set(candidates.flatMap(({ a, b }) => [a, b]))]);
    const sides = candidates.flatMap((candidate) => {
      const [a, b] = [passages.get(candidate.a), passages.get(candidate.b)];
      return a && b
        ? [{ candidate, a: { passage: a.passage, quote: candidate.quoteA }, b: { passage: b.passage, quote: candidate.quoteB } }]
        : [];
    });
    return dedupePairs(sides).map(({ candidate }) => candidate);
  });
  // A pair's candidates share a step, which can then tell whether the pair is answered for.
  const byPair = new Map<string, Candidate[]>();
  for (const candidate of toCheck) {
    byPair.set(pairKey(candidate), [...(byPair.get(pairKey(candidate)) ?? []), candidate]);
  }
  for (const [page, batch] of pagesOf([...byPair.values()], CHECK_PAGE).entries()) {
    unchecked += await step.do(`conflict-check-${page}`, MODEL_STEP, () => checkCandidates(host, scan, batch.flat()));
  }
  return { unchecked, overLimit };
}

/** Each passage's closest ones in other documents. A passage the index doesn't have is left out. */
async function nearestPassages(
  { db, vectors }: ConflictHost,
  scan: ConflictScan,
  ids: string[],
  aclGroups: string[],
): Promise<NearHits[]> {
  if (!vectors) {
    throw new Error("VECTORIZE is not bound");
  }
  const passages = [...(await loadScanPassages(db, scan, "chunk_id", ids)).values()];
  const values = new Map<string, number[]>();
  for (const batch of pagesOf(passages.map(({ vectorId }) => vectorId), VECTOR_GET_LIMIT)) {
    for (const vector of await vectors.getByIds(batch)) {
      if (vector.values) {
        values.set(vector.id, Array.from(vector.values));
      }
    }
  }
  const query = await buildVectorizeQuery({ generationId: scan.generationId, aclGroupKeys: aclGroups });
  const matches = await mapConcurrent(
    passages.filter(({ vectorId }) => values.has(vectorId)),
    CONFLICT_DETECTOR.concurrency,
    async (stored) => ({
      stored,
      hits: (await vectors.query(values.get(stored.vectorId)!, { topK: LOOKUP_TOP_K, ...query, returnMetadata: "none" })).matches,
    }),
  );
  // The database decides what the scan may read, not the index.
  const known = await loadScanPassages(db, scan, "vector_id", [...new Set(matches.flatMap(({ hits }) => hits.map(({ id }) => id)))]);
  return matches.map(({ stored: { passage }, hits }) => ({
    chunkId: passage.chunkId,
    documentId: passage.documentId,
    hits: hits
      .flatMap(({ id, score }) => {
        const hit = known.get(id)?.passage;
        return hit && hit.documentId !== passage.documentId ? [{ chunkId: hit.chunkId, documentId: hit.documentId, score }] : [];
      })
      .slice(0, CONFLICT_DETECTOR.neighbours),
  }));
}

/**
 * Checks each clash with the text around it, stores the real ones, then marks the pairs that are answered for. Returns
 * how many it couldn't check.
 */
async function checkCandidates({ db, model }: ConflictHost, scan: ConflictScan, batch: Candidate[]): Promise<number> {
  const passages = await loadScanPassages(db, scan, "chunk_id", [...new Set(batch.flatMap(({ a, b }) => [a, b]))]);
  const documentIds = [...new Set([...passages.values()].map(({ passage }) => passage.documentId))];
  const documents = await loadScanDocuments(db, scan, documentIds);
  const outcomes = await mapConcurrent(batch, CONFLICT_DETECTOR.concurrency, async (candidate) => {
    const a = located(passages.get(candidate.a), documents);
    const b = located(passages.get(candidate.b), documents);
    if (!a || !b) {
      return "unchecked";
    }
    const check = await checkPair({
      pair: { a: { passage: a.passage, quote: candidate.quoteA }, b: { passage: b.passage, quote: candidate.quoteB }, score: candidate.score },
      documents: { a: a.document, b: b.document },
      model,
      config: CONFLICT_DETECTOR,
    });
    if (check.status === "conflict") {
      await saveConflict(db, {
        a: { stored: a.stored, quote: check.a.quote },
        b: { stored: b.stored, quote: check.b.quote },
        difference: check.difference,
      });
    }
    // It said they clash, but not where: as open as a misquote at the screen.
    return check.status === "clear" && check.reason === "misquoted" ? "unchecked" : check.status;
  });
  const open = new Set(batch.filter(({ whole }, index) => !whole || outcomes[index] === "unchecked").map(pairKey));
  const clashing = new Set(batch.filter((_, index) => outcomes[index] === "conflict").map(pairKey));
  const answered = new Map(batch.map((candidate) => [pairKey(candidate), candidate]));
  await markPairsChecked(
    db,
    [...answered].flatMap(([key, candidate]) => {
      const [a, b] = [passages.get(candidate.a), passages.get(candidate.b)];
      return a && b && !open.has(key) ? [{ a, b, found: clashing.has(key) }] : [];
    }),
  );
  return outcomes.filter((outcome) => outcome === "unchecked").length;
}

/** A passage with its document, placed where the document's text has it. Null when the text doesn't hold it word for word. */
function located(
  stored: StoredPassage | undefined,
  documents: Map<string, ConflictDocument>,
): { stored: StoredPassage; passage: ConflictPassage; document: ConflictDocument } | null {
  const document = stored && documents.get(stored.passage.documentId);
  if (!document) {
    return null;
  }
  const { content, charStart } = stored.passage;
  const start = document.body.startsWith(content, charStart) ? charStart : document.body.indexOf(content);
  return start < 0 ? null : { stored, passage: { ...stored.passage, charStart: start }, document };
}
