import type { EvalCaseOutcome, EvalRunDetailResponse, EvalRunListItem } from "@/lib/contracts/admin-metrics";
import { EVAL_CATEGORY_LABEL, FULL_CHECK, PERMISSION_QUESTIONS } from "@/lib/eval/full-check";
import { isoDayLabel } from "@/lib/format";
import { modelDisplayName, shortGenerationId } from "@/lib/labels";

/** Seconds from one question's start to the next: Brain's 15 second wait, the queue's batching and the answer. */
const SECONDS_PER_QUESTION = 24;

/** How long a run of this many questions takes, to the nearest five minutes. */
export function runMinutes(questions: number): number {
  return Math.max(5, Math.round((questions * SECONDS_PER_QUESTION) / 60 / 5) * 5);
}

/** About $0.20 for 99 questions. Runs of all 120 measured $0.19 and $0.25 (evals/results/2026-12-19-host-first-search). */
const DOLLARS_PER_QUESTION = 0.2 / 99;

/** What a run of this many questions costs in model use, as "$0.20". */
export function runCost(questions: number): string {
  return `$${(questions * DOLLARS_PER_QUESTION).toFixed(2)}`;
}

/** Documents a question can't be asked or shown about. The two reasons aren't told apart, so neither is claimed. */
const unavailableTo = (reader: string) => `documents that aren't in the library or that ${reader} can't read`;

/** Which of the full check's questions a run of this size doesn't ask, and why. `reader` is whose access it uses. */
export function leftOutText(questions: number, reader: string): string {
  const unread = FULL_CHECK.questions - PERMISSION_QUESTIONS - questions;
  const permission = `${PERMISSION_QUESTIONS} that check people are refused what they can't read, which have to be asked as those people`;
  return unread > 0
    ? `Left out: ${permission}, and ${unread} about ${unavailableTo(reader)}.`
    : `Left out: ${permission}.`;
}

/** The day of the full check, as "22 Dec 2026". */
export const FULL_CHECK_DAY = isoDayLabel(FULL_CHECK.measuredOn) ?? FULL_CHECK.measuredOn;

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
  /** "8/10" of the scored questions, or "-" when none has a score. */
  passed: string;
  /** Share of the finished cases that passed, 0 to 100. */
  percent: number;
  /** "1 unchecked" when a failed model call or search left questions unscored; null otherwise. */
  unchecked: string | null;
  /** Passed questions against the completed run before it that asked the same ones; null when there's none. */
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

/** Questions passed against the run Brain compares it with; null when there's none, or the list no longer holds it. */
export function passedDiff(run: EvalRunListItem, runs: EvalRunListItem[]): number | null {
  const before = runs.find((item) => item.id === run.previousId);
  // A question left unchecked would read as one lost or gained, so those totals aren't compared. Nor are empty ones.
  if (!before || !run.scored || !before.scored || run.unchecked || before.unchecked) return null;
  return run.passed - before.passed;
}

const uncheckedText = (count: number) => `${count} couldn't be checked`;

function passedChange(run: EvalRunListItem, runs: EvalRunListItem[]): EvalRunRowView["change"] {
  const diff = passedDiff(run, runs);
  if (diff === null) return null;
  return { text: diff === 0 ? "Same" : `${diff > 0 ? "+" : MINUS}${Math.abs(diff)}`, worse: diff < 0 };
}

/** The runs list, newest first as Brain sends it. */
export function mapRunRows(runs: EvalRunListItem[]): EvalRunRowView[] {
  return runs.map((run) => ({
    id: run.id,
    startedAt: run.startedAt,
    status: run.status,
    statusLabel: run.status === "completed" ? STATUS_LABEL.completed : `${STATUS_LABEL[run.status]}, ${run.done} of ${run.total}`,
    done: run.done,
    total: run.total,
    passed: fraction(run.passed, run.scored),
    percent: percentOf(run.passed, run.scored),
    unchecked: run.unchecked ? `${run.unchecked} unchecked` : null,
    change: passedChange(run, runs),
    expectedCited: fraction(run.expectedCited, run.expectedSources),
    latency: seconds(run.medianLatencyMs),
    model: run.answerModel ? modelDisplayName(run.answerModel) : "-",
    generation: run.corpusGenerationId ? shortGenerationId(run.corpusGenerationId) : "-",
    startedBy: run.startedBy,
  }));
}

export type EvalHistoryPoint = { id: string; startedAt: number; percent: number; value: string };

const HISTORY_RUNS = 12;

/** The oldest listed run that asked the same questions: runs that share it are comparable. */
function firstOfItsSet(run: EvalRunListItem, runs: EvalRunListItem[]): string {
  const before = runs.find((item) => item.id === run.previousId);
  return before ? firstOfItsSet(before, runs) : run.id;
}

/**
 * The newest completed runs that asked the same questions as the open one, oldest first, for the trend beside its
 * score. Empty until there are two to compare.
 */
export function mapRunHistory(runs: EvalRunListItem[], openId: string): EvalHistoryPoint[] {
  const open = runs.find((run) => run.id === openId);
  if (!open || open.status !== "completed") return [];
  const set = firstOfItsSet(open, runs);
  const completed = runs
    // A run with nothing scored has no height to draw: 0% would read as all failed.
    .filter((run) => run.status === "completed" && run.scored > 0 && firstOfItsSet(run, runs) === set)
    .slice(0, HISTORY_RUNS)
    .reverse();
  if (completed.length < 2) return [];
  return completed.map((run) => ({
    id: run.id,
    startedAt: run.startedAt,
    percent: percentOf(run.passed, run.scored),
    value: `${run.passed} of ${run.scored} passed${run.unchecked ? `, ${uncheckedText(run.unchecked)}` : ""}`,
  }));
}

export type EvalCaseView = {
  id: string;
  question: string;
  /** What kind of question it is, how it was answered and the documents it cited. */
  meta: string;
  /** Why it failed, or that some of what it cited is hidden from this admin; null when there's nothing to say. */
  reason: string | null;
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
  /** What was asked, with whose access, and what was left out and why. */
  scope: string;
  /** What flipped, ending where the previous run's time goes; null when there's no completed run before it. */
  change: { text: string; tone: "danger" | "success" | "muted"; previousAt: number } | null;
  /** What else differs from the run before it, so a changed score can be traced to something. */
  differences: string | null;
  expectedCited: EvalFigureView;
  latency: EvalFigureView;
  /** What the full check scored on exactly this run's questions; null until the run is complete. */
  fullCheck: string | null;
  model: string;
  modelId: string | null;
  generation: string;
  generationId: string | null;
  /** Prompt and retrieval configuration versions, when the run recorded them. */
  versions: string | null;
  /** Failures, what newly fails first. */
  failed: EvalCaseView[];
  newlyPassing: EvalCaseView[];
  /** Left unscored by a failed model call or search. */
  unchecked: EvalCaseView[];
  /** Everything else that passed. */
  passed: EvalCaseView[];
  /** The questions this admin can't be shown, in one line; null when there are none. */
  hidden: string | null;
  /** What's left of a running run, or what an interrupted run never answered; null when complete. */
  pendingNote: string | null;
};

const ANSWER_TYPE: Record<EvalCaseOutcome["answerType"], string> = {
  grounded: "Answered",
  insufficient_evidence: "No evidence",
  error: "Error",
};

/** "a", "a and b", "a, b and c". */
function listed(items: string[]): string {
  return items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

function headline(run: EvalRunListItem): string {
  if (run.done === 0) return run.status === "running" ? "No answers yet" : "Stopped before the first answer";
  const stage = run.status === "completed" ? "" : run.status === "running" ? " so far" : " before it stopped";
  if (run.scored === 0) {
    if (run.unchecked) return `None could be checked${stage}`;
    return run.status === "running" ? "No answers you can see yet" : "No answers you can see";
  }
  const all = run.status === "completed" && run.passed === run.scored && !run.unchecked;
  const score = all ? `All ${run.scored} passed` : `${run.passed} of ${run.scored} passed`;
  return `${score}${run.unchecked ? `, ${uncheckedText(run.unchecked)}` : ""}${stage}`;
}

function mapChange(response: EvalRunDetailResponse, before: EvalRunListItem | undefined): EvalRunDetailView["change"] {
  const { run, previous } = response;
  // A partial run has answers missing, so it can't be called the same or better.
  if (!previous || run.status !== "completed") return null;
  if (run.scored === 0 || before?.scored === 0) {
    return { text: "Nothing to compare with the run of", tone: "muted", previousAt: previous.startedAt };
  }
  const failing = response.newlyFailing.length;
  const passing = response.newlyPassing.length;
  const flips = [...(failing ? [`${failing} newly failing`] : []), ...(passing ? [`${passing} newly passing`] : [])];
  const partly = run.unchecked > 0 || (before?.unchecked ?? 0) > 0;
  const same = partly ? "No change in the questions both runs checked, compared with the run of" : "Same results as the run of";
  return {
    text: flips.length ? `${listed(flips)} since the run of` : same,
    tone: failing ? "danger" : passing ? "success" : "muted",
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
    ["settings", run.retrievalConfigVersion, before.retrievalConfigVersion],
  ];
  const known = pairs.filter(([, now, was]) => now !== null && was !== null);
  const changed = known.filter(([, now, was]) => now !== was).map(([name]) => name);
  if (changed.length) return `The ${listed(changed)} changed between them.`;
  return known.length === pairs.length ? "Same model, generation, prompt and settings." : null;
}

function figure(value: string, before: string | null): EvalFigureView {
  if (before === null || before === "-" || value === "-") return { value, note: null };
  return { value, note: before === value ? "Same as before" : `Was ${before}` };
}

const HIDDEN_CITED = "Some documents it cited are hidden: they aren't in the library or you can't read them.";

function hiddenLine(total: number): string | null {
  if (total === 0) return null;
  return `${total} ${total === 1 ? "question" : "questions"} about ${unavailableTo("you")}, not counted here`;
}

/** Why a question failed, from what Brain stored about it. */
function failureReason(c: EvalCaseOutcome): string {
  if (c.answerType === "error") return "No answer came back.";
  if (c.category === "unanswerable") {
    return c.answerType === "grounded"
      ? "Answered when it should have said there isn't enough evidence."
      : "Said there isn't enough evidence, but still cited a document.";
  }
  if (c.answerType === "insufficient_evidence") {
    return `Found no evidence to answer from. It should have cited ${listed(c.expected)}.`;
  }
  const missing = c.expected.filter((title) => !c.cited.includes(title));
  if (missing.length === 0) return "Cited the right documents, but the answer isn't complete.";
  if (missing.length < c.expected.length) return `Didn't cite ${listed(missing)}, which the answer also needed.`;
  return c.cited.length ? `Cited ${listed(c.cited)} instead of ${listed(missing)}.` : `Answered without citing ${listed(missing)}.`;
}

function mapCase(c: EvalCaseOutcome, flipped: boolean): EvalCaseView {
  const passed = c.status === "pass";
  const unchecked = c.status === "unchecked";
  // An unchecked turn's answer isn't judged, so how it answered isn't shown.
  const parts: string[] = [EVAL_CATEGORY_LABEL[c.category], ...(unchecked ? [] : [ANSWER_TYPE[c.answerType]])];
  if (passed && c.cited.length) parts.push(`cited ${listed(c.cited)}`);
  const why = unchecked ? "A model call or a search failed, so this question wasn't scored." : passed ? null : failureReason(c);
  const reasons = [...(why ? [why] : []), ...(c.citedHidden ? [HIDDEN_CITED] : [])];
  return {
    id: c.id,
    question: c.question,
    meta: parts.join(" · "),
    reason: reasons.join(" ") || null,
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
    scope: `${run.total} of the ${FULL_CHECK.questions} test questions, asked with ${run.startedBy}'s access. ${leftOutText(run.total, run.startedBy)}`,
    change: mapChange(response, before),
    differences: mapDifferences(run, compared),
    expectedCited: figure(cited(run), compared ? cited(compared) : null),
    latency: figure(seconds(run.medianLatencyMs), compared ? seconds(compared.medianLatencyMs) : null),
    fullCheck: response.fullCheckPassed === null || run.scored === 0 ? null : `${response.fullCheckPassed} of ${run.scored}`,
    model: run.answerModel ? modelDisplayName(run.answerModel) : "-",
    modelId: run.answerModel,
    generation: run.corpusGenerationId ? shortGenerationId(run.corpusGenerationId) : "-",
    generationId: run.corpusGenerationId,
    versions: [run.promptVersion, run.retrievalConfigVersion].filter(Boolean).join(" · ") || null,
    failed: [...cases("fail", true), ...cases("fail", false)],
    newlyPassing: cases("pass", true),
    unchecked: cases("unchecked", false),
    passed: cases("pass", false),
    hidden: hiddenLine(response.hidden),
    pendingNote: pendingNote(run.status, run.total - run.done),
  };
}
