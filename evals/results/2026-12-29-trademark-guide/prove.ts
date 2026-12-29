/**
 * Free. Proves record.ts, worker.ts, search.ts and replay.ts on the real corpus file, with a stand-in for Vectorize and Workers AI:
 * a stop on a degraded search, a resume, a full run and a replay that must give every result back.
 * Usage: jiti prove.ts <corpus.sqlite> <new out.jsonl>
 */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";

import { EMBEDDING_MODEL } from "../../../src/lib/embeddings/instructions";
import { FakeEmbeddingProvider } from "../../../src/lib/retrieve/fake-embed";
import { FakeReranker } from "../../../src/lib/retrieve/rerank";
import { openCorpus } from "./corpus-file";
import type { Env, SearchJob, SearchRecord } from "./record";
import { loadCorpus, report } from "./replay";
import { readRecords, runSearches, searchJobs } from "./search";
import worker from "./worker";

async function main() {
  const [corpusFile, file] = process.argv.slice(2);
  if (!corpusFile || !file || existsSync(file)) throw new Error("usage: prove.ts <corpus.sqlite> <new out.jsonl>");
  const { chunks } = await loadCorpus(corpusFile);
  const db = openCorpus(corpusFile);
  const { results } = await db
    .prepare("SELECT chunk_id, vector_id, acl_group FROM chunks")
    .bind()
    .all<{ chunk_id: string; vector_id: string; acl_group: string }>();
  const embedder = new FakeEmbeddingProvider(1024);
  const index = await Promise.all(
    results.map(async (row) => ({ ...row, values: Float64Array.from(await embedder.embedQuery(chunks.get(row.chunk_id)!.content)) })),
  );
  let failAt = Infinity;
  let asked = 0;
  const env: Env = {
    CORPUS_DB: db,
    VECTORIZE: {
      query: async (vector, { topK, filter }) => {
        asked += 1;
        if (asked >= failAt) throw new Error("stand-in outage");
        const groups = (filter.acl_group as { $in: string[] }).$in;
        const matches = index
          .filter((row) => groups.includes(row.acl_group))
          .map((row) => {
            let score = 0;
            for (let at = 0; at < vector.length; at += 1) score += vector[at] * row.values[at];
            return { id: row.vector_id, score };
          });
        return { matches: matches.sort((left, right) => right.score - left.score).slice(0, topK) };
      },
    },
    AI: {
      run: async (model, input) => {
        const texts = (input.contexts as Array<{ text: string }>).map((item) => item.text);
        if (model === EMBEDDING_MODEL) return { data: await embedder.embedTexts(texts) };
        return { response: new FakeReranker().rerank(input.query as string, texts).map((score, id) => ({ id, score })) };
      },
    },
  };
  const call = async (job: SearchJob) => {
    const response = await worker.fetch(new Request("http://eval", { method: "POST", body: JSON.stringify(job) }), env);
    const body = (await response.json()) as SearchRecord & { error?: string };
    if (!response.ok) throw new Error(body.error);
    return body;
  };
  const jobs = searchJobs();

  failAt = 60;
  await assert.rejects(runSearches(call, file, jobs), /degraded: the vector search failed|stand-in outage/);
  const stopped = readRecords(file).length;
  assert.ok(stopped > 0 && stopped < 40, `stopped after ${stopped}`);
  // An outage on the pipeline's own vector search, which the pipeline itself survives on keywords alone.
  failAt = 0;
  await assert.rejects(runSearches(call, file, jobs), /degraded: the vector search failed/);
  assert.equal(readRecords(file).length, stopped, "a degraded search is never recorded");
  failAt = Infinity;
  assert.equal(await runSearches(call, file, jobs), jobs.length - stopped, "a resume asks only what's missing");
  assert.equal(await runSearches(call, file, jobs), 0, "a finished run asks nothing");
  assert.equal(new Set(readRecords(file).map((record) => `${record.userId} ${record.query}`)).size, jobs.length);
  const text = await report(corpusFile, file);
  process.stdout.write(`PROVED: stopped at ${stopped}, resumed to ${jobs.length}. The numbers below are the stand-in's.\n${text}\n`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
