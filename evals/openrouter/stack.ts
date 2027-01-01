/**
 * The live Brightwell evals on the whole app, with the models it ships, for a machine that may not hold a Cloudflare token.
 * run.ts starts a step, holds the caps and saves what may be public.
 *
 * A fresh Brain runs beside this process (workers/brain/eval/stack.ts). Its calls to OpenRouter go through the gateway
 * here, which adds the key, books each call's worst price before it's sent and writes down what it cost. So neither the
 * Brain nor the harness is ever given the key, and nothing they print can hold it.
 */
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, openSync, readFileSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import { json } from "node:stream/consumers";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as WebStream } from "node:stream/web";

import { FOLLOW_UP_LOCKED_FILE, loadBrightwellConversations } from "../../src/lib/eval/brightwell-conversations";
import { BRIGHTWELL_TUNING_FILE, loadBrightwellQuestions, LOCKED_SET_SIZE } from "../../src/lib/eval/brightwell-questions";
import { brightwellOutputPaths, writeJson, type BrightwellAnswerScore } from "../../src/lib/eval/live-brightwell-eval";
import { KEYWORDS_ONLY, TURN_NOT_SCORED_EXIT } from "../../src/lib/eval/live-northwind-eval";
import { ABSTENTION_CATEGORIES } from "../../src/lib/eval/score-northwind-answer";
import { MODELS } from "../../src/lib/models/models";
import { CHAT_MODEL_ID } from "../../src/lib/models/selection";
import { PRICES, worstPrice } from "../attach/meter";
import { CallFailed, Stopped, type Bill, type Call, type Client } from "./client";
import { count, dollars, percentile, seconds, sum, table, type Step } from "./report";
import type { Candidate } from "./shortlist";

/** What the app runs for a question, with who may run it: checked against the no-retention list before anything is paid. */
const APP_MODELS: Candidate[] = [MODELS.answer, MODELS.embedding, MODELS.rerank].map(({ id, providers }) => ({ id, endpoints: [...providers], price: PRICES[id] }));
/** Answers wait on the providers nearly all the time, so four at once don't get in each other's way. */
const SIDE_BY_SIDE = 4;
/** A harness that is stopped by a failed call goes on where it was. It may come back with nothing new this often in a row. */
const MORE_TRIES = 2;
/** Before it goes on: a minute after a try that answered nothing, as the provider may be down. */
const WAIT_MS = { afterAnswers: 5_000, afterNone: 60_000 };
/** Well inside the job's own 30 minutes, so that what was paid for is saved before GitHub ends it. */
const HARNESS_LIMIT_MS = 22 * 60_000;
const START_LIMIT_MS = 180_000;
const ROOT = path.resolve(__dirname, "../..");
const BIN = path.join(ROOT, "node_modules/.bin");

type Harness = {
  script: string;
  flags: string[];
  files: ReturnType<typeof brightwellOutputPaths>;
  /** How many turns make a whole run. */
  planned: () => number;
  /** Whether it can go on after a failed call. */
  canGoOn: boolean;
  /** Where the artifact of a stopped run is, by its number, for a step that may be continued in a new run. */
  continuedFrom?: (run: string) => string;
};
const HARNESSES = {
  tuning: {
    script: "live-brightwell-eval.ts",
    flags: ["--questions", BRIGHTWELL_TUNING_FILE, "--side-by-side", String(SIDE_BY_SIDE)],
    files: brightwellOutputPaths(CHAT_MODEL_ID, BRIGHTWELL_TUNING_FILE),
    planned: () => loadBrightwellQuestions(BRIGHTWELL_TUNING_FILE).questions.length,
    canGoOn: true,
  },
  locked: {
    script: "live-brightwell-eval.ts",
    flags: ["--side-by-side", String(SIDE_BY_SIDE)],
    files: brightwellOutputPaths(CHAT_MODEL_ID),
    planned: () => LOCKED_SET_SIZE,
    canGoOn: true,
    continuedFrom: (run) => path.join(ROOT, "eval-output/continued", run, "results.json"),
  },
  followUp: {
    script: "live-follow-up-eval.ts",
    flags: [],
    files: brightwellOutputPaths(CHAT_MODEL_ID, undefined, "follow-up-locked"),
    planned: () => sum(loadBrightwellConversations(FOLLOW_UP_LOCKED_FILE).map(({ turns }) => turns.length)),
    canGoOn: false,
  },
} satisfies Record<string, Harness>;

type PaidCall = { model: string; ms: number } & Bill;
export type Gateway = { url: string; calls: PaidCall[]; stopped: () => Stopped | null; close: () => Promise<void> };
const PATHS: ReadonlySet<string> = new Set<Call["path"]>(["/chat/completions", "/embeddings", "/rerank"]);

/**
 * OpenRouter's three paths on this machine, for the app's own client. A request goes on exactly as the app sent it. An
 * answer without a limit is booked at the one `worstPrice` assumes: a longer one ends the run (`Meter`).
 */
export async function openGateway(client: Client): Promise<Gateway> {
  const calls: PaidCall[] = [];
  const open = new Set<Promise<void>>();
  let stopped: Stopped | null = null;
  const pass = async (request: IncomingMessage, reply: ServerResponse): Promise<void> => {
    // Once the run has to end, no smaller call slips through under the cap.
    if (stopped || request.method !== "POST" || !PATHS.has(request.url ?? "")) return void reply.writeHead(stopped ? 402 : 404).end();
    let model = "unnamed";
    const started = performance.now();
    const write = (bill: Bill) => void calls.push({ model, ms: Math.round(performance.now() - started), ...bill });
    try {
      const body = (await json(request)) as Record<string, unknown>;
      model = String(body.model);
      const { usd: worstUsd } = worstPrice(model, body);
      // The app stopped waiting, so the call stops too.
      const gone = new AbortController();
      reply.on("close", () => gone.abort());
      const { response, bill } = await client.forward({ path: request.url as Call["path"], body, worstUsd, signal: gone.signal });
      const written = bill.then(write, (error: Stopped) => void (stopped ??= error));
      const kept = ["content-type", "retry-after"].filter((name) => response.headers.has(name));
      reply.writeHead(response.status, Object.fromEntries(kept.map((name) => [name, response.headers.get(name)!])));
      // A reply that breaks off is counted by its bill. Here it only has to reach the app broken, never as a whole one.
      if (response.body) await pipeline(Readable.fromWeb(response.body as WebStream), reply).catch(() => void reply.destroy());
      else reply.end();
      await written;
    } catch (error) {
      if (error instanceof CallFailed) write({ failed: error.message });
      else stopped ??= error instanceof Stopped ? error : new Stopped("the app sent a request that has no price here");
      if (!reply.headersSent) reply.writeHead(stopped ? 402 : 502).end();
    }
  };
  const server = createServer((request, reply) => {
    const passed = pass(request, reply).finally(() => open.delete(passed));
    open.add(passed);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    calls,
    stopped: () => stopped,
    close: async () => {
      server.close();
      server.closeAllConnections();
      await Promise.all(open);
    },
  };
}

/** What a child process is given: enough to run, and nothing of this job's. */
const childEnv = () => ({ PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "production" as const, CI: "true", NO_COLOR: "1", WRANGLER_SEND_METRICS: "false" });
/** In a group of its own, as Wrangler starts more. */
const start = (bin: string, args: string[], output: number | "pipe") =>
  spawn(path.join(BIN, bin), args, { cwd: ROOT, env: childEnv(), detached: true, stdio: ["ignore", output, output] });
const ended = (child: ChildProcess) => new Promise<number | null>((resolve) => child.once("error", () => resolve(null)).once("close", resolve));
function stop(child: ChildProcess): void {
  if (child.pid === undefined) return;
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
  }
}
const freePort = () =>
  new Promise<number>((resolve) => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => resolve(port));
    });
  });

type Brain = { url: string; log: () => string; stop: () => void };
/** A fresh Brain on empty databases, as evals/README.md describes, with exact vector search on this machine. */
async function startBrain(gatewayUrl: string): Promise<Brain> {
  const folder = mkdtempSync(path.join(tmpdir(), "stack-eval-"));
  const logFile = path.join(folder, "brain.log");
  const output = openSync(logFile, "a");
  const log = () => readFileSync(logFile, "utf8").split("\n").slice(-200).join("\n");
  const local = ["-c", path.join(ROOT, "evals/attach/wrangler.jsonc"), "--persist-to", path.join(folder, "state")];
  for (const database of ["attach-eval-corpus", "attach-eval-operations"]) {
    const code = await ended(start("wrangler", ["d1", "migrations", "apply", database, "--local", ...local], output));
    if (code !== 0) throw new Stopped(`the Brain's databases couldn't be made:\n${log()}`);
  }
  const [port, inspector] = [await freePort(), await freePort()];
  const worker = start(
    "wrangler",
    ["dev", "workers/brain/eval/stack.ts", ...local, "--ip", "127.0.0.1", "--port", String(port), "--inspector-port", String(inspector), "--var", `MODEL_GATEWAY:${gatewayUrl}`, "--show-interactive-dev-session=false"],
    output,
  );
  const brain = {
    url: `http://127.0.0.1:${port}`,
    log,
    stop: () => {
      stop(worker);
      rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
    },
  };
  let isOver = false;
  void ended(worker).then(() => (isOver = true));
  for (const until = Date.now() + START_LIMIT_MS; ; await new Promise((resolve) => setTimeout(resolve, 500))) {
    // Nothing listens until it's up, so a refused connection is expected.
    const isUp = await fetch(`${brain.url}/health`).then((response) => response.ok, () => false);
    if (isUp) return brain;
    if (isOver || Date.now() > until) {
      const why = `the Brain didn't start:\n${log()}`;
      brain.stop();
      throw new Stopped(why);
    }
  }
}

/** How a harness ended, and the last thing it said that wasn't its progress: why it stopped. */
type End = { code: number | null; lastWords: string };
/** Runs the harness once. Only what it says beside its findings is shown: those name questions and answers. */
async function runHarness(harness: Harness, flags: string[], log: (line: string) => void, limitMs: number): Promise<End> {
  const child = start("jiti", [path.join("src/lib/eval", harness.script), ...flags, ...harness.flags], "pipe");
  child.stdout!.resume();
  let lastWords = "it gave no reason";
  createInterface({ input: child.stderr! }).on("line", (line) => {
    log(line);
    if (line.trim() && !/^live \S+/.test(line)) lastWords = line;
  });
  let isOverTime = false;
  const timer = setTimeout(() => ((isOverTime = true), stop(child)), limitMs);
  const code = await ended(child);
  clearTimeout(timer);
  return { code, lastWords: isOverTime ? `its ${HARNESS_LIMIT_MS / 60_000} minutes were over` : lastWords };
}

type Row = BrightwellAnswerScore;
type Saved = { results: Row[]; notScored?: string[] };
/** What results.json holds, so that a stopped run can be continued from it. */
type Kept = { findings: Findings | null; run: Saved | null; code: string };
/** The app, its documents and the harness as git knows them. Answers of two versions never make one score. */
const codeNow = () => execFileSync("git", ["rev-parse", "HEAD:src", "HEAD:workers", "HEAD:package-lock.json"], { cwd: ROOT, encoding: "utf8" }).trim().split("\n").join(" ");
type Findings = {
  model: string;
  harnessGitSha: string | null;
  seedDigest: string;
  questionSetDigest: string;
  pipelineVersion: string | null;
  latency: { p50Ms: number; p95Ms: number } | null;
};
const read = <T>(file: string): T | null => (existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as T) : null);

/** Scores, ids and times. What was asked and answered is in results.json only. */
function reportOf(input: { saved: Saved | null; findings: Findings | null; calls: PaidCall[]; planned: number; stopped: string | null; from: string | undefined }): string[] {
  const { findings, calls, planned, stopped, from } = input;
  const { results, notScored = [] } = input.saved ?? { results: [] };
  const right = (rows: Row[]) => count(rows, ({ status }) => status === "pass");
  const mustRefuse = results.filter(({ category }) => ABSTENTION_CATEGORIES.has(category as never));
  const ids = (rows: Row[]) => rows.map(({ questionId }) => questionId).join(", ") || "none";
  const leaked = results.filter(({ detail }) => detail.startsWith("Retrieved forbidden documents"));
  const firstWords = results.flatMap(({ earlyParagraphs }) => earlyParagraphs?.firstMs ?? []);
  const usd = (rows: PaidCall[]) => sum(rows.map((call) => (call.failed === null ? (call.usd ?? 0) : 0)));
  const models = [...new Set(calls.map(({ model }) => model))];
  const isWhole = stopped === null && results.length === planned;
  const score = `${right(results)} right, ${leaked.length} leaks, ${count(mustRefuse, ({ answerType }) => answerType === "insufficient_evidence")} of the ${mustRefuse.length} that must be refused`;
  return [
    isWhole ? `**${results.length} of ${planned} asked: ${score}.**` : `**${results.length} of ${planned} asked. This is NOT a result.** Of those ${results.length}: ${score}.`,
    ...(stopped === null ? [] : ["", `It stopped because: ${stopped}`]),
    ...(from ? ["", `It continues run ${from}, whose answers weren't asked again. The calls below are this run's own.`] : []),
    "",
    ...table(
      ["Kind", "Right", "Asked"],
      [...new Set(results.map(({ category }) => category))].map((kind) => [kind, right(results.filter(({ category }) => category === kind)), count(results, ({ category }) => category === kind)]),
    ),
    "",
    `Missed: ${ids(results.filter(({ status }) => status === "fail"))}. Leaked: ${ids(leaked)}.`,
    ...(findings
      ? [
          `Whole answer: p50 ${seconds(findings.latency?.p50Ms ?? null)}, p95 ${seconds(findings.latency?.p95Ms ?? null)}.`,
          firstWords.length > 0
            ? `First words: p50 ${seconds(percentile(firstWords, 0.5))}, p95 ${seconds(percentile(firstWords, 0.95))}, in ${firstWords.length} answers.`
            : "First words: with the whole answer, as the app shows nothing earlier (EARLY_PARAGRAPHS is off).",
          `Model ${findings.model}, configuration ${findings.pipelineVersion}.`,
          `Answer key ${findings.questionSetDigest}, documents ${findings.seedDigest}, code ${findings.harnessGitSha}.`,
        ]
      : []),
    `Turns that weren't valid, because a call in them failed: ${notScored.length}, of which ${count(notScored, (why) => why.includes(KEYWORDS_ONLY))} had searched by keywords only. None of them is scored: ${notScored.map((why) => why.split(":")[0]).join(", ") || "none"}.`,
    "Vector search: exact, on this machine, not Vectorize.",
    "",
    ...table(
      ["Model", "Calls", "Failed", "Cost", "Providers"],
      models.map((model) => {
        const all = calls.filter((call) => call.model === model);
        const providers = [...new Set(all.flatMap((call) => (call.failed === null ? [call.provider] : [])))];
        return [model, all.length, count(all, ({ failed }) => failed !== null), dollars(usd(all)), providers.join(", ")];
      }),
    ),
  ];
}

/** What has to be typed to ask the locked 120: for the first time, or to go on with a run that stopped. */
const CONTINUES = /^continue the locked run (\d+)$/;
export const LOCKED_CONFIRMATION = new RegExp(`^ask the locked 120 once$|${CONTINUES.source}`);
export const LOCKED_WORDS = '"ask the locked 120 once", or "continue the locked run <its number>" for one that stopped';

/** What a step starts on this machine. Tests pass their own. */
export type Machine = { startBrain: typeof startBrain; runHarness: typeof runHarness };

export const stackStep =
  (harness: Harness, machine: Machine = { startBrain, runHarness }, waitMs = WAIT_MS): Step =>
  async ({ client, log, keep, confirmation }) => {
    const { files } = harness;
    const planned = harness.planned();
    const code = codeNow();
    if (existsSync(files.checkpoint) || existsSync(files.findings)) throw new Stopped("an earlier run's answers are in eval-output: move them away first");
    const from = harness.continuedFrom && CONTINUES.exec(confirmation ?? "")?.[1];
    if (from) {
      const earlier = read<Kept>(harness.continuedFrom!(from));
      if (!earlier?.run) throw new Stopped(`run ${from} kept no answers, so there's nothing to continue`);
      if (earlier.findings) throw new Stopped(`run ${from} asked every question, so there's nothing to continue`);
      if (earlier.code !== code) throw new Stopped(`the app or the harness changed since run ${from}, and answers of two versions don't make one score`);
      writeJson(files.checkpoint, earlier.run);
    }
    const gateway = await openGateway(client);
    let brain: Brain | null = null;
    let why: string | null = null;
    let findings: Findings | null = null;
    let saved: Saved | null = null;
    try {
      brain = await machine.startBrain(gateway.url);
      const until = Date.now() + HARNESS_LIMIT_MS;
      const answered = () => read<Saved>(files.checkpoint)?.results.length ?? 0;
      let triesInVain = 0;
      for (;;) {
        const before = answered();
        // With answers there it only ever goes on, so none of them is asked again.
        const flags = existsSync(files.checkpoint) ? ["--go-on"] : [];
        const end = await machine.runHarness(harness, ["--live", brain.url, ...flags], log, until - Date.now());
        why = gateway.stopped()?.message ?? (end.code === 0 ? null : end.lastWords);
        if (end.code !== TURN_NOT_SCORED_EXIT || !harness.canGoOn || gateway.stopped()) break;
        const isInVain = answered() === before;
        triesInVain = isInVain ? triesInVain + 1 : 0;
        if (triesInVain > MORE_TRIES) break;
        const wait = isInVain ? waitMs.afterNone : waitMs.afterAnswers;
        if (Date.now() + wait >= until) {
          why = `its ${HARNESS_LIMIT_MS / 60_000} minutes were over, after this: ${why}`;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, wait));
      }
    } catch (error) {
      if (!(error instanceof Stopped)) throw error;
      why = error.message;
    } finally {
      const brainLog = why === null ? undefined : brain?.log();
      try {
        brain?.stop();
        await gateway.close();
      } finally {
        findings = read<Findings>(files.findings);
        // The checkpoint holds the answers of a run that didn't reach its end.
        saved = read<Saved>(files.summary) ?? read<Saved>(files.checkpoint);
        keep({ findings, run: saved, code, continues: from, calls: gateway.calls, brainLog } satisfies Kept & Record<string, unknown>);
      }
    }
    return { lines: reportOf({ saved, findings, calls: gateway.calls, planned, stopped: why, from }), stopped: why };
  };

export const STACK_STEPS: Record<string, { run: Step; candidates: Candidate[]; confirmation?: RegExp }> = {
  "stack-tuning": { run: stackStep(HARNESSES.tuning), candidates: APP_MODELS },
  "stack-locked": { run: stackStep(HARNESSES.locked), candidates: APP_MODELS, confirmation: LOCKED_CONFIRMATION },
  "stack-follow-up": { run: stackStep(HARNESSES.followUp), candidates: APP_MODELS },
};
