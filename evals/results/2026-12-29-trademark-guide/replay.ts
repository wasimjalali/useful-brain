/**
 * Free. Plays a recording from search.ts back through the real `CloudflareKnowledgePipeline` and reports where each
 * expected document is lost: its rank in the vector list, the keyword list, after fusion and after reranking. Then it
 * plays the same recording with other settings. It refuses a recording its own settings don't reproduce.
 * Usage: jiti replay.ts <corpus.sqlite> <search.jsonl>
 */
import path from "node:path";

import { aclFilterFor, aclSqlAndParams, filterChunks, fts5MatchQuery, keywordSearchSql } from "../../../src/lib/acl/access";
import { CloudflareKnowledgePipeline, loadChunks, type CorpusSql } from "../../../src/lib/retrieve/cloudflare-pipeline";
import { REAL_STACK_FINGERPRINT, fingerprintId, type RetrievalFingerprint } from "../../../src/lib/retrieve/fingerprint";
import { countTokens } from "../../../src/lib/ingest/tokenizer";
import { fuseCandidates, selectRerankHead, simpleRerank } from "../../../src/lib/retrieve/fusion";
import { rescoreLocally } from "../../../src/lib/retrieve/keyword-score";
import type { ChunkRecord } from "../../../src/lib/retrieve/types";
import { openCorpus } from "./corpus-file";
import { jobKey, readRecords } from "./search";
import { loadTurns, principalFor, type Question, type Turn } from "./turns";
import { CANDIDATE_LIMIT, plain, type SearchRecord } from "./record";

/** The settings the recording was made with. The floor has changed since the first one, so `report` reads it from the recording. */
const FP: RetrievalFingerprint = { ...REAL_STACK_FINGERPRINT };
const TRADEMARK = "bw_legal_trademark_and_brand_usage";

type Variant = {
  name: string;
  fingerprint?: Partial<RetrievalFingerprint>;
  topK?: number;
  scoring?: "titled" | "paragraph";
  /** Keep the best `count` of a search even under the floor, down to `down`. Not in the pipeline: played by lifting their scores. */
  atLeast?: { count: number; down: number };
};

/** Settings a recording can answer for: it holds a score for every candidate, and the other scorings for the head. */
const VARIANTS: Variant[] = [
  { name: "as recorded" },
  { name: "floor 0.045", fingerprint: { relevanceFloor: 0.045 } },
  { name: "floor 0.04", fingerprint: { relevanceFloor: 0.04 } },
  { name: "floor 0.035", fingerprint: { relevanceFloor: 0.035 } },
  { name: "floor 0.03", fingerprint: { relevanceFloor: 0.03 } },
  { name: "floor 0.015", fingerprint: { relevanceFloor: 0.015 } },
  { name: "floor 0.01", fingerprint: { relevanceFloor: 0.01 } },
  { name: "at least 3, down to 0.01", atLeast: { count: 3, down: 0.01 } },
  { name: "at least 5, down to 0.001", atLeast: { count: 5, down: 0.001 } },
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
      rerank: (_query, passages) => {
        const values = passages.map((passage) => {
          const score = scores.get(passage);
          if (score === undefined) throw new Error(`${variant.name}: no recorded score for a passage of "${current.query}"`);
          return score;
        });
        const { count, down } = variant.atLeast ?? { count: 0, down: 0 };
        const last = [...values].sort((left, right) => right - left)[Math.min(count, values.length) - 1] ?? Infinity;
        // Just over the floor and still in order.
        return values.map((score) => (score < FP.relevanceFloor && score >= last && score >= down ? FP.relevanceFloor + score * 1e-6 : score));
      },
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

/** About what one search puts in front of the model: the hits as src/lib/agent/search-knowledge.ts writes them. */
function evidenceTokens(corpus: Corpus, ids: string[]): number {
  const hits = ids.map((id, index) => {
    const chunk = corpus.chunks.get(id)!;
    const label = `[${index + 1}]`;
    const names = { source_name: chunk.sourceName, section_heading: chunk.sectionHeading, source_path: chunk.sourcePath };
    const citation = { chunk_id: id, document_id: chunk.documentId, ...names, label };
    return { label, document: chunk.sourceName, section: chunk.sectionHeading, chunk_id: id, content: chunk.content, score: 0.5, citation };
  });
  const citations = hits.map((hit) => ({ chunk_id: hit.chunk_id, document_id: hit.citation.document_id, label: hit.label }));
  return countTokens(JSON.stringify({ hits, citations, not_enough_evidence: hits.length === 0 }));
}

export async function report(corpusFile: string, recordFile: string): Promise<string> {
  const corpus = await loadCorpus(corpusFile);
  const records = readRecords(recordFile);
  if (records.length === 0) throw new Error("nothing recorded");
  FP.relevanceFloor = Number(/\|floor([\d.]+)\|/.exec(records[0].fingerprint)?.[1]);
  if (fingerprintId(FP) !== records[0].fingerprint) throw new Error("more than the floor changed since this recording");
  const byKey = new Map(records.map((record) => [jobKey(record.userId, record.query), record]));
  const keyOf = (turn: Turn, query: string) => jobKey(principalFor(turn.question.principal).userId, query);
  const turns = loadTurns().filter((turn) => turn.queries.every((query) => byKey.has(keyOf(turn, query))));
  const asked = turns.filter((turn) => turn.run !== "question");
  const ran = new Set(asked.flatMap((turn) => turn.queries.map((query) => keyOf(turn, query))));
  const out = [
    `${records.length} searches recorded. ${asked.length} recorded turns made ${ran.size} of them; the rest are plain questions and searches past a turn's cap.`,
  ];

  const shipped = await play(corpus, records, VARIANTS[0]);
  const different = records.filter((record) => shipped.get(jobKey(record.userId, record.query))!.join() !== record.finalChunkIds.join());
  if (different.length > 0) {
    throw new Error(`the replay differs from the live search on ${different.length} searches, first "${different[0].query}"`);
  }
  out.push("The replay gives every live result back.");
  const documentsOf = (turn: Turn) =>
    [...new Set(turn.queries.flatMap((query) => shipped.get(keyOf(turn, query))!.map((id) => corpus.chunks.get(id)!.documentId)))];
  const same = asked.filter((turn) => documentsOf(turn).sort().join() === [...turn.retrieved!].sort().join()).length;
  out.push(`${same} of the ${asked.length} turns retrieved exactly these documents when they were recorded.`);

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
    "| Setting | Documents, two | Documents, tuning | Passages, two | Passages, tuning | b2047 trademark | Newly found | Newly lost | Not allowed | Empty searches | Must-refuse searches that return something | Chunks a search | Evidence tokens a search | Evidence tokens a turn |",
    "|---|---|---|---|---|---|---|---|---|---|---|---|---|---|",
  );
  const mustRefuse = [
    ...new Set(asked.filter((turn) => turn.question.expected_document_ids.length === 0).flatMap((turn) => turn.queries.map((query) => keyOf(turn, query)))),
  ];
  const gainRows: string[] = [];
  for (const variant of VARIANTS) {
    const finals = variant === VARIANTS[0] ? shipped : await play(corpus, records, variant);
    const found = (set: Turn["set"], kind: Target["kind"]) => {
      const pairs = asked
        .filter((turn) => turn.set === set)
        .flatMap((turn) => targets.get(turn.id)!.filter((target) => target.kind === kind).map((target) => inTurn(finals, turn, target)));
      return `${pairs.filter(Boolean).length}/${pairs.length}`;
    };
    const gains = new Map<string, number>();
    let gained = 0;
    let lost = 0;
    for (const turn of asked) {
      for (const target of targets.get(turn.id)!) {
        const before = inTurn(shipped, turn, target);
        const after = inTurn(finals, turn, target);
        if (after && !before) {
          gained += 1;
          const name = `${turn.id} ${target.documentId} ${target.kind}`;
          gains.set(name, (gains.get(name) ?? 0) + 1);
        }
        if (before && !after) lost += 1;
      }
    }
    const trademark = passage ? b2047.filter((turn) => inTurn(finals, turn, passage)).length : 0;
    const searches = [...ran].map((key) => ({ record: byKey.get(key)!, ids: finals.get(key)! }));
    const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
    const denied = searches.filter(({ record, ids }) => {
      const chunks = ids.map((id) => corpus.chunks.get(id)!);
      return filterChunks(principalFor(record.userId), chunks).allowed.length !== chunks.length;
    }).length;
    const text = new Map(searches.map(({ record, ids }) => [jobKey(record.userId, record.query), evidenceTokens(corpus, ids)]));
    out.push(
      `| ${[
        variant.name,
        found("two", "document"),
        found("tuning", "document"),
        found("two", "passage"),
        found("tuning", "passage"),
        `${trademark}/${b2047.length}`,
        gained,
        lost,
        denied,
        searches.filter(({ ids }) => ids.length === 0).length,
        `${mustRefuse.filter((key) => finals.get(key)!.length > 0).length}/${mustRefuse.length}`,
        mean(searches.map(({ ids }) => ids.length)).toFixed(1),
        mean([...text.values()]).toFixed(0),
        mean(asked.map((turn) => turn.queries.reduce((sum, query) => sum + text.get(keyOf(turn, query))!, 0))).toFixed(0),
      ].join(" | ")} |`,
    );
    if (variant.fingerprint?.relevanceFloor || variant.atLeast) {
      gainRows.push(`- ${variant.name}: ${[...gains].map(([name, count]) => `${name} ${count}`).join(", ") || "nothing"}`);
    }
  }
  out.push("", "## Which recorded turns gain", "", ...gainRows);
  out.push("", "## The highest floor that finds a missed document, turn by turn", "", "A document's best score in any of the turn's searches. A floor just under a common score is a cliff.", "");
  for (const [id, wanted] of targets) {
    for (const target of wanted.filter((item) => item.kind === "document")) {
      const own = asked.filter((turn) => turn.id === id);
      if (own.every((turn) => inTurn(shipped, turn, target))) continue;
      const best = own.map((turn) =>
        Math.max(
          ...turn.queries.map((query) => {
            const { headChunkIds, scores } = byKey.get(keyOf(turn, query))!;
            return Math.max(0, ...headChunkIds.filter((chunk) => target.ids.includes(chunk)).map((chunk) => scores.plain[chunk]));
          }),
        ),
      );
      out.push(`- ${id} ${target.documentId}: ${best.sort((left, right) => right - left).map((score) => score.toFixed(4)).join(", ")}`);
    }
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
