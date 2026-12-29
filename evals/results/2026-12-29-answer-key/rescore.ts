/**
 * Scores stored locked Brightwell runs again with the current key and scorer. Reads old results, never writes them.
 *
 *   npx jiti evals/results/2026-12-29-answer-key/rescore.ts [--key <questions file>] <run folder> [...]
 *
 * `--key` scores with another key, such as the one before this change (git show b9a4d154:content/brightwell/questions.json).
 *
 * A run is scored on documents and facts when its answers are stored: as `given` in the summary (since 2026-12-29), or
 * in a trace.txt beside it. Without them only the documents can be scored, and its row says so.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import { BRIGHTWELL_LOCKED_FILE, loadBrightwellQuestions } from "../../../src/lib/eval/brightwell-questions";
import { toEvalQuestion } from "../../../src/lib/eval/live-brightwell-eval";
import type { LiveResult } from "../../../src/lib/eval/live-northwind-eval";
import { scoreNorthwindAnswer, type NorthwindAnswerForEval } from "../../../src/lib/eval/score-northwind-answer";

const args = process.argv.slice(2);
const keyFile = args[0] === "--key" ? args.splice(0, 2)[1] : BRIGHTWELL_LOCKED_FILE;
const questions = loadBrightwellQuestions(keyFile).questions;

function tracedAnswers(folder: string): Map<string, string> | null {
  const file = path.join(folder, "trace.txt");
  if (!existsSync(file)) return null;
  const traces = readFileSync(file, "utf8").split("\n").filter((line) => line.startsWith("TRACE {"));
  // A question asked again after a stop has two traces: the last one was scored.
  return new Map(traces.map((line) => JSON.parse(line.slice(6))).map((trace) => [trace.question, trace.final]));
}

/** The answer as the scorer reads it, from the ids a result kept and the text a trace kept. */
function rebuilt(result: LiveResult, text: string): NorthwindAnswerForEval {
  const ids = [...new Set([...result.retrievedDocumentIds, ...result.citedDocumentIds])];
  const paragraphs = [
    { text, citations: result.citedDocumentIds },
    ...(result.missingPart ? [{ text: "", citations: [], kind: "missing_part" }] : []),
  ];
  return {
    answer: text,
    structuredAnswer: { answerType: result.answerType as "grounded" | "insufficient_evidence", paragraphs },
    retrieval: { results: ids.map((id) => ({ source: id, citationLabel: id, documentId: id })) },
  };
}

const rows: string[] = [];
const changes: string[] = [];
for (const folder of args) {
  const file = readdirSync(folder).find((name) => name.startsWith("live-summary"));
  if (!file) throw new Error(`${folder} has no live-summary`);
  const { results } = JSON.parse(readFileSync(path.join(folder, file), "utf8")) as { results: LiveResult[] };
  const byId = new Map(results.map((result) => [result.questionId, result]));
  const traced = tracedAnswers(folder);
  const full = traced !== null || results.every((result) => result.given);
  const name = folder.split("/").filter((part) => part !== "runs").slice(-2).join("/");
  const count = { old: 0, documents: 0, both: 0 };
  for (const question of questions) {
    const result = byId.get(question.questionId);
    if (!result) throw new Error(`${name} has no ${question.questionId}`);
    const text = traced?.get(question.query);
    if (traced && text === undefined) throw new Error(`${name} has no answer for ${question.questionId}`);
    const answer = result.given ?? rebuilt(result, text ?? "");
    const key = toEvalQuestion(question);
    const unavailable = result.answerType === "unavailable";
    const documents = unavailable ? result : scoreNorthwindAnswer({ ...key, expectedFacts: undefined, wrongStatements: undefined }, answer);
    const both = unavailable ? result : scoreNorthwindAnswer(key, answer);
    count.old += Number(result.status === "pass");
    count.documents += Number(documents.status === "pass");
    count.both += Number(both.status === "pass");
    const now = full ? both : documents;
    if (now.status !== result.status) changes.push(`| ${name} | ${question.questionId} | ${result.status} | ${now.status} | ${now.detail} |`);
  }
  rows.push(`| ${name} | ${count.old} | ${count.documents} | ${full ? count.both : "can't be scored: no answer text"} |`);
}
process.stdout.write(
  [
    "| Run | Score then | This key, documents only | This key, documents and facts |",
    "| --- | --- | --- | --- |",
    ...rows,
    "",
    "Questions whose result changed (documents only where a run has no answer text):",
    "",
    "| Run | Question | Then | Now | Why |",
    "| --- | --- | --- | --- | --- |",
    ...changes,
    "",
  ].join("\n"),
);
