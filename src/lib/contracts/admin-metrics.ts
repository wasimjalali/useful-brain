/** Wire contracts for the admin Overview, Health, Activity and Evals read-outs. */
import type { BrightwellCategory } from "../eval/brightwell-questions";
import { FEEDBACK_REASONS, FEEDBACK_VALUES, type FeedbackReason, type FeedbackValue } from "./chat";

/** Overview and Activity read the last 7 or 30 days. */
export type AdminRange = "7d" | "30d";

export const ADMIN_RANGE_DAYS: Record<AdminRange, number> = { "7d": 7, "30d": 30 };

/** The range a query string names, or null for one Brain doesn't serve. Absent means 7 days. */
export function parseAdminRange(value: string | null): AdminRange | null {
  if (value === null) return "7d";
  return value === "7d" || value === "30d" ? value : null;
}

export type OverviewTotals = {
  questions: number;
  grounded: number;
  /** Null when there are no questions. */
  groundedPercent: number | null;
  noEvidence: number;
  /** Null when no completed turn in the window has a recorded latency. */
  medianLatencyMs: number | null;
  /** Turns that contributed to the median and p95. Older turns have no latency. */
  latencySamples: number;
  /** Nearest-rank 95th percentile of the same samples; null with no samples. */
  p95LatencyMs: number | null;
  /** Failed turns plus answers that came back unavailable. */
  errors: number;
  /** Answers with a thumbs up or down from the asker. */
  rated: number;
  thumbsDown: number;
  /** Turns with a recorded retrieve step, and those whose search ran keyword-only. */
  retrievals: number;
  keywordOnly: number;
};

export type OverviewDay = OverviewTotals & {
  /** UTC calendar day, YYYY-MM-DD. */
  day: string;
};

export type OverviewResponse = {
  range: AdminRange;
  generatedAt: number;
  current: OverviewTotals;
  previous: OverviewTotals;
  /** One point a day (7 or 30), oldest first, the last one is today (UTC). */
  daily: OverviewDay[];
  /** Tokens answers spent this week, whatever the range. Absent from a Brain older than migration 0020. */
  tokenUsage?: OverviewTokenUsage;
  /** The company's questions today (UTC), evals included. Absent where no daily limit holds: the demo and a local run. */
  questionsToday?: number;
};

/**
 * Tokens from completed answers, and failed or stopped turns that called a model, that
 * recorded them, retries included (each attempt spent its own). A cached or
 * reasoning sum covers only the answers that reported that figure.
 */
export type TokenTotals = {
  /** Answers that reported their input and output tokens. */
  answers: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  reasoningTokens: number;
  /** What the answers that reported a cost took from the OpenRouter credits, in US dollars. */
  costUsd: number;
};

export type OverviewTokenUsage = {
  /** Seven points, oldest first, the same days as `daily`. */
  daily: Array<TokenTotals & { day: string }>;
  /** One row per answer model, most input tokens first. */
  byModel: Array<TokenTotals & { model: string }>;
  /** Completed answers, and failed or stopped turns that called a model, this week with no usage recorded (older turns, the scripted demo, a provider that didn't report it). */
  unreported: number;
};

export type HealthStatus = "ok" | "warning" | "error";

export type HealthService = "corpus_db" | "vector_index" | "index" | "openrouter";

/** The latest reconciliation audit of the active generation is stale past this age. */
export const STALE_AUDIT_MS = 14 * 24 * 60 * 60 * 1000;

/** Closed set. The UI maps each code to copy. */
export const HEALTH_DETAIL_CODES = [
  "ok",
  "unreachable",
  "synced",
  "no_active_generation",
  "no_audit",
  "audit_partial",
  "audit_unsupported",
  "drift",
  "needs_reindex",
  "stale_audit",
  "no_calls_yet",
  "last_call_ok",
  "last_call_failed",
  "timeout",
  "rate_limited",
  "key_refused",
  "credits_used_up",
  "request_refused",
  "no_provider",
  "active",
  "draft_failed",
  "draft_in_progress",
  "draft_checks_failed",
  "draft_checks_paused",
  "draft_ready",
  "draft_stuck",
] as const;
export type HealthDetailCode = (typeof HEALTH_DETAIL_CODES)[number];

export type HealthRow = {
  service: HealthService;
  status: HealthStatus;
  detail: HealthDetailCode;
  /** Active generation id for the vector index row. */
  generationId?: string;
  /** Epoch ms of the evidence behind the row, when there is one: the audit, the promotion or the draft. */
  at?: number;
};

export type HealthResponse = {
  services: HealthRow[];
  /** When Brain read the rows, so ages ("3 days ago") count from the same moment. */
  checkedAt: number;
};

export type ActivityOutcome =
  | "answered"
  | "no_evidence"
  | "invalid_citation"
  | "must_retrieve"
  | "approved"
  | "denied"
  | "expired"
  | "error";
export const ACTIVITY_OUTCOMES: readonly ActivityOutcome[] = [
  "answered",
  "no_evidence",
  "invalid_citation",
  "must_retrieve",
  "approved",
  "denied",
  "expired",
  "error",
];

/** What the feedback filter can pick: a vote, or one reason among the down votes. */
export type ActivityFeedback = FeedbackValue | FeedbackReason;
export const ACTIVITY_FEEDBACK: readonly ActivityFeedback[] = [...FEEDBACK_VALUES, ...FEEDBACK_REASONS];

export type ActivityRow = {
  messageId: string;
  createdAt: number;
  person: string;
  question: string;
  outcome: ActivityOutcome;
  sources: number;
  latencyMs: number | null;
  /** The asker's thumbs up or down, null when they gave none. */
  feedback: FeedbackValue | null;
  /** Why it was bad, when the asker said. Only a down vote has one. */
  feedbackReason: FeedbackReason | null;
};

export type ActivityResponse = {
  range: AdminRange;
  /** Outcome counts honour the feedback filter; feedback counts honour the outcome filter. */
  total: number;
  counts: Record<ActivityOutcome, number>;
  feedbackCounts: Record<ActivityFeedback, number>;
  rows: ActivityRow[];
  nextCursor: string | null;
};

export const TURN_STEP_NAMES = [
  "rewrite",
  "retrieve",
  "rerank",
  "generate",
  "tool_call",
  "approval",
  "result",
] as const;
export type TurnStepName = (typeof TURN_STEP_NAMES)[number];

export type TurnStepDetail = Record<string, string | number | boolean | null>;

export type TurnStep = {
  seq: number;
  step: TurnStepName;
  detail: TurnStepDetail;
  durationMs: number | null;
};

export type ActivityTraceResponse = { messageId: string; steps: TurnStep[] };

export type EvalRunStatus = "running" | "completed" | "interrupted";

export type EvalRunListItem = {
  id: string;
  status: EvalRunStatus;
  startedAt: number;
  finishedAt: number | null;
  /** Who started the run. */
  startedBy: string;
  total: number;
  /** Cases with a result so far. */
  done: number;
  /**
   * The answered questions that have a score for the viewing admin: about documents they can read, and checked. Every
   * figure below counts only these.
   */
  scored: number;
  passed: number;
  /** Questions about documents they can read that a failed model call or search kept from being scored. */
  unchecked: number;
  /** Scored questions that a document covers, and how many of them cited what they needed. */
  expectedSources: number;
  expectedCited: number;
  /** Median case latency; null when no case recorded one. */
  medianLatencyMs: number | null;
  answerModel: string | null;
  corpusGenerationId: string | null;
  promptVersion: string | null;
  retrievalConfigVersion: string | null;
  /** The completed run before this one that asked exactly the same questions, scored by the same answer key: the only one it's compared with. */
  previousId: string | null;
};

export type EvalRunsResponse = {
  runs: EvalRunListItem[];
  /** How many questions a run started by the viewing admin would ask now; 0 when there's nothing to ask (NOTHING_TO_ASK). */
  askable: number;
};

/** Runs one UTC day allows, from every admin together. */
export const EVAL_RUNS_PER_DAY = 3;

/** Why a run can't start for someone when the library holds none of the questions' documents, or none they can read. */
export const NOTHING_TO_ASK =
  "The test questions need documents that aren't in the library or that you can't read, so there's nothing to ask.";

/** "unchecked": a model call or a search failed inside every turn that asked it, so it wasn't scored. */
export type EvalCaseStatus = "pass" | "fail" | "unchecked";

/** One question's result as one admin may see it. One about a document they can't read is only counted (`hidden`). */
export type EvalCaseOutcome = {
  id: string;
  question: string;
  category: BrightwellCategory;
  status: EvalCaseStatus;
  answerType: EvalAnswerType;
  /** Titles of the documents the answer must cite; empty when no document covers the question. */
  expected: string[];
  /** Titles of the documents it cited that the viewing admin can read. */
  cited: string[];
  /** It also cited documents the viewing admin can't read. */
  citedHidden: boolean;
  latencyMs: number | null;
};

export type EvalAnswerType = "grounded" | "insufficient_evidence" | "error";

export type EvalRunDetailResponse = {
  run: EvalRunListItem;
  cases: EvalCaseOutcome[];
  /** The completed run before this one it compares with, if any. */
  previous: { id: string; startedAt: number } | null;
  /** Ids among `cases` that passed in the previous run and fail now, and the reverse. */
  newlyFailing: string[];
  newlyPassing: string[];
  /** Answered questions about documents the viewing admin can't read. How they went is never said. */
  hidden: number;
  /** How many of the scored questions the full check passed; null until the run is complete. */
  fullCheckPassed: number | null;
};

/**
 * In place of a run id in `GET /admin/evals/runs/<id>`: the newest completed run, else the newest of any status, which
 * is what the Evals page opens on. No run has this id (they start with "eval-").
 */
export const LATEST_EVAL_RUN = "latest";

export type EvalRunStartResponse = { run: EvalRunListItem };
