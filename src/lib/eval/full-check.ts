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
 * Write-up: evals/system-evals/2026-12-29-trademark-guide.md. bw117 must be refused and was answered, from
 * documents its asker may read. The answer key changed that day, so an earlier score can't be compared with it.
 */
export const FULL_CHECK = {
  /** evals/results/<this folder> holds the run. */
  results: "2026-12-29-trademark-guide/runs/locked-2",
  measuredOn: "2026-12-29",
  model: "@cf/deepseek-ai/deepseek-v4.1-flash-1214",
  /** How hard the model was set to think. */
  effort: "high",
  questions: 120,
  passed: 116,
  /** People with different access the questions were asked as. */
  people: 15,
  categories: [
    { id: "single_doc", passed: 40, total: 40 },
    { id: "cross_doc", passed: 14, total: 16 },
    { id: "trap", passed: 14, total: 14 },
    { id: "table", passed: 9, total: 10 },
    { id: "image", passed: 8, total: 8 },
    { id: "scan", passed: 6, total: 6 },
    { id: "unanswerable", passed: 11, total: 11 },
    { id: "permission", passed: 14, total: 15 },
  ] satisfies { id: BrightwellCategory; passed: number; total: number }[],
  failedIds: ["bw060", "bw063", "bw077", "bw117"],
};

/** The permission questions, which only the full check asks. */
export const PERMISSION_QUESTIONS = 15;
