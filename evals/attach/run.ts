/** Runs the attach eval against the eval-only Worker. evals/attach/run.sh starts that Worker and calls this. */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

import { brightwellSeedDocuments } from "../../src/lib/eval/brightwell-seed";
import { assertBrightwellCorpus } from "../../src/lib/eval/live-brightwell-eval";
import { ensureSeeded } from "../../src/lib/eval/live-northwind-eval";
import { CHAT_MODEL_ID } from "../../src/lib/models/selection";
import { QUESTION_SETS } from "./cases";
import { bytesOf } from "./files";
import { assertLedgerHolds, assertOneSet, runAttach, type AttachRun, type EvalState } from "./runner";
import { ROUNDS, summarize } from "./score";

const RUNS = path.join(process.cwd(), "eval-output", "attach", "runs");
const PACE_MS = 15_000;
/** An answer takes seconds. A connection that's gone quiet for this long is dead. */
const TIMEOUT_MS = 280_000;

type SetName = keyof typeof QUESTION_SETS;

function argsOf(argv: string[]): { url: string; set: SetName; name: string; only: string[] | null } {
  const values = new Map<string, string>();
  for (let at = 0; at < argv.length; at += 2) {
    const [flag, value] = [argv[at], argv[at + 1]];
    if (!["--url", "--set", "--run", "--only"].includes(flag) || !value) throw new Error("usage: run.sh [--set held-out|fresh] [--run <name>] [--only at01,at22]");
    values.set(flag, value);
  }
  const set = values.get("--set") ?? "main";
  if (!Object.hasOwn(QUESTION_SETS, set)) throw new Error(`no set ${set}: there are ${Object.keys(QUESTION_SETS).join(" and ")}`);
  const cases = QUESTION_SETS[set as SetName];
  const name = values.get("--run") ?? (set === "main" ? "run-1" : set);
  if (!/^[a-z0-9-]+$/.test(name)) throw new Error("--run takes small letters, figures and hyphens");
  const only = values.get("--only")?.split(",") ?? null;
  const unknown = only?.filter((id) => !cases.some((test) => test.id === id));
  if (unknown?.length) throw new Error(`no question ${unknown.join(", ")} in the ${set} set`);
  return { url: values.get("--url")!, set: set as SetName, name, only };
}

const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim();
const load = (file: string) => JSON.parse(readFileSync(file, "utf8")) as AttachRun;

/** Whole or not at all, so a run that's stopped while saving can still be continued. */
function writeJson(file: string, value: unknown): void {
  writeFileSync(`${file}.part`, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(`${file}.part`, file);
}

async function main(): Promise<void> {
  const { url, set, name, only } = argsOf(process.argv.slice(2));
  const cases = QUESTION_SETS[set];
  const send = (pathName: string, init: RequestInit = {}) => fetch(`${url}${pathName}`, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  const state = async (pathName: string) => {
    const response = await send(pathName);
    if (!response.ok) throw new Error(`${pathName}: HTTP ${response.status}`);
    return (await response.json()) as EvalState;
  };

  if (git("status", "--porcelain") !== "") throw new Error("commit first: a run has to say which code it measured");
  const code = git("rev-parse", "HEAD");
  const dir = path.join(RUNS, name);
  const file = path.join(dir, "run.json");
  mkdirSync(dir, { recursive: true });

  const { usd } = await state("/eval/prepare");
  const saved = readdirSync(RUNS).map((other) => path.join(RUNS, other, "run.json")).filter((other) => existsSync(other));
  assertLedgerHolds(saved.map(load), usd);

  const run: AttachRun = existsSync(file) ? load(file) : { code, model: CHAT_MODEL_ID, pipeline: null, rows: [], failedTries: [] };
  if (run.code !== code) throw new Error(`${name} was started on ${run.code.slice(0, 8)}: go on there, or pick another --run`);
  assertOneSet(run, cases);

  const seed = brightwellSeedDocuments();
  await ensureSeeded(url, async () => seed);
  await assertBrightwellCorpus(url, seed.map(({ documentId }) => documentId));
  if ((await state("/eval/state")).vectors === 0) throw new Error("the library has no vectors, so its searches aren't the app's");

  let stopped: unknown = null;
  try {
    await runAttach({
      cases: cases.filter(({ id }) => only === null || only.includes(id)),
      // A few questions first are asked once. The full run keeps those answers.
      rounds: only === null ? ROUNDS : 1,
      run,
      send,
      fileBytes: bytesOf,
      save: (next) => writeJson(file, next),
      log: (line) => console.log(line),
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      now: Date.now,
      paceMs: PACE_MS,
    });
  } catch (error) {
    stopped = error;
  }
  const { usd: booked } = await state("/eval/state");
  const rounds = Array.from({ length: ROUNDS }, (_, index) => run.rows.filter(({ round }) => round === index + 1).map(({ score }) => score));
  const { passed, gates, ...counts } = summarize(cases, rounds);
  // The gates are about the 40 questions, so a run of another set has counts and no gates.
  const isGated = set === "main";
  const summary = { set, code, model: run.model, pipeline: run.pipeline, bookedUsd: booked, ...(isGated ? { passed, gates } : {}), ...counts, failedTries: run.failedTries };
  writeJson(path.join(dir, "summary.json"), summary);
  console.log(JSON.stringify(summary, null, 2));
  const result = isGated
    ? passed ? "Every gate is met." : "Not every gate is met."
    : `${set}: ${counts.bothSides.good} of ${counts.bothSides.of} with both sides, ${counts.quotes.questionsWithAnExtraQuote.length} answers with a quote where none helps.`;
  console.log(`${run.rows.length} of ${cases.length * ROUNDS} answers. ${result} Tries that failed: ${run.failedTries.length}. Saved in ${path.relative(process.cwd(), dir)}`);
  if (stopped) throw stopped;
  if (isGated && !passed && only === null) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
