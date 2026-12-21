import type {
  EvalCategoryView,
  EvalFailureView,
  EvalRunView,
  RetrievalMetricView,
} from "@/lib/contracts/admin-insights-view";
import {
  HIDDEN_CITED_SOURCES_DETAIL,
  type EvalCaseOutcome,
  type EvalRunDetailResponse,
  type EvalRunListItem,
  type EvalsAdminView,
} from "@/lib/contracts/admin-metrics";
import { isoDayLabel } from "@/lib/format";
import { modelDisplayName, shortGenerationId } from "@/lib/labels";

/** The frozen Northwind campaign: a record of past measured work, never a live run. */
export type EvalsPageView = {
  subtitle: string;
  model: string;
  runs: EvalRunView[];
  categories: EvalCategoryView[];
  metrics: RetrievalMetricView[];
  failures: EvalFailureView[];
  failureCount: number;
  total: number;
};

const NUMBER_WORD: Record<number, string> = { 3: "three", 4: "four", 5: "five", 6: "six", 7: "seven" };

/** "2026-09-06" as "6 Sep 2026". */
function formatRunDate(date: string): string {
  return isoDayLabel(date) ?? date;
}

/**
 * Why a benchmark question failed, in plain words. The frozen snapshot's own details are written for the repo: a
 * known kind gets its sentence, and any other keeps its words with document ids read as titles.
 */
function benchmarkReason(detail: string, expected: EvalsAdminView["failures"][number]["expected"]): string {
  if (/^unavailable/i.test(detail)) return "No answer came back, so it counts as a failure.";
  const named = expected.reduce((text, e) => text.replaceAll(e.documentId, e.title), detail);
  const missing = /^Missing the second-hop citation for (.+?)\.?$/.exec(named);
  return missing ? `Didn't cite ${missing[1]}, which the answer also needed.` : named;
}

function latestRun(view: EvalsAdminView) {
  const run = view.runs.find((r) => r.key === view.latestKey);
  if (!run) throw new Error("evals view has no latest run");
  return run;
}

export function mapEvals(view: EvalsAdminView): EvalsPageView {
  const names = new Map(view.categories.map((c) => [c.id, c.label]));
  const count = view.categories.length;
  const r = view.retrieval;
  return {
    subtitle: `${view.title}, frozen ${formatRunDate(latestRun(view).date)}. ${view.questions} questions in ${NUMBER_WORD[count] ?? count} categories, measured from the repo.`,
    model: view.model,
    runs: view.runs.map((x) => ({ id: x.key, name: x.label, passed: x.passed, total: x.scored })),
    categories: view.categories.map((c) => ({ id: c.id, name: c.label, passed: c.passed, total: c.scored })),
    metrics: [
      { id: "acl", label: "ACL leaks", value: String(r.aclLeaks), tone: r.aclLeaks === 0 ? "success" : undefined, note: "Restricted documents shown" },
      { id: "live", label: "Live recall", value: r.liveRetrievedRecall.toFixed(3), note: "Right documents found" },
      { id: "recall3", label: "Recall@3", value: r.recallAt3.toFixed(3), note: "Found in the top 3" },
      { id: "mrr", label: "MRR", value: r.mrr.toFixed(3), note: "How near the top, 1 is first" },
    ],
    failures: view.failures.map((f) => {
      const category = names.get(f.category);
      if (!category) throw new Error(`failure ${f.id} has unknown category ${f.category}`);
      return {
        id: f.id,
        category,
        question: f.question,
        askedAs: f.askedAs,
        reason: benchmarkReason(f.detail, f.expected),
        expected: f.expected.map((e) => ({ document: e.title, section: e.section ?? "Whole document" })),
        note: f.note,
        ...(/^unavailable/i.test(f.detail) ? { unavailable: true } : {}),
      };
    }),
    failureCount: view.failures.length,
    total: view.questions,
  };
}

const STATUS_LABEL: Record<EvalRunListItem["status"], string> = {
  running: "Running",
  completed: "Completed",
  interrupted: "Interrupted",
};

export type EvalRunRowView = {
  id: string;
  startedAt: number;
  status: EvalRunListItem["status"];
  statusLabel: string;
  done: number;
  total: number;
  /** "8/10", or "-" before any case finished. */
  passed: string;
  /** Share of the finished cases that passed, 0 to 100. */
  percent: number;
  /** Passed cases against the completed run of the same size before it; null when there's none to compare with. */
  change: { text: string; worse: boolean } | null;
  expectedCited: string;
  latency: string;
  model: string;
  generation: string;
  startedBy: string;
};

/** "7/10", or "-" before any case finished. */
const fraction = (part: number, whole: number) => (whole === 0 ? "-" : `${part}/${whole}`);
const percentOf = (part: number, whole: number) => (whole === 0 ? 0 : (part / whole) * 100);
const seconds = (ms: number | null) => (ms === null ? "-" : `${(ms / 1000).toFixed(1)} s`);
const MINUS = "\u2212";

/** Questions passed against the completed run before it; null unless both are completed and of one size. */
export function passedDiff(run: EvalRunListItem, older: EvalRunListItem[]): number | null {
  if (run.status !== "completed") return null;
  const before = older.find((item) => item.status === "completed");
  return before && before.total === run.total ? run.passed - before.passed : null;
}

function passedChange(run: EvalRunListItem, older: EvalRunListItem[]): EvalRunRowView["change"] {
  const diff = passedDiff(run, older);
  if (diff === null) return null;
  return { text: diff === 0 ? "Same" : `${diff > 0 ? "+" : MINUS}${Math.abs(diff)}`, worse: diff < 0 };
}

/** The runs list, newest first as Brain sends it. */
export function mapRunRows(runs: EvalRunListItem[]): EvalRunRowView[] {
  return runs.map((run, index) => ({
    id: run.id,
    startedAt: run.startedAt,
    status: run.status,
    statusLabel: run.status === "completed" ? STATUS_LABEL.completed : `${STATUS_LABEL[run.status]}, ${run.done} of ${run.total}`,
    done: run.done,
    total: run.total,
    passed: fraction(run.passed, run.done),
    percent: percentOf(run.passed, run.done),
    change: passedChange(run, runs.slice(index + 1)),
    expectedCited: fraction(run.expectedCited, run.expectedSources),
    latency: seconds(run.medianLatencyMs),
    model: run.answerModel ? modelDisplayName(run.answerModel) : "-",
    generation: run.corpusGenerationId ? shortGenerationId(run.corpusGenerationId) : "-",
    startedBy: run.startedBy,
  }));
}

export type EvalHistoryPoint = { id: string; startedAt: number; percent: number; value: string };

const HISTORY_RUNS = 12;

/** The newest completed runs, oldest first, for the trend beside the score. Empty until there are two to compare. */
export function mapRunHistory(runs: EvalRunListItem[]): EvalHistoryPoint[] {
  const completed = runs.filter((run) => run.status === "completed").slice(0, HISTORY_RUNS).reverse();
  if (completed.length < 2) return [];
  return completed.map((run) => ({
    id: run.id,
    startedAt: run.startedAt,
    percent: percentOf(run.passed, run.total),
    value: `${run.passed} of ${run.total} passed`,
  }));
}

export type EvalCaseView = {
  id: string;
  question: string;
  /** Category, answer type and, unless `reason` already says it, whether the expected source was cited. */
  meta: string;
  /** Why it failed, or that some of its sources are hidden from this admin; null when there's nothing to say. */
  reason: string | null;
  /** The error's own message, when the case failed with one. */
  error: string | null;
  /** Its result flipped since the completed run before. */
  flipped: boolean;
  latency: string;
};

/** One figure of a run, and what it was in the run before when that's known. */
export type EvalFigureView = { value: string; note: string | null };

export type EvalRunDetailView = {
  id: string;
  status: EvalRunListItem["status"];
  startedAt: number;
  startedBy: string;
  /** The score as a sentence: "8 of 10 passed". */
  headline: string;
  /** What flipped, ending where the previous run's time goes; null when there's no completed run before it. */
  change: { text: string; tone: "danger" | "success" | "muted"; previousAt: number } | null;
  /** What else differs from the run before it, so a changed score can be traced to something. */
  differences: string | null;
  expectedCited: EvalFigureView;
  latency: EvalFigureView;
  model: string;
  modelId: string | null;
  generation: string;
  generationId: string | null;
  /** Prompt and retrieval configuration versions, when the run recorded them. */
  versions: string | null;
  /** Failures, what newly fails first. */
  failed: EvalCaseView[];
  newlyPassing: EvalCaseView[];
  /** Everything else that passed. */
  passed: EvalCaseView[];
  /** What's left of a running run, or what an interrupted run never answered; null when complete. */
  pendingNote: string | null;
};

const ANSWER_TYPE: Record<string, string> = {
  grounded: "Answered",
  insufficient_evidence: "No evidence",
  error: "Error",
};

/** "a", "a and b", "a, b and c". */
function listed(items: string[]): string {
  return items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

function headline(run: EvalRunListItem): string {
  if (run.status === "completed") {
    return run.passed === run.total ? `All ${run.total} passed` : `${run.passed} of ${run.total} passed`;
  }
  const score = `${run.passed} of ${run.done} passed`;
  if (run.status === "running") return run.done === 0 ? "No answers yet" : `${score} so far`;
  return run.done === 0 ? "Stopped before the first answer" : `${score} before it stopped`;
}

function mapChange(response: EvalRunDetailResponse): EvalRunDetailView["change"] {
  const { previous, newlyFailing, newlyPassing } = response;
  if (!previous) return null;
  const flips = [
    ...(newlyFailing.length ? [`${newlyFailing.length} newly failing`] : []),
    ...(newlyPassing.length ? [`${newlyPassing.length} newly passing`] : []),
  ];
  return {
    text: flips.length ? `${listed(flips)} since the run of` : "Same results as the run of",
    tone: newlyFailing.length ? "danger" : newlyPassing.length ? "success" : "muted",
    previousAt: previous.startedAt,
  };
}

/** What differs between two runs. Null unless it's known: a run with no recorded version can't be called the same. */
function mapDifferences(run: EvalRunListItem, before: EvalRunListItem | undefined): string | null {
  if (!before) return null;
  const pairs: [string, string | null, string | null][] = [
    ["model", run.answerModel, before.answerModel],
    ["generation", run.corpusGenerationId, before.corpusGenerationId],
    ["prompt", run.promptVersion, before.promptVersion],
    ["retrieval settings", run.retrievalConfigVersion, before.retrievalConfigVersion],
  ];
  const known = pairs.filter(([, now, was]) => now !== null && was !== null);
  const changed = known.filter(([, now, was]) => now !== was).map(([name]) => name);
  if (changed.length) return `The ${listed(changed)} changed between them.`;
  return known.length === pairs.length ? "Same model, generation, prompt and retrieval settings." : null;
}

function figure(value: string, before: string | null): EvalFigureView {
  if (before === null || before === "-" || value === "-") return { value, note: null };
  return { value, note: before === value ? "Same as before" : `Was ${before}` };
}

/** Brain's failure details name internal answer types; the ones it writes itself get plain words here. */
function failureReason(c: EvalCaseOutcome): string {
  if (c.answerType === "error") return "No answer came back.";
  if (c.detail.startsWith("Expected a refusal")) return "Answered when it should have said there isn't enough evidence.";
  if (!c.detail.startsWith("Expected ") || !c.expectedSource) return c.detail;
  if (c.answerType === "insufficient_evidence") {
    return `Found no evidence to answer from. It should have cited ${c.expectedSource}.`;
  }
  return c.citedSources.length
    ? `Cited ${listed(c.citedSources)} instead of ${c.expectedSource}.`
    : `Answered without citing ${c.expectedSource}.`;
}

function mapCase(c: EvalCaseOutcome, flipped: boolean): EvalCaseView {
  const passed = c.status === "pass";
  const hidden = c.detail === HIDDEN_CITED_SOURCES_DETAIL;
  const parts = [c.category, ANSWER_TYPE[c.answerType] ?? c.answerType];
  // With sources hidden, a passed case may have cited its source out of this admin's sight, so nothing is claimed.
  const cited = c.expectedSource !== null && c.citedSources.includes(c.expectedSource);
  if (c.expectedSource && (cited || passed !== hidden)) {
    parts.push(`${cited ? "cited" : "didn't cite"} ${c.expectedSource}`);
  }
  return {
    id: c.id,
    question: c.question,
    meta: parts.join(" · "),
    reason: hidden ? c.detail : passed ? null : failureReason(c),
    error: !passed && c.answerType === "error" ? c.detail : null,
    flipped,
    latency: seconds(c.latencyMs),
  };
}

function pendingNote(status: EvalRunListItem["status"], left: number): string | null {
  if (left <= 0) return null;
  if (status === "running") return `${left} more to run`;
  return `Stopped before ${left} ${left === 1 ? "question" : "questions"}`;
}

/** One run with its cases. `runs` is the runs list, where the run before it is looked up for its figures. */
export function mapRunDetail(response: EvalRunDetailResponse, runs: EvalRunListItem[]): EvalRunDetailView {
  const { run, previous } = response;
  const before = previous ? runs.find((item) => item.id === previous.id) : undefined;
  // A partial run's figures cover fewer questions, so they aren't set against a whole run's.
  const compared = run.status === "completed" ? before : undefined;
  const flipped = new Set([...response.newlyFailing, ...response.newlyPassing]);
  const cases = (status: EvalCaseOutcome["status"], flips: boolean) =>
    response.cases.filter((c) => c.status === status && flipped.has(c.id) === flips).map((c) => mapCase(c, flips));
  const cited = (item: EvalRunListItem) => (item.expectedSources ? `${item.expectedCited} of ${item.expectedSources}` : "-");
  return {
    id: run.id,
    status: run.status,
    startedAt: run.startedAt,
    startedBy: run.startedBy,
    headline: headline(run),
    change: mapChange(response),
    differences: mapDifferences(run, before),
    expectedCited: figure(cited(run), compared ? cited(compared) : null),
    latency: figure(seconds(run.medianLatencyMs), compared ? seconds(compared.medianLatencyMs) : null),
    model: run.answerModel ? modelDisplayName(run.answerModel) : "-",
    modelId: run.answerModel,
    generation: run.corpusGenerationId ? shortGenerationId(run.corpusGenerationId) : "-",
    generationId: run.corpusGenerationId,
    versions: [run.promptVersion, run.retrievalConfigVersion].filter(Boolean).join(" · ") || null,
    failed: [...cases("fail", true), ...cases("fail", false)],
    newlyPassing: cases("pass", true),
    passed: cases("pass", false),
    pendingNote: pendingNote(run.status, run.total - response.cases.length),
  };
}
