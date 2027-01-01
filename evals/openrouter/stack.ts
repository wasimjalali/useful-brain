/**
 * The live Brightwell evals on the whole app, with the models it ships, for a machine that may not hold a Cloudflare token.
 * run.ts starts a step, holds the caps and saves what may be public.
 *
 * A fresh Brain runs beside this process (workers/brain/eval/stack.ts). Its calls to OpenRouter go through the gateway
 * here, which adds the key, books each call's worst price before it's sent and writes down what it cost. So neither the
 * Brain nor the harness is ever given the key, and nothing they print can hold it.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, openSync, readFileSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { json } from "node:stream/consumers";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as WebStream } from "node:stream/web";

import { BRIGHTWELL_TUNING_FILE } from "../../src/lib/eval/brightwell-questions";
import { brightwellOutputPaths, type BrightwellAnswerScore } from "../../src/lib/eval/live-brightwell-eval";
import { TURN_NOT_SCORED_EXIT } from "../../src/lib/eval/live-northwind-eval";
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
/** A harness that is stopped by a failed call goes on where it was, this often. */
const MORE_TRIES = 2;
const WAIT_MS = 60_000;
/** Well inside the job's own 30 minutes, so that what was paid for is saved before GitHub ends it. */
const HARNESS_LIMIT_MS = 22 * 60_000;
const START_LIMIT_MS = 180_000;
const ROOT = path.resolve(__dirname, "../..");
const BIN = path.join(ROOT, "node_modules/.bin");

type Harness = { script: string; flags: string[]; files: ReturnType<typeof brightwellOutputPaths>; canGoOn: boolean };
const HARNESSES = {
  tuning: {
    script: "live-brightwell-eval.ts",
    flags: ["--questions", BRIGHTWELL_TUNING_FILE, "--side-by-side", String(SIDE_BY_SIDE)],
    files: brightwellOutputPaths(CHAT_MODEL_ID, BRIGHTWELL_TUNING_FILE),
    canGoOn: true,
  },
  locked: {
    script: "live-brightwell-eval.ts",
    flags: ["--side-by-side", String(SIDE_BY_SIDE)],
    files: brightwellOutputPaths(CHAT_MODEL_ID),
    canGoOn: true,
  },
  followUp: {
    script: "live-follow-up-eval.ts",
    flags: [],
    files: brightwellOutputPaths(CHAT_MODEL_ID, undefined, "follow-up-locked"),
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

/** Runs the harness once. Only its progress and its last words are shown: its findings name questions and answers. */
async function runHarness(harness: Harness, flags: string[], log: (line: string) => void, limitMs: number): Promise<number | null> {
  const child = start("jiti", [path.join("src/lib/eval", harness.script), ...flags, ...harness.flags], "pipe");
  child.stdout!.resume();
  child.stderr!.setEncoding("utf8").on("data", (text: string) => text.split("\n").filter(Boolean).forEach(log));
  const timer = setTimeout(() => stop(child), limitMs);
  const code = await ended(child);
  clearTimeout(timer);
  return code;
}

type Row = BrightwellAnswerScore;
type Saved = { results: Row[] };
type Findings = {
  model: string;
  harnessGitSha: string | null;
  seedDigest: string;
  questionSetDigest: string;
  pipelineVersion: string | null;
  latency: { p50Ms: number; p95Ms: number } | null;
  live: { vectorDegradedTurns: number };
};
const read = <T>(file: string): T | null => (existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as T) : null);

/** Scores, ids and times. What was asked and answered is in results.json only. */
function reportOf(results: Row[], findings: Findings | null, calls: PaidCall[], tries: number): string[] {
  const right = (rows: Row[]) => count(rows, ({ status }) => status === "pass");
  const mustRefuse = results.filter(({ category }) => ABSTENTION_CATEGORIES.has(category as never));
  const ids = (rows: Row[]) => rows.map(({ questionId }) => questionId).join(", ") || "none";
  const leaked = results.filter(({ detail }) => detail.startsWith("Retrieved forbidden documents"));
  const firstWords = results.flatMap(({ earlyParagraphs }) => earlyParagraphs?.firstMs ?? []);
  const usd = (rows: PaidCall[]) => sum(rows.map((call) => (call.failed === null ? (call.usd ?? 0) : 0)));
  const models = [...new Set(calls.map(({ model }) => model))];
  return [
    `**${right(results)} of ${results.length} right, ${leaked.length} leaks, ${count(mustRefuse, ({ answerType }) => answerType === "insufficient_evidence")} of ${mustRefuse.length} refused.**`,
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
          `Turns that searched by keywords only: ${findings.live.vectorDegradedTurns}.`,
          `Model ${findings.model}, configuration ${findings.pipelineVersion}.`,
          `Answer key ${findings.questionSetDigest}, documents ${findings.seedDigest}, code ${findings.harnessGitSha}.`,
        ]
      : []),
    `Gone on after a failed call: ${tries} times. Vector search: exact, on this machine, not Vectorize.`,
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

/** What a step starts on this machine. Tests pass their own. */
export type Machine = { startBrain: typeof startBrain; runHarness: typeof runHarness };

export const stackStep =
  (harness: Harness, machine: Machine = { startBrain, runHarness }, waitMs = WAIT_MS): Step =>
  async ({ client, log, keep }) => {
    const { files } = harness;
    if (existsSync(files.checkpoint) || existsSync(files.findings)) throw new Stopped("an earlier run's answers are in eval-output: move them away first");
    const gateway = await openGateway(client);
    let brain: Brain | null = null;
    let tries = 0;
    let why: string | null = null;
    let findings: Findings | null = null;
    let saved: Saved | null = null;
    try {
      brain = await machine.startBrain(gateway.url);
      const until = Date.now() + HARNESS_LIMIT_MS;
      const ask = (flags: string[]) => machine.runHarness(harness, ["--live", brain!.url, ...flags], log, until - Date.now());
      let code = await ask([]);
      while (code === TURN_NOT_SCORED_EXIT && harness.canGoOn && !gateway.stopped() && tries < MORE_TRIES) {
        tries += 1;
        await new Promise((resolve) => setTimeout(resolve, waitMs));
        code = await ask(["--resume"]);
      }
      if (code !== 0) why = "the harness stopped before its last question, for the reason above";
      why = gateway.stopped()?.message ?? why;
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
        keep({ findings, run: saved, calls: gateway.calls, goneOn: tries, brainLog });
      }
    }
    return { lines: reportOf(saved?.results ?? [], findings, gateway.calls, tries), stopped: why };
  };

/** What has to be typed to ask the locked 120. */
export const LOCKED_CONFIRMATION = "ask the locked 120 once";
export const STACK_STEPS: Record<string, { run: Step; candidates: Candidate[]; confirmation?: string }> = {
  "stack-tuning": { run: stackStep(HARNESSES.tuning), candidates: APP_MODELS },
  "stack-locked": { run: stackStep(HARNESSES.locked), candidates: APP_MODELS, confirmation: LOCKED_CONFIRMATION },
  "stack-follow-up": { run: stackStep(HARNESSES.followUp), candidates: APP_MODELS },
};
