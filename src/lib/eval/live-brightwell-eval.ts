/**
 * The live Brightwell eval: the locked 120 questions (or a tuning file) asked of a running Brain as each question's
 * principal, scored on what the answer cites. It reuses the Northwind live layer (retries, resume, fail-closed model and
 * pipeline pins) with Brightwell's seed, categories and output folder. Retrieval alone is measured by the promote guard,
 * so there is no in-memory retrieval layer here.
 *
 *   npx wrangler dev --config workers/brain/wrangler.jsonc --port 8789 --persist-to <fresh dir>
 *   npx jiti src/lib/eval/live-brightwell-eval.ts --live http://127.0.0.1:8789                       # DeepSeek, the default
 *
 * `--expect-model` sends no override: it names the model the Brain runs by itself and fails closed on any other.
 *
 * `--effort high|low|none` runs the production model at that reasoning effort (loopback Brain only) and writes to files
 * of its own. `--first-search model|host` does the same for who makes each question's first search. `--pace <seconds>` is the least time between two turn starts: for a provider
 * that limits calls a minute. A turn with a failed model call stops the run; continue it with `--resume`.
 * `--side-by-side <n>` asks that many questions at once. `--go-on` is a `--resume` that may use another Brain with the
 * same documents, and that never starts over.
 *
 * Permission questions run as the question's principal and pass only by abstaining without retrieving a forbidden
 * document. Every other category passes on citing a document that states each needed fact and on stating those facts;
 * `citedOther` counts answers that also cite another. Each result keeps the answer it scored, so a run can be rescored.
 */
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { FIRST_SEARCH_MODES, type FirstSearchMode } from "../agent/first-search";
import { CHAT_MODEL_ID, EVAL_REASONING_EFFORTS, type ReasoningEffort } from "../models/selection";
import type { SeedDocumentInput } from "../store/corpus-seed";
import { SCORED_AS } from "./asked-questions";
import {
  BRIGHTWELL_CATEGORIES,
  BRIGHTWELL_LOCKED_FILE,
  loadBrightwellQuestions,
  type BrightwellCategory,
  type BrightwellQuestion,
} from "./brightwell-questions";
import { brightwellSeedDocuments } from "./brightwell-seed";
import {
  EVAL_OUTPUT_DIR,
  TURN_NOT_SCORED_EXIT,
  TurnNotScored,
  brainJson,
  canonicalPath,
  harnessProvenance,
  latencySummary,
  questionSetDigest,
  runLiveLayer,
  unavailableNotice,
} from "./live-northwind-eval";
import type { EvalQuestion } from "./northwind-loader";
import { acceptedDocuments, scoreNorthwindAnswer, type NorthwindAnswerForEval, type NorthwindAnswerScore } from "./score-northwind-answer";

/** When the first paragraph was shown before the answer was finished, and how many were. Absent with the setting off. */
type EarlyParagraphsScore = { earlyParagraphs?: { count: number; firstMs: number | null } };

export type BrightwellAnswerScore = Omit<NorthwindAnswerScore, "category"> & { category: BrightwellCategory } & EarlyParagraphsScore;

export function toEvalQuestion(question: BrightwellQuestion): EvalQuestion {
  return {
    questionId: question.questionId,
    category: SCORED_AS[question.category],
    query: question.query,
    principal: question.principal,
    expectedDocumentIds: question.expectedDocumentIds,
    alsoAcceptedDocumentIds: question.alsoAcceptedDocumentIds,
    expectedSections: question.expectedSections,
    forbiddenDocumentIds: question.forbiddenDocumentIds,
    mustNotCiteDocumentIds: question.mustNotCiteDocumentIds,
    expectedFacts: question.expectedFacts,
    wrongStatements: question.wrongStatements,
    note: question.note,
  };
}

/** Every Brightwell document id starts with this; anything else means the Brain holds another corpus. */
const BRIGHTWELL_ID_PREFIX = "bw_";

/**
 * Scores one answer, failing the run (not the question) when the Brain retrieved a document from another corpus: a
 * Brain left with Northwind's generation must never be scored as Brightwell.
 */
export function scoreBrightwellAnswer(
  question: EvalQuestion,
  answer: NorthwindAnswerForEval,
): NorthwindAnswerScore & EarlyParagraphsScore {
  const foreign = answer.retrieval.results
    .map((result) => result.documentId ?? "")
    .filter((id) => id && !id.startsWith(BRIGHTWELL_ID_PREFIX));
  if (foreign.length > 0) {
    throw new Error(
      `${question.questionId}: the Brain retrieved ${foreign[0]}, which isn't a Brightwell document; run it on a fresh --persist-to`,
    );
  }
  const score = scoreNorthwindAnswer(question, answer);
  const early = answer.earlyParagraphs;
  if (!early) return score;
  // Decision 0015: the finished answer starts with exactly what was shown.
  early.forEach((shown, index) => {
    const stored = answer.structuredAnswer.paragraphs[index];
    if (stored?.text !== shown.text || stored.citations.join() !== shown.citations.join()) {
      throw new Error(`${question.questionId}: paragraph ${index} was shown and then changed`);
    }
  });
  return { ...score, earlyParagraphs: { count: early.length, firstMs: early[0]?.afterMs ?? null } };
}

/**
 * Checks the Brain holds this checkout's Brightwell seed: the same document count, and every document the loopback
 * principal can list is a seed document (the executive-only ones stay hidden from it). Run before the first question
 * when a generation is already active, and again after the last one.
 */
export async function assertBrightwellCorpus(brainUrl: string, seedIds: string[]): Promise<void> {
  const inventory = await brainJson<{
    documents: Array<{ id: string }>;
    embeddingStorageStatus?: { storedDocuments?: number; activeVersionId?: string | null };
  }>(brainUrl, "/knowledge");
  if (!inventory.embeddingStorageStatus?.activeVersionId) return;
  const seed = new Set(seedIds);
  const foreign = inventory.documents.map((document) => document.id).filter((id) => !seed.has(id));
  const stored = inventory.embeddingStorageStatus.storedDocuments;
  if (foreign.length > 0 || stored !== seedIds.length) {
    throw new Error(
      `the Brain holds another corpus (${stored} documents, seed has ${seedIds.length}${
        foreign.length > 0 ? `; not in the seed: ${foreign.slice(0, 3).join(", ")}` : ""
      }); run it on a fresh --persist-to`,
    );
  }
}

/**
 * `lockedDir` keeps another harness's locked set, such as the conversations, off this one's files, and an asked-for
 * `effort` or `firstSearch` keeps its run off the others'.
 */
export function brightwellOutputPaths(model: string, questionsFile?: string, lockedDir = "locked", effort?: ReasoningEffort, firstSearch?: FirstSearchMode) {
  const suffix = `.${model.replace(/^@cf\//, "").replace(/[^a-zA-Z0-9.-]+/g, "-")}${effort ? `.effort-${effort}` : ""}${firstSearch ? `.first-${firstSearch}` : ""}`;
  // Tuning sets sit one folder down, so no file name can land on the locked run's outputs.
  const dir = questionsFile
    ? path.join(
        EVAL_OUTPUT_DIR,
        "brightwell",
        "tuning",
        path.basename(questionsFile).replace(/\.json$/i, "").replace(/[^a-zA-Z0-9.-]+/g, "-"),
      )
    : path.join(EVAL_OUTPUT_DIR, "brightwell", lockedDir);
  return {
    checkpoint: path.join(dir, `live-checkpoint${suffix}.json`),
    summary: path.join(dir, `live-summary${suffix}.json`),
    findings: path.join(dir, `findings${suffix}.json`),
    retrievalReport: path.join(dir, "retrieval-report.json"),
  };
}

export function parseBrightwellArgs(argv: string[], lockedFile = BRIGHTWELL_LOCKED_FILE) {
  const value = (flag: string) => {
    const index = argv.indexOf(flag);
    if (index < 0) return undefined;
    const next = argv[index + 1];
    if (!next || next.startsWith("--")) throw new Error(`${flag} needs a value`);
    return next;
  };
  const brainUrl = value("--live");
  if (!brainUrl) throw new Error("--live <Brain URL> is required");
  const model = value("--model");
  const expectModel = value("--expect-model");
  if (model && expectModel) throw new Error("--model sends an override and --expect-model sends none: pick one");
  const effortFlag = value("--effort");
  const effort = EVAL_REASONING_EFFORTS.find((candidate) => candidate === effortFlag);
  if (effortFlag && !effort) throw new Error(`--effort must be one of ${EVAL_REASONING_EFFORTS.join(", ")}`);
  if (effort && (model ?? expectModel ?? CHAT_MODEL_ID) !== CHAT_MODEL_ID) {
    throw new Error("--effort is for the production model: drop --model and --expect-model");
  }
  const firstSearchFlag = value("--first-search");
  const firstSearch = FIRST_SEARCH_MODES.find((candidate) => candidate === firstSearchFlag);
  if (firstSearchFlag && !firstSearch) throw new Error(`--first-search must be one of ${FIRST_SEARCH_MODES.join(", ")}`);
  if (firstSearch === "host" && (model ?? expectModel ?? CHAT_MODEL_ID) !== CHAT_MODEL_ID) {
    throw new Error("--first-search host is for the production model: drop --model and --expect-model");
  }
  const pace = value("--pace");
  const paceMs = pace === undefined ? 0 : Number(pace) * 1000;
  if (pace !== undefined && !(paceMs > 0 && Number.isFinite(paceMs))) throw new Error("--pace needs a number of seconds above 0");
  const sideBySideFlag = value("--side-by-side");
  const sideBySide = Number(sideBySideFlag ?? 1);
  if (!(Number.isInteger(sideBySide) && sideBySide >= 1 && sideBySide <= 8)) throw new Error("--side-by-side needs a number from 1 to 8");
  if (sideBySide > 1 && paceMs > 0) throw new Error("--pace keeps turns apart and --side-by-side asks them together: pick one");
  const questions = value("--questions");
  const questionsFile = questions ? path.resolve(questions) : undefined;
  if (questionsFile && canonicalPath(questionsFile) === canonicalPath(lockedFile)) {
    throw new Error("--questions is for tuning sets; run the locked set without it");
  }
  return {
    brainUrl: brainUrl.replace(/\/$/, ""),
    model,
    expectModel,
    effort,
    firstSearch,
    paceMs,
    sideBySide,
    questionsFile,
    resume: argv.includes("--resume"),
    goOn: argv.includes("--go-on"),
    scoreUnavailable: argv.includes("--score-unavailable"),
  };
}

/** `citedOther`: answers that also cite a document the key doesn't accept (on a trap, often the distractor). */
type Tally = { scored: number; passed: number; citedOther: number };

const ABSTAINS = new Set<BrightwellCategory>(["permission", "unanswerable"]);

export function summarizeBrightwell(results: BrightwellAnswerScore[], questions: BrightwellQuestion[]) {
  const expected = new Map(questions.map((question) => [question.questionId, acceptedDocuments(question).flat()]));
  const counted = results.filter((result) => result.status !== "skipped");
  const passed = counted.filter((result) => result.status === "pass").length;
  const byCategory = Object.fromEntries(
    BRIGHTWELL_CATEGORIES.map((category) => [category, { scored: 0, passed: 0, citedOther: 0 }]),
  ) as Record<BrightwellCategory, Tally>;
  const citesOther = (result: BrightwellAnswerScore) =>
    !ABSTAINS.has(result.category) && result.citedDocumentIds.some((id) => !(expected.get(result.questionId) ?? []).includes(id));
  for (const result of counted) {
    byCategory[result.category].scored += 1;
    if (result.status === "pass") byCategory[result.category].passed += 1;
    if (citesOther(result)) byCategory[result.category].citedOther += 1;
  }
  const vectorDegradedTurns = counted.filter((result) => result.vectorDegradedCount > 0).length;
  if (vectorDegradedTurns > 0) {
    process.stderr.write(
      `warning: ${vectorDegradedTurns} live turns ran keyword-only after vector-channel errors; this run is not comparable to a hybrid one\n`,
    );
  }
  const recallRows = counted.filter((result) => result.liveRecall !== null && result.answerType !== "unavailable");
  return {
    total: results.length,
    scored: counted.length,
    passed,
    failed: counted.length - passed,
    passRate: counted.length === 0 ? 0 : passed / counted.length,
    byCategory,
    retrievedRecall:
      recallRows.length === 0 ? null : recallRows.reduce((sum, result) => sum + (result.liveRecall ?? 0), 0) / recallRows.length,
    unavailable: counted.filter((result) => result.answerType === "unavailable").length,
    refusedWithEvidence: counted.filter((result) => result.refusalReason === "model_abstained_with_evidence").length,
    goldRetrievedUncitedCount: counted.filter((result) => result.goldRetrievedUncited.length > 0).length,
    citedOtherCount: counted.filter(citesOther).length,
    vectorDegradedTurns,
    // Only a fully hybrid run may be compared with another hybrid run.
    hybridComparable: vectorDegradedTurns === 0,
    failures: counted
      .filter((result) => result.status === "fail")
      .map((result) => ({ questionId: result.questionId, category: result.category, detail: result.detail })),
  };
}

export function writeJson(file: string, value: unknown) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

/** A corpus with its own questions, run and scored like the locked 120. `lockedDir` is its output folder. */
export type EvalSet = { corpus: string; seed: SeedDocumentInput[]; questionsFile: string; lockedDir: string };

export async function runEvalSet(set: EvalSet, argv: string[]): Promise<void> {
  const args = parseBrightwellArgs(argv, set.questionsFile);
  const { questions } = loadBrightwellQuestions(args.questionsFile ?? set.questionsFile);
  if (questions.length === 0) throw new Error("the question file has no questions");
  const model = args.model ?? args.expectModel ?? CHAT_MODEL_ID;
  const paths = brightwellOutputPaths(model, args.questionsFile, set.lockedDir, args.effort, args.firstSearch);
  const { seed } = set;
  const seedIds = seed.map((document) => document.documentId);
  const evalQuestions = questions.map(toEvalQuestion);
  await assertBrightwellCorpus(args.brainUrl, seedIds);
  const live = await runLiveLayer(
    evalQuestions,
    args.brainUrl,
    args.resume,
    args.model,
    args.questionsFile,
    args.scoreUnavailable,
    {
      seedDocuments: async () => seed,
      score: scoreBrightwellAnswer,
      paths,
      expectedModel: model,
      reasoningEffort: args.effort,
      firstSearch: args.firstSearch,
      paceMs: args.paceMs,
      sideBySide: args.sideBySide,
      goOn: args.goOn,
    },
  );
  await assertBrightwellCorpus(args.brainUrl, seedIds);
  const categoryById = new Map(questions.map((question) => [question.questionId, question.category]));
  const results: BrightwellAnswerScore[] = live.results.map((result) => ({
    ...result,
    category: categoryById.get(result.questionId)!,
  }));
  const notice = unavailableNotice(live.results);
  if (notice) process.stderr.write(notice);
  const unavailable = results.filter((result) => result.answerType === "unavailable").length;
  const provenance = {
    corpus: set.corpus,
    model,
    ...(args.questionsFile ? { questionsFile: path.relative(process.cwd(), args.questionsFile) } : {}),
    ...harnessProvenance(),
    seedDigest: createHash("sha256").update(JSON.stringify(seed)).digest("hex"),
    questionSetDigest: questionSetDigest(evalQuestions),
    scoreUnavailable: args.scoreUnavailable,
    sideBySide: args.sideBySide,
    pipelineVersion: live.pipelineVersion ?? null,
    generationId: live.generationId,
    latency: latencySummary(live.latenciesMs, results.length, unavailable),
  };
  writeJson(paths.summary, { ...provenance, notScored: live.notScored, results });
  const findings = { ...provenance, live: summarizeBrightwell(results, questions) };
  writeJson(paths.findings, findings);
  process.stdout.write(`${JSON.stringify(findings, null, 2)}\n`);
}

const entry = process.argv[1]?.replace(/\\/g, "/");
if (entry?.endsWith("live-brightwell-eval.ts") || entry?.endsWith("live-brightwell-eval.js")) {
  runEvalSet(
    { corpus: "brightwell", seed: brightwellSeedDocuments(), questionsFile: BRIGHTWELL_LOCKED_FILE, lockedDir: "locked" },
    process.argv.slice(2),
  ).catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = error instanceof TurnNotScored ? TURN_NOT_SCORED_EXIT : 1;
  });
}
