import type {
  EvalCategoryView,
  EvalFailureView,
  EvalRunView,
  RetrievalMetricView,
} from "@/lib/contracts/admin-insights-view";
import type { EvalRunDetailResponse, EvalRunListItem, EvalsAdminView } from "@/lib/contracts/admin-metrics";
import { modelDisplayName, shortGenerationId } from "@/lib/labels";

/** The frozen Northwind campaign: a record of past measured work, never a live run. */
export type EvalsPageView = {
  heading: string;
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

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-09-06" as "6 Sep 2026", or "6 Sep" without the year. */
function formatRunDate(date: string, withYear: boolean): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(date);
  if (!match) return date;
  const base = `${Number(match[3])} ${MONTHS[Number(match[2]) - 1] ?? match[2]}`;
  return withYear ? `${base} ${match[1]}` : base;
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
    heading: `Historical benchmark (Northwind, frozen ${formatRunDate(latestRun(view).date, true)})`,
    subtitle: `${view.questions} questions across ${NUMBER_WORD[count] ?? count} categories, measured from the repo. It doesn't change when you run evals here.`,
    model: view.model,
    runs: view.runs.map((x) => ({ id: x.key, name: x.label, date: formatRunDate(x.date, x.key === view.latestKey), passed: x.passed, total: x.scored })),
    categories: view.categories.map((c) => ({ id: c.id, name: c.label, passed: c.passed, total: c.scored })),
    metrics: [
      { id: "acl", label: "ACL leaks", value: String(r.aclLeaks), tone: r.aclLeaks === 0 ? "success" : undefined },
      { id: "live", label: "Live recall", value: r.liveRetrievedRecall.toFixed(3) },
      { id: "recall3", label: "Recall@3", value: r.recallAt3.toFixed(3) },
      { id: "mrr", label: "MRR", value: r.mrr.toFixed(3) },
    ],
    failures: view.failures.map((f) => {
      const category = names.get(f.category);
      if (!category) throw new Error(`failure ${f.id} has unknown category ${f.category}`);
      return {
        id: f.id,
        category,
        question: f.question,
        askedAs: f.askedAs,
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
  passed: string;
  expectedCited: string;
  latency: string;
  model: string;
  modelId: string | null;
  generation: string;
  generationId: string | null;
  startedBy: string;
};

/** "7/10", or "-" before any case finished. */
const fraction = (part: number, whole: number) => (whole === 0 ? "-" : `${part}/${whole}`);

export function mapRunRow(run: EvalRunListItem): EvalRunRowView {
  return {
    id: run.id,
    startedAt: run.startedAt,
    status: run.status,
    statusLabel: run.status === "running" ? `Running, ${run.done} of ${run.total}` : STATUS_LABEL[run.status],
    passed: fraction(run.passed, run.done),
    expectedCited: fraction(run.expectedCited, run.expectedSources),
    latency: run.medianLatencyMs === null ? "-" : `${(run.medianLatencyMs / 1000).toFixed(1)} s`,
    model: run.answerModel ? modelDisplayName(run.answerModel) : "-",
    modelId: run.answerModel,
    generation: run.corpusGenerationId ? shortGenerationId(run.corpusGenerationId) : "-",
    generationId: run.corpusGenerationId,
    startedBy: run.startedBy,
  };
}

export type EvalCaseView = {
  id: string;
  question: string;
  passed: boolean;
  /** Category, answer type and whether the expected source was cited. */
  meta: string;
  detail: string;
  latency: string;
};

export type EvalRunDetailView = {
  id: string;
  startedAt: number;
  startedBy: string;
  /** Prompt and retrieval configuration versions, when the run recorded them. */
  versions: string | null;
  previousAt: number | null;
  newlyFailing: { id: string; question: string }[];
  newlyPassing: { id: string; question: string }[];
  cases: EvalCaseView[];
  /** What's left of a running run, or what an interrupted run never answered; null when complete. */
  pendingNote: string | null;
};

const ANSWER_TYPE: Record<string, string> = {
  grounded: "Answered",
  insufficient_evidence: "No evidence",
  error: "Error",
};

function pendingNote(status: EvalRunListItem["status"], left: number): string | null {
  if (left <= 0) return null;
  if (status === "running") return `${left} more to run`;
  return `Stopped before ${left} ${left === 1 ? "question" : "questions"}`;
}

export function mapRunDetail(response: EvalRunDetailResponse): EvalRunDetailView {
  const question = new Map(response.cases.map((c) => [c.id, c.question]));
  const named = (ids: string[]) => ids.map((id) => ({ id, question: question.get(id) ?? id }));
  const { run } = response;
  const versions = [run.promptVersion, run.retrievalConfigVersion].filter(Boolean).join(" · ");
  return {
    id: run.id,
    startedAt: run.startedAt,
    startedBy: run.startedBy,
    versions: versions || null,
    previousAt: response.previous?.startedAt ?? null,
    newlyFailing: named(response.newlyFailing),
    newlyPassing: named(response.newlyPassing),
    cases: response.cases.map((c) => {
      const parts = [c.category, ANSWER_TYPE[c.answerType] ?? c.answerType];
      if (c.expectedSource) {
        parts.push(`${c.citedSources.includes(c.expectedSource) ? "cited" : "didn't cite"} ${c.expectedSource}`);
      }
      return {
        id: c.id,
        question: c.question,
        passed: c.status === "pass",
        meta: parts.join(" · "),
        detail: c.detail,
        latency: c.latencyMs === null ? "-" : `${(c.latencyMs / 1000).toFixed(1)} s`,
      };
    }),
    pendingNote: pendingNote(run.status, run.total - response.cases.length),
  };
}
