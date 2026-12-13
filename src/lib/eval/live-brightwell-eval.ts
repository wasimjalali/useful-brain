/**
 * The live Brightwell eval: the locked 120 questions (or a tuning file) asked of a running Brain as each question's
 * principal, scored on what the answer cites. It reuses the Northwind live layer (retries, resume, fail-closed model and
 * pipeline pins) with Brightwell's seed, categories and output folder. Retrieval alone is measured by the promote guard,
 * so there is no in-memory retrieval layer here.
 *
 *   npx wrangler dev --config workers/brain/wrangler.jsonc --port 8789 --persist-to <fresh dir>
 *   npx jiti src/lib/eval/live-brightwell-eval.ts --live http://127.0.0.1:8789                       # DeepSeek, the default
 *   npx jiti src/lib/eval/live-brightwell-eval.ts --live http://127.0.0.1:8789 --expect-model google/gemini-3.8-flash
 *
 * `--expect-model` sends no override: it names the model the Brain's own backend runs (Gemini when that wrangler dev
 * has CHAT_BACKEND=vertex-gateway and the gateway settings) and fails closed on any other.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { CHAT_MODEL_ID } from "../models/selection";
import {
  BRIGHTWELL_CATEGORIES,
  BRIGHTWELL_LOCKED_FILE,
  loadBrightwellQuestions,
  type BrightwellCategory,
  type BrightwellQuestion,
} from "./brightwell-questions";
import {
  EVAL_OUTPUT_DIR,
  harnessProvenance,
  latencySummary,
  runLiveLayer,
  unavailableNotice,
} from "./live-northwind-eval";
import type { EvalCategory, EvalQuestion } from "./northwind-loader";
import { scoreNorthwindAnswer, type NorthwindAnswerForEval, type NorthwindAnswerScore } from "./score-northwind-answer";

/** How the shared scorer reads each Brightwell category: cross-document answers must cite every gold document. */
const SCORED_AS: Record<BrightwellCategory, EvalCategory> = {
  single_doc: "factual",
  table: "factual",
  image: "factual",
  scan: "factual",
  cross_doc: "multi_hop",
  trap: "trap",
  unanswerable: "unanswerable",
  permission: "permission",
};

export type BrightwellAnswerScore = Omit<NorthwindAnswerScore, "category"> & { category: BrightwellCategory };

export function toEvalQuestion(question: BrightwellQuestion): EvalQuestion {
  return {
    questionId: question.questionId,
    category: SCORED_AS[question.category],
    query: question.query,
    principal: question.principal,
    expectedDocumentIds: question.expectedDocumentIds,
    expectedSections: question.expectedSections,
    forbiddenDocumentIds: question.forbiddenDocumentIds,
    note: question.note,
  };
}

/** Every Brightwell document id starts with this; anything else means the Brain holds another corpus. */
const BRIGHTWELL_ID_PREFIX = "bw_";

/**
 * Scores one answer, failing the run (not the question) when the Brain retrieved a document from another corpus: a
 * Brain left with Northwind's generation must never be scored as Brightwell.
 */
export function scoreBrightwellAnswer(question: EvalQuestion, answer: NorthwindAnswerForEval): NorthwindAnswerScore {
  const foreign = answer.retrieval.results
    .map((result) => result.documentId ?? "")
    .filter((id) => id && !id.startsWith(BRIGHTWELL_ID_PREFIX));
  if (foreign.length > 0) {
    throw new Error(
      `${question.questionId}: the Brain retrieved ${foreign[0]}, which isn't a Brightwell document; run it on a fresh --persist-to`,
    );
  }
  return scoreNorthwindAnswer(question, answer);
}

export function brightwellOutputPaths(model: string, questionsFile?: string) {
  const suffix = `.${model.replace(/^@cf\//, "").replace(/[^a-zA-Z0-9.-]+/g, "-")}`;
  const dir = path.join(
    EVAL_OUTPUT_DIR,
    "brightwell",
    questionsFile ? path.basename(questionsFile).replace(/\.json$/i, "").replace(/[^a-zA-Z0-9.-]+/g, "-") : "locked",
  );
  return {
    checkpoint: path.join(dir, `live-checkpoint${suffix}.json`),
    summary: path.join(dir, `live-summary${suffix}.json`),
    findings: path.join(dir, `findings${suffix}.json`),
    retrievalReport: path.join(dir, "retrieval-report.json"),
  };
}

export function parseBrightwellArgs(argv: string[]) {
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
  const questions = value("--questions");
  const questionsFile = questions ? path.resolve(questions) : undefined;
  if (questionsFile && questionsFile === path.resolve(BRIGHTWELL_LOCKED_FILE)) {
    throw new Error("--questions is for tuning sets; run the locked set without it");
  }
  return {
    brainUrl: brainUrl.replace(/\/$/, ""),
    model,
    expectModel,
    questionsFile,
    resume: argv.includes("--resume"),
    scoreUnavailable: argv.includes("--score-unavailable"),
  };
}

type Tally = { scored: number; passed: number };

export function summarizeBrightwell(results: BrightwellAnswerScore[]) {
  const counted = results.filter((result) => result.status !== "skipped");
  const passed = counted.filter((result) => result.status === "pass").length;
  const byCategory = Object.fromEntries(BRIGHTWELL_CATEGORIES.map((category) => [category, { scored: 0, passed: 0 }])) as Record<
    BrightwellCategory,
    Tally
  >;
  for (const result of counted) {
    byCategory[result.category].scored += 1;
    if (result.status === "pass") byCategory[result.category].passed += 1;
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
    vectorDegradedTurns: counted.filter((result) => result.vectorDegradedCount > 0).length,
    failures: counted
      .filter((result) => result.status === "fail")
      .map((result) => ({ questionId: result.questionId, category: result.category, detail: result.detail })),
  };
}

function writeJson(file: string, value: unknown) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

async function main() {
  const args = parseBrightwellArgs(process.argv.slice(2));
  const { questions } = loadBrightwellQuestions(args.questionsFile ?? BRIGHTWELL_LOCKED_FILE);
  if (questions.length === 0) throw new Error("the question file has no questions");
  const model = args.model ?? args.expectModel ?? CHAT_MODEL_ID;
  const paths = brightwellOutputPaths(model, args.questionsFile);
  const live = await runLiveLayer(
    questions.map(toEvalQuestion),
    args.brainUrl,
    args.resume,
    args.model,
    args.questionsFile,
    args.scoreUnavailable,
    {
      seedDocuments: async () => (await import("./brightwell-seed")).brightwellSeedDocuments(),
      score: scoreBrightwellAnswer,
      paths,
      expectedModel: model,
    },
  );
  const categoryById = new Map(questions.map((question) => [question.questionId, question.category]));
  const results: BrightwellAnswerScore[] = live.results.map((result) => ({
    ...result,
    category: categoryById.get(result.questionId)!,
  }));
  const notice = unavailableNotice(live.results);
  if (notice) process.stderr.write(notice);
  const unavailable = results.filter((result) => result.answerType === "unavailable").length;
  const provenance = {
    corpus: "brightwell",
    model,
    ...(args.questionsFile ? { questionsFile: path.relative(process.cwd(), args.questionsFile) } : {}),
    ...harnessProvenance(),
    scoreUnavailable: args.scoreUnavailable,
    pipelineVersion: live.pipelineVersion ?? null,
    generationId: live.generationId,
    latency: latencySummary(live.latenciesMs, results.length, unavailable),
  };
  writeJson(paths.summary, { ...provenance, results });
  const findings = { ...provenance, live: summarizeBrightwell(results) };
  writeJson(paths.findings, findings);
  process.stdout.write(`${JSON.stringify(findings, null, 2)}\n`);
}

const entry = process.argv[1]?.replace(/\\/g, "/");
if (entry?.endsWith("live-brightwell-eval.ts") || entry?.endsWith("live-brightwell-eval.js")) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
