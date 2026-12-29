/**
 * Asks the eval Worker every distinct search in queries.json, one JSON line per search. Search only: no
 * answer model. It stops at the first failed or degraded search and never records it; run it again to carry on.
 * Usage: jiti search.ts <Worker URL> <out.jsonl>
 */
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { TUNING_FILES, loadTurns, principalFor } from "./turns";
import type { SearchJob, SearchRecord } from "./record";

/** About 6 reranker calls a search, a second or two each: well under 2,000 requests a minute. */
const CONCURRENCY = 5;

export const jobKey = (userId: string, query: string) => `${userId}\n${query}`;

export function searchJobs(): SearchJob[] {
  const jobs = new Map<string, SearchJob>();
  // b2047 first, so a run that stops early still answers #431.
  const turns = loadTurns().sort((left, right) => Number(right.id === "b2047") - Number(left.id === "b2047"));
  for (const turn of turns) {
    const principal = principalFor(turn.question.principal);
    for (const query of turn.queries) {
      const key = jobKey(principal.userId, query);
      const job = jobs.get(key) ?? { query, principal, expectedDocumentIds: [] };
      job.expectedDocumentIds = [...new Set([...job.expectedDocumentIds, ...turn.question.expected_document_ids])];
      jobs.set(key, job);
    }
  }
  return [...jobs.values()];
}

export function readRecords(file: string): SearchRecord[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as SearchRecord);
}

export async function runSearches(call: (job: SearchJob) => Promise<SearchRecord>, file: string, jobs = searchJobs()): Promise<number> {
  const recorded = readRecords(file);
  const done = new Set(recorded.map((record) => jobKey(record.userId, record.query)));
  const waiting = jobs.filter((job) => !done.has(jobKey(job.principal.userId, job.query)));
  const pins = recorded[0];
  let failure: Error | undefined;
  let count = 0;
  const work = async () => {
    for (let job = waiting.shift(); job && !failure; job = waiting.shift()) {
      try {
        const record = await call(job);
        if (pins && (record.generationId !== pins.generationId || record.fingerprint !== pins.fingerprint)) {
          throw new Error("the corpus or the search settings changed since this file was started: use a new one");
        }
        appendFileSync(file, `${JSON.stringify(record)}\n`);
        count += 1;
        if (count % 100 === 0) process.stderr.write(`${done.size + count} of ${jobs.length}\n`);
      } catch (error) {
        failure ??= new Error(`"${job.query}": ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, work));
  if (failure) throw new Error(`stopped with ${done.size + count} of ${jobs.length} searches recorded: ${failure.message}`);
  return count;
}

if (path.basename(process.argv[1] ?? "") === "search.ts") {
  const [url, file] = process.argv.slice(2);
  if (!url || !file) throw new Error("usage: search.ts <Worker URL> <out.jsonl>");
  const started = Date.now();
  runSearches(async (job) => {
    const response = await fetch(url, { method: "POST", body: JSON.stringify(job), signal: AbortSignal.timeout(60_000) });
    const body = (await response.json()) as SearchRecord & { error?: string };
    if (!response.ok) throw new Error(body.error ?? `HTTP ${response.status}`);
    return body;
  }, file).then(
    (count) => process.stderr.write(`${count} searches in ${Math.round((Date.now() - started) / 1000)} s (${TUNING_FILES.join(", ")})\n`),
    (error: Error) => {
      process.stderr.write(`${error.message}\n`);
      process.exitCode = 1;
    },
  );
}
