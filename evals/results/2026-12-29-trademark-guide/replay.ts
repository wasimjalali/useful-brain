/**
 * Free. Plays a recording from search.ts back through the real `CloudflareKnowledgePipeline` and reports where each
 * expected document is lost: its rank in the vector list, the keyword list, after fusion and after reranking. Then it
 * plays the same recording with other settings. It refuses a recording that the shipped settings don't reproduce.
 * Usage: jiti replay.ts <corpus.sqlite> <search.jsonl>
 */
import path from "node:path";

import { aclFilterFor, aclSqlAndParams, filterChunks, fts5MatchQuery, keywordSearchSql } from "../../../src/lib/acl/access";
import { CloudflareKnowledgePipeline, loadChunks, type CorpusSql } from "../../../src/lib/retrieve/cloudflare-pipeline";
import { REAL_STACK_FINGERPRINT, type RetrievalFingerprint } from "../../../src/lib/retrieve/fingerprint";
import { fuseCandidates, selectRerankHead, simpleRerank } from "../../../src/lib/retrieve/fusion";
import { rescoreLocally } from "../../../src/lib/retrieve/keyword-score";
import type { ChunkRecord } from "../../../src/lib/retrieve/types";
import { openCorpus } from "./corpus-file";
import { jobKey, readRecords } from "./search";
import { loadTurns, principalFor, type Question, type Turn } from "./turns";
import { CANDIDATE_LIMIT, plain, type SearchRecord } from "./record";

const FP = REAL_STACK_FINGERPRINT;
const TRADEMARK = "bw_legal_trademark_and_brand_usage";

type Variant = { name: string; fingerprint?: Partial<RetrievalFingerprint>; topK?: number; scoring?: "titled" | "paragraph" };

/** Settings a recording can answer for: it holds a score for every candidate, and the other scorings for the head. */
const VARIANTS: Variant[] = [
  { name: "shipped" },
  { name: "floor 0.02", fingerprint: { relevanceFloor: 0.02 } },
  { name: "floor 0.01", fingerprint: { relevanceFloor: 0.01 } },
  { name: "floor 0.001", fingerprint: { relevanceFloor: 0.001 } },
  { name: "top 10", topK: 10 },
  { name: "rerank all candidates", fingerprint: { rerankCandidates: 27 } },
  { name: "title in the passage", scoring: "titled" },
  { name: "best paragraph", scoring: "paragraph" },
  { name: "best paragraph, floor 0.02", scoring: "paragraph", fingerprint: { relevanceFloor: 0.02 } },
];

type Corpus = { db: CorpusSql; chunks: Map<string, ChunkRecord>; byVector: Map<string, string> };

export async function loadCorpus(file: string): Promise<Corpus> {
  const db = openCorpus(file);
  const { results } = await db.prepare("SELECT chunk_id, vector_id FROM chunks").bind().all<{ chunk_id: string; vector_id: string }>();
  const chunks = new Map<string, ChunkRecord>();
  for (let start = 0; start < results.length; start += 90) {
    const batch = await loadChunks(db, results.slice(start, start + 90).map((row) => row.chunk_id));
    for (const chunk of batch) chunks.set(chunk.chunkId, chunk);
  }
  return { db, chunks, byVector: new Map(results.map((row) => [row.vector_id, row.chunk_id])) };
}

/** Each search's final chunk ids under one variant. */
async function play(corpus: Corpus, records: SearchRecord[], variant: Variant): Promise<Map<string, string[]>> {
  const finals = new Map<string, string[]>();
  let current = records[0];
  let scores = new Map<string, number>();
  const pipeline = new CloudflareKnowledgePipeline({
    db: corpus.db,
    ai: { run: async () => ({ data: [Array.from({ length: 1024 }, () => 0)] }) },
    vectorize: { query: async () => ({ matches: current.vector.map(([id, score]) => ({ id, score })) }) },
    reranker: {
      rerank: (_query, passages) =>
        passages.map((passage) => {
          const score = scores.get(passage);
          if (score === undefined) throw new Error(`${variant.name}: no recorded score for a passage of "${current.query}"`);
          return score;
        }),
    },
    generationId: records[0].generationId,
    fingerprint: { ...FP, ...variant.fingerprint },
  });
  for (const record of records) {
    current = record;
    scores = new Map(
      Object.entries(record.scores[variant.scoring === "titled" ? "titled" : "plain"]).map(([id, score]) => [
        plain(corpus.chunks.get(id)!),
        variant.scoring === "paragraph" ? Math.max(score, record.scores.paragraph[id] ?? 0) : score,
      ]),
    );
    const { trace } = await pipeline.search({
      query: record.query,
      principal: principalFor(record.userId),
      topK: variant.topK ?? FP.topK,
      candidateLimit: CANDIDATE_LIMIT,
    });
    if (trace.vectorChannelError) throw new Error(`the replay of "${record.query}" ran without its vector list`);
    finals.set(jobKey(record.userId, record.query), trace.finalChunkIds);
  }
  return finals;
}

/** 1-based positions of the best of some chunks in each list; null when none is there. `score` is the reranked one's. */
type Ranks = { vector: number | null; keyword: number | null; fused: number | null; reranked: number | null; score: number | null };

async function stageRanks(corpus: Corpus, record: SearchRecord): Promise<(ids: string[]) => Ranks> {
  const principal = principalFor(record.userId);
  const acl = aclSqlAndParams(aclFilterFor(principal));
  const rows = await corpus.db
    .prepare(keywordSearchSql(acl.sql))
    .bind(fts5MatchQuery(record.query), record.generationId, ...acl.params, 200)
    .all<{ chunk_id: string }>();
  const keyword = rows.results.map((row) => row.chunk_id);
  const toHit = ([vectorId, score]: [string, number]) => ({ chunkId: corpus.byVector.get(vectorId)!, score });
  const vectorHits = record.vector.map(toHit);
  const keywordHits = keyword.slice(0, CANDIDATE_LIMIT).map((chunkId) => ({ chunkId, score: 0 }));
  // The same steps as `CloudflareKnowledgePipeline.search`, for the fused order it doesn't report. Checked below
  // against the passages it really sent to the reranker.
  const candidateIds = [...new Set([...vectorHits, ...keywordHits].map((hit) => hit.chunkId))].sort();
  const { allowed } = filterChunks(principal, candidateIds.map((id) => corpus.chunks.get(id)!));
  const merged = fuseCandidates({
    vectorHits,
    keywordHits: rescoreLocally(record.query, keywordHits, allowed),
    chunksById: Object.fromEntries(allowed.map((chunk) => [chunk.chunkId, chunk])),
    candidateLimit: CANDIDATE_LIMIT,
    vectorWeight: FP.vectorWeight,
    keywordWeight: FP.keywordWeight,
    keywordRescue: FP.keywordRescue,
  });
  const ordered = simpleRerank(merged, merged.length, FP.channelOverlapBonus);
  const head = selectRerankHead({ ordered, rerankCandidates: FP.rerankCandidates, rescueCount: FP.keywordRescue });
  if (head.map((item) => item.chunk.chunkId).join() !== record.headChunkIds.join()) {
    throw new Error(`the fused order of "${record.query}" isn't the one the pipeline sent to the reranker`);
  }
  const fused = ordered.map((item) => item.chunk.chunkId);
  const reranked = [...record.headChunkIds].sort((left, right) => record.scores.plain[right] - record.scores.plain[left]);
  const vector = record.vector50.map((match) => toHit(match).chunkId);
  return (ids) => {
    const best = (list: string[]) => {
      const index = list.findIndex((id) => ids.includes(id));
      return index < 0 ? null : index + 1;
    };
    const place = best(reranked);
    const known = ids.filter((id) => id in record.scores.plain).map((id) => record.scores.plain[id]);
    return {
      vector: best(vector),
      keyword: best(keyword),
      fused: best(fused),
      reranked: place,
      // One that never reached the reranker still has a score of its own: what it would have got.
      score: place !== null ? record.scores.plain[reranked[place - 1]] : known.length ? Math.max(...known) : null,
    };
  };
}

const STAGES = ["not a candidate", "cut before reranking", "under the floor", "below the top 8", "found"] as const;
type Stage = (typeof STAGES)[number];

function stageOf(ranks: Ranks, found: boolean): Stage {
  if (found) return "found";
  if (ranks.reranked !== null) return ranks.score! < FP.relevanceFloor ? "under the floor" : "below the top 8";
  const candidate = [ranks.keyword, ranks.vector].some((rank) => rank !== null && rank <= CANDIDATE_LIMIT);
  return candidate ? "cut before reranking" : "not a candidate";
}

const flat = (text: string) => text.replace(/[*`|\\]/g, " ").replace(/\s+/g, " ").trim();

/** What a question needs: each expected document (any chunk of it) and each quoted passage (the chunk that holds it). */
type Target = { kind: "document" | "passage"; documentId: string; ids: string[] };

function targetsOf(corpus: Corpus, question: Question): { targets: Target[]; unmatched: number } {
  const all = [...corpus.chunks.values()];
  const targets: Target[] = question.expected_document_ids.map((documentId) => ({
    kind: "document",
    documentId,
    ids: all.filter((chunk) => chunk.documentId === documentId).map((chunk) => chunk.chunkId),
  }));
  let unmatched = 0;
  for (const { document_id: documentId, quote } of question.evidence ?? []) {
    const ids = all
      .filter((chunk) => chunk.documentId === documentId && flat(chunk.content).includes(flat(quote)))
      .map((chunk) => chunk.chunkId);
    if (ids.length > 0) targets.push({ kind: "passage", documentId, ids });
    else unmatched += 1;
  }
  return { targets, unmatched };
}

export async function report(corpusFile: string, recordFile: string): Promise<string> {
  const corpus = await loadCorpus(corpusFile);
  const records = readRecords(recordFile);
  if (records.length === 0) throw new Error("nothing recorded");
  const byKey = new Map(records.map((record) => [jobKey(record.userId, record.query), record]));
  const keyOf = (turn: Turn, query: string) => jobKey(principalFor(turn.question.principal).userId, query);
  const turns = loadTurns().filter((turn) => turn.queries.every((query) => byKey.has(keyOf(turn, query))));
  const asked = turns.filter((turn) => turn.run !== "question");
  const out = [`${records.length} searches, ${asked.length} recorded turns, ${turns.length - asked.length} plain questions.`];

  const shipped = await play(corpus, records, VARIANTS[0]);
  const different = records.filter((record) => shipped.get(jobKey(record.userId, record.query))!.join() !== record.finalChunkIds.join());
  if (different.length > 0) {
    throw new Error(`the replay differs from the live search on ${different.length} searches, first "${different[0].query}"`);
  }
  out.push("The replay gives every live result back.");

  const ranksByKey = new Map<string, (ids: string[]) => Ranks>();
  for (const record of records) ranksByKey.set(jobKey(record.userId, record.query), await stageRanks(corpus, record));
  const targets = new Map<string, Target[]>();
  let unmatched = 0;
  for (const { question } of turns) {
    if (targets.has(question.id)) continue;
    const found = targetsOf(corpus, question);
    targets.set(question.id, found.targets);
    unmatched += found.unmatched;
  }
  const inSearch = (finals: Map<string, string[]>, key: string, target: Target) => finals.get(key)!.some((id) => target.ids.includes(id));
  const inTurn = (finals: Map<string, string[]>, turn: Turn, target: Target) =>
    turn.queries.some((query) => inSearch(finals, keyOf(turn, query), target));

  const passage = targets.get("b2047")?.find((target) => target.kind === "passage" && target.documentId === TRADEMARK);
  const b2047 = asked.filter((turn) => turn.id === "b2047");
  if (passage) {
    out.push(
      "",
      "## b2047, the trademark passage",
      "",
      "| Search | Vector (of 50) | Keyword (of 200) | Fused | Reranked | Score | Best paragraph | With title | Outcome |",
      "|---|---|---|---|---|---|---|---|---|",
    );
    const show = (value: number | null) => (value === null ? "-" : String(value));
    for (const query of new Set(turns.filter((turn) => turn.id === "b2047").flatMap((turn) => turn.queries))) {
      const key = jobKey("legal_counsel", query);
      const ranks = ranksByKey.get(key)!(passage.ids);
      const { paragraph, titled } = byKey.get(key)!.scores;
      out.push(
        `| ${[
          query,
          show(ranks.vector),
          show(ranks.keyword),
          show(ranks.fused),
          show(ranks.reranked),
          ranks.score!.toFixed(4),
          paragraph[passage.ids[0]]?.toFixed(4) ?? "-",
          titled[passage.ids[0]]?.toFixed(4) ?? "-",
          stageOf(ranks, inSearch(shipped, key, passage)),
        ].join(" | ")} |`,
      );
    }
  }

  for (const kind of ["document", "passage"] as const) {
    const counts = Object.fromEntries(STAGES.map((stage) => [stage, 0])) as Record<Stage, number>;
    const rows = new Map<string, { turns: number; missed: number; stages: Set<Stage> }>();
    for (const turn of asked) {
      for (const target of targets.get(turn.id)!.filter((item) => item.kind === kind)) {
        // The furthest any of the turn's searches took it.
        const furthest = Math.max(
          ...turn.queries.map((query) => {
            const key = keyOf(turn, query);
            return STAGES.indexOf(stageOf(ranksByKey.get(key)!(target.ids), inSearch(shipped, key, target)));
          }),
        );
        const stage = STAGES[furthest];
        counts[stage] += 1;
        const name = `${turn.id} ${target.documentId}`;
        const row = rows.get(name) ?? { turns: 0, missed: 0, stages: new Set<Stage>() };
        row.turns += 1;
        if (stage !== "found") {
          row.missed += 1;
          row.stages.add(stage);
        }
        rows.set(name, row);
      }
    }
    out.push("", `## Where an expected ${kind} is lost, over a whole recorded turn`, "");
    out.push(STAGES.map((stage) => `${stage} ${counts[stage]}`).join(", "), "");
    if (kind === "passage" && unmatched > 0) out.push(`${unmatched} quotes aren't inside one chunk, so they aren't counted.`, "");
    const share = (row: { turns: number; missed: number }) => row.missed / row.turns;
    for (const [name, row] of [...rows].filter(([, item]) => item.missed > 0).sort((left, right) => share(right[1]) - share(left[1]))) {
      out.push(`- ${name}: missed in ${row.missed} of ${row.turns} turns (${[...row.stages].join(", ")})`);
    }
  }

  out.push(
    "",
    "## Other settings on the same recording",
    "",
    "| Setting | Documents, two | Documents, tuning | Passages, two | Passages, tuning | b2047 trademark | Newly found | Newly lost | Chunks a search |",
    "|---|---|---|---|---|---|---|---|---|",
  );
  for (const variant of VARIANTS) {
    const finals = variant === VARIANTS[0] ? shipped : await play(corpus, records, variant);
    const found = (set: Turn["set"], kind: Target["kind"]) => {
      const pairs = asked
        .filter((turn) => turn.set === set)
        .flatMap((turn) => targets.get(turn.id)!.filter((target) => target.kind === kind).map((target) => inTurn(finals, turn, target)));
      return `${pairs.filter(Boolean).length}/${pairs.length}`;
    };
    let gained = 0;
    let lost = 0;
    for (const turn of asked) {
      for (const target of targets.get(turn.id)!) {
        const before = inTurn(shipped, turn, target);
        const after = inTurn(finals, turn, target);
        if (after && !before) gained += 1;
        if (before && !after) lost += 1;
      }
    }
    const trademark = passage ? b2047.filter((turn) => inTurn(finals, turn, passage)).length : 0;
    const size = [...finals.values()].reduce((sum, ids) => sum + ids.length, 0) / finals.size;
    out.push(
      `| ${[variant.name, found("two", "document"), found("tuning", "document"), found("two", "passage"), found("tuning", "passage"), `${trademark}/${b2047.length}`, gained, lost, size.toFixed(1)].join(" | ")} |`,
    );
  }
  const tokens = records.reduce((sum, record) => sum + record.rerankTokens, 0) / 1e6;
  out.push("", `Reranker input: about ${tokens.toFixed(1)}M tokens, $${(tokens * 0.003).toFixed(3)} at $0.003 per million.`);
  return out.join("\n");
}

if (path.basename(process.argv[1] ?? "") === "replay.ts") {
  const [corpusFile, recordFile] = process.argv.slice(2);
  if (!corpusFile || !recordFile) throw new Error("usage: replay.ts <corpus.sqlite> <search.jsonl>");
  report(corpusFile, recordFile).then(
    (text) => process.stdout.write(`${text}\n`),
    (error: Error) => {
      process.stderr.write(`${error.message}\n`);
      process.exitCode = 1;
    },
  );
}
