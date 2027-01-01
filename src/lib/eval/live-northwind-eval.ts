import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";

import { ingestNorthwind } from "./ingest-northwind";
import { coverageGaps } from "./northwind-coverage";
import {
  ABSTENTION_CATEGORIES,
  EVAL_CATEGORIES,
  loadNorthwindCorpus,
  loadQuestions,
  type EvalCategory,
  type EvalQuestion,
  type NorthwindDocument,
} from "./northwind-loader";
import { runRetrievalEvals, type RetrievalEvalReport } from "./run-retrieval-eval";
import {
  scoreNorthwindAnswer,
  type NorthwindAnswerForEval,
  type NorthwindAnswerScore,
} from "./score-northwind-answer";
import { firstSearchVersion, type FirstSearchMode } from "../agent/first-search";
import type { FailedTurnRef } from "../rag/app-errors";
import type { GroundedAnswerResponse } from "../rag/grounded-answer";
import { CHAT_MODEL_ID, type ReasoningEffort } from "../models/selection";

export const EVAL_OUTPUT_DIR = path.join(process.cwd(), "eval-output");
const LOCKED_QUESTIONS_FILE = path.join(process.cwd(), "content/northwind/questions.json");

/** Canonical, case-folded path, so a symlink, `..` or case variant compares equal. */
export function canonicalPath(file: string): string {
  let resolved = path.resolve(file);
  try {
    resolved = realpathSync.native(resolved);
  } catch {
    // A path that does not exist cannot be the locked file through a link;
    // compare its resolved spelling.
  }
  return resolved.toLowerCase();
}

function isLockedQuestionsFile(file: string): boolean {
  return canonicalPath(file) === canonicalPath(LOCKED_QUESTIONS_FILE);
}

/**
 * Loads a tuning question file against the corpus. A file that yields no
 * questions (an empty list or a misspelled key) fails closed: it must never
 * produce an empty run that reads as a clean pass.
 */
export function loadTuningQuestions(file: string, documents: NorthwindDocument[]): EvalQuestion[] {
  const { questions } = loadQuestions(file, documents);
  if (questions.length === 0) {
    throw new Error(`${path.basename(file)} has no questions`);
  }
  return questions;
}

/**
 * Which harness build produced a run. The Brain's own prompt and pipeline
 * versions are recorded per run from its responses; this is the commit of
 * the harness checkout, which can differ from the Brain under test.
 */
export function harnessProvenance(
  cwd: string = process.cwd(),
): { harnessGitSha: string | null; harnessDirty: boolean | null } {
  // git's own stderr ("not a git repository") stays out of the run log.
  const options = { cwd, encoding: "utf8" as const, stdio: ["ignore", "pipe", "ignore"] as ["ignore", "pipe", "ignore"] };
  try {
    const sha = execFileSync("git", ["rev-parse", "HEAD"], options).trim();
    const status = execFileSync("git", ["status", "--porcelain", "--untracked-files=no"], options);
    return { harnessGitSha: sha, harnessDirty: status.trim().length > 0 };
  } catch {
    return { harnessGitSha: null, harnessDirty: null };
  }
}

// Bumped when scoring semantics change so a resume never mixes rows scored
// under different identity or metric rules.
const HARNESS_VERSION = 7;

/** A scored turn with the answer it scored, so a changed key or scorer can be run on it again. */
export type LiveResult = NorthwindAnswerScore & { given?: NorthwindAnswerForEval };

type LiveCheckpoint = {
  harnessVersion?: number;
  brainUrl: string;
  generationId: string | null;
  model?: string;
  /** Answer-pipeline build the rows were produced by (prompt + retrieval fingerprint). */
  pipelineVersion?: string;
  /** Digest of the loaded question set the rows were scored against. */
  questionSetDigest?: string;
  /** Whether unavailable turns were scored as failures; a resume must use the same setting. */
  scoreUnavailable?: boolean;
  results: LiveResult[];
  latenciesMs?: Record<string, number>;
  /** Why a turn wasn't scored and had to be asked again, for each time it happened. */
  notScored?: string[];
};

export function questionSetDigest(questions: EvalQuestion[]): string {
  const canonical = questions.map((question) => ({
    id: question.questionId,
    category: question.category,
    query: question.query,
    expected: question.expectedDocumentIds,
    forbidden: question.forbiddenDocumentIds,
    sections: question.expectedSections,
    // Left out when undefined, so older sets keep their digest.
    alsoAccepted: question.alsoAcceptedDocumentIds,
    mustNotCite: question.mustNotCiteDocumentIds,
    facts: question.expectedFacts,
    wrong: question.wrongStatements,
    principal: question.principal,
  }));
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex").slice(0, 32);
}

/**
 * Per-model output files so one candidate's run never overwrites another's.
 * A run over a non-locked question file (`--questions`) writes under
 * `eval-output/tuning/<file name>/`, so a tuning run can never be mistaken
 * for, or resumed into, the locked 120-question run.
 */
export function outputPaths(model: string | undefined, questionsFile?: string) {
  const suffix = model
    ? `.${model.replace(/^@cf\//, "").replace(/[^a-zA-Z0-9.-]+/g, "-")}`
    : "";
  const dir = questionsFile
    ? path.join(
        EVAL_OUTPUT_DIR,
        "tuning",
        path.basename(questionsFile).replace(/\.json$/i, "").replace(/[^a-zA-Z0-9.-]+/g, "-"),
      )
    : EVAL_OUTPUT_DIR;
  return {
    checkpoint: path.join(dir, `live-checkpoint${suffix}.json`),
    summary: path.join(dir, `live-summary${suffix}.json`),
    findings: path.join(dir, `findings${suffix}.json`),
    retrievalReport: path.join(dir, "retrieval-report.json"),
  };
}

export function parseArgs(argv: string[]) {
  const liveIndex = argv.indexOf("--live");
  const brainUrl = (liveIndex >= 0 ? argv[liveIndex + 1] : process.env.NORTHWIND_EVAL_LIVE_URL) ?? "";
  if (liveIndex >= 0 && (!brainUrl || brainUrl.startsWith("--"))) {
    throw new Error("--live requires a Brain URL");
  }
  const modelIndex = argv.indexOf("--model");
  const model = modelIndex >= 0 ? argv[modelIndex + 1] : undefined;
  if (modelIndex >= 0 && (!model || model.startsWith("--"))) {
    // Fail closed: a dangling --model must never silently evaluate the
    // production model and record the run as the baseline.
    throw new Error("--model requires a model id");
  }
  const questionsIndex = argv.indexOf("--questions");
  const questionsArg = questionsIndex >= 0 ? argv[questionsIndex + 1] : undefined;
  if (questionsIndex >= 0 && (!questionsArg || questionsArg.startsWith("--"))) {
    // Fail closed: a dangling --questions must never fall back to the
    // locked battery and record a tuning run as the baseline.
    throw new Error("--questions requires a question file");
  }
  const questionsFile = questionsArg ? path.resolve(questionsArg) : undefined;
  if (questionsFile && isLockedQuestionsFile(questionsFile)) {
    throw new Error("--questions is for tuning sets; run the locked battery without it");
  }
  return {
    live: Boolean(brainUrl),
    brainUrl: brainUrl.replace(/\/$/, ""),
    resume: argv.includes("--resume") || process.env.NORTHWIND_EVAL_RESUME === "1",
    scoreUnavailable: argv.includes("--score-unavailable"),
    model,
    questionsFile,
  };
}

function countByCategory(questions: EvalQuestion[]): Record<EvalCategory, number> {
  const counts = Object.fromEntries(EVAL_CATEGORIES.map((category) => [category, 0])) as Record<
    EvalCategory,
    number
  >;
  for (const question of questions) {
    counts[question.category] += 1;
  }
  return counts;
}

function writeJson(file: string, value: unknown) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

async function runRetrievalLayer(
  questions: EvalQuestion[],
  documents: NorthwindDocument[],
  reportFile: string,
) {
  const { pipeline } = await ingestNorthwind(documents);
  const report = await runRetrievalEvals(pipeline, questions, 3);
  writeJson(reportFile, report);
  return report;
}

const BRAIN_ATTEMPTS = 4;

/** A turn that wasn't scored because something in it was down. Asking it again is right (`--resume`); any other error needs a person. */
export class TurnNotScored extends Error {}
/** How a harness ends on one, so that what started it can tell. */
export const TURN_NOT_SCORED_EXIT = 75;

/** A turn that returned 503 on every attempt. */
export class BrainTurnUnavailable extends TurnNotScored {
  constructor(message: string) {
    super(message);
    this.name = "BrainTurnUnavailable";
  }
}

/**
 * The Brain's own error body, or null. A platform or proxy 503 (an HTML page,
 * an empty body) is not the Brain reporting an unavailable turn and must keep
 * stopping the run.
 */
async function brainErrorBody(response: Response): Promise<{ code?: unknown; turn?: FailedTurnRef } | null> {
  try {
    return (await response.json()) as { code?: unknown; turn?: FailedTurnRef } | null;
  } catch {
    return null;
  }
}

/**
 * A request, or how to build each attempt's. A saved turn needs the second
 * form: its failed attempt is stored, so the next one retries that turn
 * instead of sending the same request id again.
 */
type BrainRequest = RequestInit | ((failedTurn: FailedTurnRef | undefined) => RequestInit);

/**
 * Retries 429 and 5xx with backoff, then throws with every attempt's status.
 * A turn the Brain reports as unavailable (503 UNAVAILABLE: a retrieval
 * backend or the model failed, or the agent hit its search budget) is never
 * scored by default: the run stops loudly and can resume with --resume once
 * the Brain is healthy. With --score-unavailable it is scored as a failure.
 */
export async function brainJson<T>(brainUrl: string, pathName: string, request: BrainRequest = {}): Promise<T> {
  const statuses: number[] = [];
  let failedTurn: FailedTurnRef | undefined;
  let lastUnavailableBody = false;
  for (let attempt = 0; attempt < BRAIN_ATTEMPTS; attempt += 1) {
    const init = typeof request === "function" ? request(failedTurn) : request;
    const response = await fetch(`${brainUrl}${pathName}`, {
      ...init,
      headers: {
        "content-type": "application/json",
        ...(init.headers ?? {}),
      },
    });
    if (response.status === 429 || response.status >= 500) {
      statuses.push(response.status);
      const body = await brainErrorBody(response);
      lastUnavailableBody = response.status === 503 && body?.code === "UNAVAILABLE";
      failedTurn = body?.turn ?? failedTurn;
      if (attempt < BRAIN_ATTEMPTS - 1) {
        await sleep(1000 * 2 ** attempt);
      }
      continue;
    }
    const payload = (await response.json()) as T & { code?: string; message?: string };
    if (!response.ok) {
      throw new Error(payload.message ?? `Brain ${pathName} returned ${response.status}`);
    }
    return payload;
  }
  const message = `Brain ${pathName} failed after ${BRAIN_ATTEMPTS} attempts (statuses ${statuses.join(", ")})${
    pathName === "/turns" ? "; the question was not scored" : ""
  }`;
  if (pathName === "/turns" && lastUnavailableBody && statuses.every((status) => status === 503)) {
    throw new BrainTurnUnavailable(message);
  }
  // A turn that only met a 500 or a busy provider may be asked again too. It's never scored as a failure.
  throw pathName === "/turns" ? new TurnNotScored(message) : new Error(message);
}

/** One live turn; any failure names the question it stopped the run on. */
export async function liveTurn(
  brainUrl: string,
  questionId: string,
  request: BrainRequest,
): Promise<GroundedAnswerResponse> {
  try {
    return await brainJson<GroundedAnswerResponse>(brainUrl, "/turns", request);
  } catch (error) {
    const message = `${questionId}: ${error instanceof Error ? error.message : String(error)}`;
    if (error instanceof BrainTurnUnavailable) throw new BrainTurnUnavailable(message);
    throw error instanceof TurnNotScored ? new TurnNotScored(message) : new Error(message);
  }
}

/** The failed row for a turn that stayed unavailable through every retry. */
export function unavailableScore(question: EvalQuestion): NorthwindAnswerScore {
  return {
    questionId: question.questionId,
    category: question.category,
    status: "fail",
    detail: `unavailable: Brain returned 503 on all ${BRAIN_ATTEMPTS} attempts`,
    answerType: "unavailable",
    citedDocumentIds: [],
    retrievedDocumentIds: [],
    sectionHit: null,
    liveRecall:
      ABSTENTION_CATEGORIES.has(question.category) || question.expectedDocumentIds.length === 0 ? null : 0,
    goldRetrievedUncited: [],
    vectorDegradedCount: 0,
  };
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function toEvalAnswer(response: GroundedAnswerResponse): NorthwindAnswerForEval {
  return {
    answer: response.answer,
    structuredAnswer: response.structuredAnswer,
    retrieval: {
      results: response.retrieval.results.map((result) => ({
        source: result.source,
        section: result.section,
        citationLabel: result.citationLabel,
        documentId: result.documentId,
      })),
    },
    vectorDegradedCount: response.vectorDegradedCount,
    earlyParagraphs: response.earlyParagraphs,
    refusalReason: response.refusalReason,
  };
}

const SEED_TIMEOUT_MS = 600_000;
const SEED_POLL_INTERVAL_MS = 10_000;
const SEED_POLL_DEADLINE_MS = 900_000;

type KnowledgeStatus = {
  embeddingStorageStatus?: { activeVersionId?: string | null; readyVersionId?: string | null };
};

async function knowledgeStatus(brainUrl: string): Promise<KnowledgeStatus> {
  return brainJson<KnowledgeStatus>(brainUrl, "/knowledge");
}

async function promoteGeneration(brainUrl: string, generationId: string): Promise<string> {
  await brainJson(brainUrl, "/knowledge/promote", {
    method: "POST",
    body: JSON.stringify({ generationId }),
  });
  return generationId;
}

/**
 * A seed run that outlives the HTTP client is still a success: the worker
 * finishes the generation and reports it as readyVersionId. Never reseed on
 * a timeout; poll for the ready generation and promote it instead.
 */
export async function ensureSeeded(
  brainUrl: string,
  seedDocuments: () => Promise<unknown[]> = async () => (await import("./northwind-seed")).northwindSeedDocuments(),
): Promise<string> {
  const inventory = await knowledgeStatus(brainUrl);
  const active = inventory.embeddingStorageStatus?.activeVersionId;
  if (active) {
    return active;
  }
  const ready = inventory.embeddingStorageStatus?.readyVersionId;
  if (ready) {
    return promoteGeneration(brainUrl, ready);
  }
  const documents = await seedDocuments();
  try {
    const response = await fetch(`${brainUrl}/knowledge/seed`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ documents }),
      signal: AbortSignal.timeout(SEED_TIMEOUT_MS),
    });
    if (response.ok) {
      const seeded = (await response.json()) as { generationId: string };
      return promoteGeneration(brainUrl, seeded.generationId);
    }
    process.stderr.write(`seed returned ${response.status}; polling for a ready generation\n`);
  } catch (error) {
    process.stderr.write(
      `seed request failed (${error instanceof Error ? error.message : String(error)}); polling for a ready generation\n`,
    );
  }
  const deadline = Date.now() + SEED_POLL_DEADLINE_MS;
  while (Date.now() < deadline) {
    await sleep(SEED_POLL_INTERVAL_MS);
    const polled = await knowledgeStatus(brainUrl).catch(() => null);
    const readyId = polled?.embeddingStorageStatus?.readyVersionId;
    if (readyId) {
      return promoteGeneration(brainUrl, readyId);
    }
    const activeId = polled?.embeddingStorageStatus?.activeVersionId;
    if (activeId) {
      return activeId;
    }
  }
  throw new Error("seed did not produce a ready generation before the polling deadline");
}

/**
 * The answer-pipeline build a turn ran on. Fails closed: a turn answered by
 * another model or at another effort than the one asked for, by a Brain that
 * reports no pipeline version, or by another build than the run's earlier
 * turns (one run or across a resume) is never scored.
 */
export function confirmedPipelineVersion(
  questionId: string,
  response: GroundedAnswerResponse,
  expectedModel: string,
  pipelineVersion: string | undefined,
  expectedEffort?: ReasoningEffort,
  firstSearch: FirstSearchMode = "model",
): string {
  if (response.answerModel !== expectedModel) {
    throw new Error(`${questionId}: Brain answered with ${response.answerModel}, expected ${expectedModel}`);
  }
  if (!response.promptVersion || !response.retrievalConfigVersion) {
    throw new Error(`${questionId}: Brain did not report its pipeline version`);
  }
  const hostVersion = firstSearchVersion("host");
  const hostSearched = response.retrievalConfigVersion.endsWith(hostVersion);
  if (hostSearched !== (firstSearch === "host")) {
    throw new Error(
      `${questionId}: expected the ${firstSearch} to make the first search, Brain reported ${response.retrievalConfigVersion}`,
    );
  }
  const answerVersion = hostSearched
    ? response.retrievalConfigVersion.slice(0, -hostVersion.length)
    : response.retrievalConfigVersion;
  if (expectedEffort && !answerVersion.endsWith(`|effort-${expectedEffort}`)) {
    throw new Error(
      `${questionId}: expected reasoning effort ${expectedEffort}, Brain reported ${response.retrievalConfigVersion}`,
    );
  }
  const responseVersion = `${response.promptVersion}|${response.retrievalConfigVersion}`;
  if (pipelineVersion !== undefined && pipelineVersion !== responseVersion) {
    throw new Error(`${questionId}: Brain pipeline changed mid-run (${responseVersion} vs ${pipelineVersion})`);
  }
  return responseVersion;
}

/** How a turn that wasn't scored says that a search ran without its vectors. */
export const KEYWORDS_ONLY = "a search by meaning failed and ran on keywords only";

/**
 * Stops on an answer given after one of its model calls or searches failed. Brain keeps the draft or the refusal when a repair or
 * coverage call fails, and the cited facts it has when a search fails, so an outage there would be scored as a weak answer.
 * A search whose embedding or vector lookup failed goes on by keywords only, which isn't the search under test either.
 */
export function assertNoFailedCalls(questionId: string, response: GroundedAnswerResponse): void {
  const failed = response.failedModelCalls
    ? `${response.failedModelCalls} model call(s) failed`
    : response.searchFailed
      ? "a search failed"
      : response.vectorDegradedCount && KEYWORDS_ONLY;
  if (failed) {
    throw new TurnNotScored(
      `${questionId}: ${failed} inside the turn, so it wasn't scored. The model may be rate limited: wait a minute, then run it again (with --resume where the eval has it)`,
    );
  }
}

/** Waits until `paceMs` after the last turn started, which holds a run under the model's requests-per-minute limit. */
export async function waitForPace(lastStartedAt: number | undefined, paceMs: number): Promise<void> {
  if (lastStartedAt === undefined) return;
  const left = lastStartedAt + paceMs - Date.now();
  if (left > 0) await sleep(left);
}

/** What another corpus's harness swaps into the live layer; Northwind's are the defaults. */
export type LiveLayerConfig = {
  /** The documents to seed when the Brain has no generation yet. */
  seedDocuments?: () => Promise<unknown[]>;
  score?: (question: EvalQuestion, answer: NorthwindAnswerForEval) => NorthwindAnswerScore;
  paths?: ReturnType<typeof outputPaths>;
  /**
   * The model the Brain must answer with. Without `model` no override is sent, so this names the model the Brain's
   * own settings name.
   */
  expectedModel?: string;
  /** Asks the Brain to run the production model at this effort, and scores only turns that did. */
  reasoningEffort?: ReasoningEffort;
  /** Who makes each question's first search. Asks the Brain for it, and scores only turns that ran that way. */
  firstSearch?: FirstSearchMode;
  /** The least time between two turn starts. */
  paceMs?: number;
  /**
   * Goes on from a checkpoint like `resume`, also one of another Brain that held the same documents. It never starts
   * over: a missing checkpoint, or one of another run, is an error.
   */
  goOn?: boolean;
  /** How many questions are asked at once, one if it isn't given. They share one Brain, so their times are a little longer. */
  sideBySide?: number;
};

export async function runLiveLayer(
  questions: EvalQuestion[],
  brainUrl: string,
  resume: boolean,
  model: string | undefined,
  questionsFile: string | undefined,
  scoreUnavailable: boolean,
  config: LiveLayerConfig = {},
): Promise<{
  generationId: string;
  results: LiveResult[];
  latenciesMs: Record<string, number>;
  pipelineVersion: string | undefined;
  notScored: string[];
}> {
  const generationId = await ensureSeeded(brainUrl, config.seedDocuments);
  const paths = config.paths ?? outputPaths(model, questionsFile);
  const expectedModel = config.expectedModel ?? model ?? CHAT_MODEL_ID;
  const score = config.score ?? scoreNorthwindAnswer;
  const digest = questionSetDigest(questions);
  let results: LiveResult[] = [];
  let latenciesMs: Record<string, number> = {};
  let pipelineVersion: string | undefined;
  const notScored: string[] = [];
  if (resume || config.goOn) {
    try {
      const previous = JSON.parse(readFileSync(paths.checkpoint, "utf8")) as LiveCheckpoint;
      const differs = [
        !config.goOn && previous.brainUrl !== brainUrl && "brainUrl",
        previous.harnessVersion !== HARNESS_VERSION && "harnessVersion",
        !config.goOn && previous.generationId !== generationId && "generationId",
        // A checkpoint without a model field predates model tagging; fail closed.
        previous.model !== expectedModel && "model",
        previous.questionSetDigest !== digest && "questionSetDigest",
        (previous.scoreUnavailable ?? false) !== scoreUnavailable && "scoreUnavailable",
      ].filter(Boolean);
      if (differs.length > 0 && config.goOn) {
        throw new Error(`--go-on: the checkpoint is of another run, it differs in ${differs.join(", ")}`);
      }
      if (differs.length > 0) {
        process.stderr.write(`--resume: checkpoint differs in ${differs.join(", ")}; starting over\n`);
      } else {
        // Unavailable rows are not answers: drop them so those questions are asked again.
        results = previous.results.filter((result) => result.answerType !== "unavailable");
        latenciesMs = previous.latenciesMs ?? {};
        pipelineVersion = previous.pipelineVersion;
        notScored.push(...(previous.notScored ?? []));
      }
    } catch (error) {
      if (config.goOn) throw error;
      results = [];
    }
  }
  const done = new Set(results.map((result) => result.questionId));
  let lastStartedAt: number | undefined;
  const saveCheckpoint = () =>
    writeJson(paths.checkpoint, {
      harnessVersion: HARNESS_VERSION,
      brainUrl,
      generationId,
      model: expectedModel,
      pipelineVersion,
      questionSetDigest: digest,
      scoreUnavailable,
      results,
      latenciesMs,
      notScored,
    } satisfies LiveCheckpoint);
  const ask = async (index: number, question: EvalQuestion): Promise<void> => {
    await waitForPace(lastStartedAt, config.paceMs ?? 0);
    process.stderr.write(`live ${index + 1}/${questions.length} ${question.questionId}\n`);
    const requestId = `eval-live-${question.questionId}-${Date.now()}`;
    // The start of the attempt that answers: a retry's backoff is not the Brain's latency.
    let startedAt = Date.now();
    let response: GroundedAnswerResponse;
    try {
      const request = {
        method: "POST",
        body: JSON.stringify({
          question: question.query,
          requestId,
          persistConversation: false,
          assumePrincipal: {
            userId: question.principal.userId,
            roles: question.principal.roles,
            departments: question.principal.departments,
          },
          ...(model ? { evalModel: model } : {}),
          ...(config.reasoningEffort ? { evalReasoningEffort: config.reasoningEffort } : {}),
          ...(config.firstSearch ? { evalFirstSearch: config.firstSearch } : {}),
        }),
      };
      response = await liveTurn(brainUrl, question.questionId, () => {
        startedAt = lastStartedAt = Date.now();
        return request;
      });
    } catch (error) {
      if (!scoreUnavailable || !(error instanceof BrainTurnUnavailable)) {
        throw error;
      }
      process.stderr.write(`${error.message}; scored as a failure (--score-unavailable)\n`);
      results.push(unavailableScore(question));
      saveCheckpoint();
      return;
    }
    latenciesMs[question.questionId] = Date.now() - startedAt;
    if (response.assumedPrincipal?.userId !== question.principal.userId) {
      // Fail closed: never score a turn whose retrieval identity was not
      // confirmed to be the question's principal.
      throw new Error(
        `${question.questionId}: Brain did not confirm the assumed principal (got ${
          response.assumedPrincipal?.userId ?? "none"
        })`,
      );
    }
    pipelineVersion = confirmedPipelineVersion(
      question.questionId,
      response,
      expectedModel,
      pipelineVersion,
      config.reasoningEffort,
      config.firstSearch,
    );
    assertNoFailedCalls(question.questionId, response);
    const given = toEvalAnswer(response);
    results.push({ ...score(question, given), given });
    saveCheckpoint();
    await sleep(250);
  };
  const waiting = [...questions.entries()].filter(([, question]) => !done.has(question.questionId));
  const failures: unknown[] = [];
  const work = async () => {
    for (let next = waiting.shift(); next && failures.length === 0; next = waiting.shift()) {
      try {
        await ask(...next);
      } catch (error) {
        // The turns already running end and are kept: they're paid for.
        failures.push(error);
        if (error instanceof TurnNotScored) notScored.push(error.message);
      }
    }
  };
  await Promise.all(Array.from({ length: config.sideBySide ?? 1 }, work));
  if (failures.length > 0) saveCheckpoint();
  // One that needs a person goes before one that only has to be asked again.
  if (failures.length > 0) throw failures.find((error) => !(error instanceof TurnNotScored)) ?? failures[0];
  const position = new Map(questions.map((question, index) => [question.questionId, index]));
  results.sort((left, right) => position.get(left.questionId)! - position.get(right.questionId)!);
  return { generationId, results, latenciesMs, pipelineVersion, notScored };
}

export function latencySummary(latenciesMs: Record<string, number>, total: number, unavailable: number) {
  const values = Object.values(latenciesMs).sort((a, b) => a - b);
  if (values.length === 0) {
    return null;
  }
  const at = (q: number) => values[Math.min(values.length - 1, Math.floor(q * values.length))];
  return {
    count: values.length,
    total,
    // Turns scored as unavailable have no latency, so they are left out of
    // the percentiles (which slightly flatters them).
    unavailable,
    // Not every turn has a latency: a resumed run only measures the
    // questions it re-asked, and unavailable turns have none. A partial
    // sample must never be read as run-level coverage.
    partial: values.length < total,
    meanMs: Math.round(values.reduce((sum, value) => sum + value, 0) / values.length),
    p50Ms: at(0.5),
    p95Ms: at(0.95),
  };
}

/** One line for the end of a run that scored unavailable turns as failures, or null when none were. */
export function unavailableNotice(results: NorthwindAnswerScore[]): string | null {
  const ids = results.filter((result) => result.answerType === "unavailable").map((result) => result.questionId);
  return ids.length === 0
    ? null
    : `warning: ${ids.length} unavailable turn(s) scored as failures (--score-unavailable): ${ids.join(", ")}\n`;
}

function countUnavailable(results: NorthwindAnswerScore[]): number {
  return results.filter((result) => result.answerType === "unavailable").length;
}

function summarize(
  retrieval: RetrievalEvalReport,
  live: NorthwindAnswerScore[] | null,
  questions: EvalQuestion[],
) {
  const questionById = new Map(questions.map((question) => [question.questionId, question]));
  const liveCounted = live?.filter((result) => result.status !== "skipped") ?? [];
  const livePassed = liveCounted.filter((result) => result.status === "pass").length;
  const liveByCategory: Record<string, { scored: number; passed: number }> = {};
  for (const result of liveCounted) {
    const bucket = (liveByCategory[result.category] ??= { scored: 0, passed: 0 });
    bucket.scored += 1;
    if (result.status === "pass") {
      bucket.passed += 1;
    }
  }
  // An unavailable turn retrieved nothing by construction; counting its 0
  // would read as a retrieval miss, so it is reported beside the recall.
  const recallRows = liveCounted.filter(
    (result) => result.liveRecall !== null && result.answerType !== "unavailable",
  );
  const vectorDegradedTurns = liveCounted.filter(
    (result) => result.vectorDegradedCount > 0,
  ).length;
  if (vectorDegradedTurns > 0) {
    process.stderr.write(
      `warning: ${vectorDegradedTurns} live turns ran keyword-only after vector-channel errors; this summary is not comparable to a hybrid baseline\n`,
    );
  }
  return {
    retrieval: {
      recallAtK: retrieval.recallAtK,
      mrr: retrieval.mrr,
      ndcgAtK: retrieval.ndcgAtK,
      citationCorrectness: retrieval.citationCorrectness,
      abstentionCorrectness: retrieval.abstentionCorrectness,
      aclLeakCount: retrieval.aclLeakCount,
      questions: retrieval.results.length,
    },
    live: live
      ? {
          total: live.length,
          scored: liveCounted.length,
          passed: livePassed,
          failed: liveCounted.length - livePassed,
          skipped: live.filter((result) => result.status === "skipped").length,
          passRate: liveCounted.length === 0 ? 0 : livePassed / liveCounted.length,
          byCategory: liveByCategory,
          retrievedRecall:
            recallRows.length === 0
              ? null
              : recallRows.reduce((sum, result) => sum + (result.liveRecall ?? 0), 0) /
                recallRows.length,
          unavailable: countUnavailable(liveCounted),
          goldRetrievedUncitedCount: liveCounted.filter(
            (result) => result.goldRetrievedUncited.length > 0,
          ).length,
          // Counterpart to goldRetrievedUncitedCount: grounded answers that
          // also cite documents outside the gold set, so citation broadening
          // stays visible next to the pass rate.
          citedNotExpectedCount: liveCounted.filter((result) => {
            const question = questionById.get(result.questionId);
            if (!question || ABSTENTION_CATEGORIES.has(question.category)) {
              return false;
            }
            return result.citedDocumentIds.some(
              (id) => !question.expectedDocumentIds.includes(id),
            );
          }).length,
          vectorDegradedTurns,
          // Only a fully hybrid run may be compared with a hybrid baseline.
          hybridBaselineComparable: vectorDegradedTurns === 0,
          refusedWithEvidence: liveCounted.filter(
            (result) => result.refusalReason === "model_abstained_with_evidence",
          ).length,
        }
      : null,
    failures: [
      ...retrieval.results
        .filter((result) => result.leakedDocumentIds.length > 0 || result.aclViolationChunkIds.length > 0)
        .map((result) => ({ layer: "retrieval", questionId: result.questionId, detail: result })),
      ...(live ?? [])
        .filter((result) => result.status === "fail")
        .map((result) => ({ layer: "live", questionId: result.questionId, detail: result })),
    ],
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const corpus = loadNorthwindCorpus();
  const { documents } = corpus;
  // A tuning file is scored by the same scorer against the same corpus,
  // but it is not the locked battery, so the locked category distribution
  // check does not apply to it.
  const questions = args.questionsFile
    ? loadTuningQuestions(args.questionsFile, documents)
    : corpus.questions;
  if (!args.questionsFile) {
    const gaps = coverageGaps(countByCategory(questions));
    if (gaps.length > 0) {
      throw new Error(`Northwind coverage gaps: ${gaps.join("; ")}`);
    }
  }
  const paths = outputPaths(args.model, args.questionsFile);
  const retrieval = await runRetrievalLayer(questions, documents, paths.retrievalReport);
  let live: {
    generationId: string;
    results: NorthwindAnswerScore[];
    latenciesMs: Record<string, number>;
    pipelineVersion: string | undefined;
  } | null = null;
  const provenance = {
    ...(args.questionsFile ? { questionsFile: path.relative(process.cwd(), args.questionsFile) } : {}),
    ...harnessProvenance(),
    ...(args.live ? { scoreUnavailable: args.scoreUnavailable } : {}),
  };
  if (args.live) {
    live = await runLiveLayer(
      questions,
      args.brainUrl,
      args.resume,
      args.model,
      args.questionsFile,
      args.scoreUnavailable,
    );
    const notice = unavailableNotice(live.results);
    if (notice) {
      process.stderr.write(notice);
    }
    writeJson(paths.summary, {
      model: args.model ?? CHAT_MODEL_ID,
      ...provenance,
      pipelineVersion: live.pipelineVersion ?? null,
      generationId: live.generationId,
      latency: latencySummary(live.latenciesMs, live.results.length, countUnavailable(live.results)),
      results: live.results,
    });
  }
  const findings = {
    model: args.model ?? CHAT_MODEL_ID,
    ...provenance,
    ...(live ? { pipelineVersion: live.pipelineVersion ?? null } : {}),
    ...(live ? { latency: latencySummary(live.latenciesMs, live.results.length, countUnavailable(live.results)) } : {}),
    ...summarize(retrieval, live?.results ?? null, questions),
  };
  writeJson(paths.findings, findings);
  process.stdout.write(`${JSON.stringify(findings, null, 2)}\n`);
}

function isDirectRun() {
  const entry = process.argv[1]?.replace(/\\/g, "/");
  return Boolean(entry?.endsWith("live-northwind-eval.ts") || entry?.endsWith("live-northwind-eval.js"));
}

if (isDirectRun()) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
