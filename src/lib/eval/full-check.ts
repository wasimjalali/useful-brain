import type { BrightwellCategory } from "./brightwell-questions";

/** What each kind of question tests, as the Evals page names it. */
export const EVAL_CATEGORY_LABEL: Record<BrightwellCategory, string> = {
  single_doc: "One document",
  cross_doc: "Two documents",
  trap: "Look-alikes",
  table: "Tables",
  image: "Images",
  scan: "Scans",
  unanswerable: "Not covered",
  permission: "Permissions",
};

/**
 * The last full check: all 120 Brightwell questions, each asked as the person it names, run from the repo with
 * live-brightwell-eval.ts. A newer locked run that ships replaces every field here; full-check.test.ts reads the numbers
 * back from that run's committed files. /open states the same score.
 * Write-up: evals/results/2027-01-01-openrouter-models.md. Of the three misses, one is a refusal of a question the
 * documents answer (bw077) and two leave out a fact the answer needs (bw060, bw076).
 */
export const FULL_CHECK = {
  /** evals/results/<this folder> holds the run. */
  results: "2027-01-01-openrouter-models/stack-locked",
  measuredOn: "2027-01-01",
  /** The day the answer key last changed: a score from before it can't be compared. */
  keyChangedOn: "2026-12-29",
  model: "deepseek/deepseek-v4.1-flash-1214",
  /** How hard the model was set to think. */
  effort: "high",
  questions: 120,
  passed: 117,
  /** People with different access the questions were asked as. */
  people: 15,
  categories: [
    { id: "single_doc", passed: 40, total: 40 },
    { id: "cross_doc", passed: 15, total: 16 },
    { id: "trap", passed: 14, total: 14 },
    { id: "table", passed: 8, total: 10 },
    { id: "image", passed: 8, total: 8 },
    { id: "scan", passed: 6, total: 6 },
    { id: "unanswerable", passed: 11, total: 11 },
    { id: "permission", passed: 15, total: 15 },
  ] satisfies { id: BrightwellCategory; passed: number; total: number }[],
  failedIds: ["bw060", "bw076", "bw077"],
};

/** The permission questions, which only the full check asks. */
export const PERMISSION_QUESTIONS = 15;
