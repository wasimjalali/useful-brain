/** Wire contracts for the admin Overview, Unanswered, Health, Activity and Evals read-outs. */
import { FEEDBACK_REASONS, FEEDBACK_VALUES, type FeedbackReason, type FeedbackValue } from "./chat";

/** Overview, Unanswered and Activity read the last 7 or 30 days. */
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
};

/**
 * Tokens from completed answers that recorded them, retries included (each
 * attempt spent its own). A cached or reasoning sum covers only the answers
 * that reported that figure.
 */
export type TokenTotals = {
  /** Answers that reported their input and output tokens. */
  answers: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  reasoningTokens: number;
};

export type OverviewTokenUsage = {
  /** Seven points, oldest first, the same days as `daily`. */
  daily: Array<TokenTotals & { day: string }>;
  /** One row per answer model, most input tokens first. */
  byModel: Array<TokenTotals & { model: string }>;
  /** Completed answers this week with no usage recorded (older turns, the scripted demo, a provider that didn't report it). */
  unreported: number;
};

export type UnansweredQuestion = {
  question: string;
  asks: number;
  lastAskedAt: number;
  requests: number;
  /** Present only when a below-floor candidate department was recorded. */
  likelyDepartment?: string;
};

export type UnansweredResponse = { range: AdminRange; generatedAt: number; questions: UnansweredQuestion[] };

export type HealthStatus = "ok" | "warning" | "error";

export type HealthService = "corpus_db" | "vector_index" | "index" | "connector_sync" | "workers_ai" | "ai_gateway";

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
  "stale_audit",
  "no_calls_yet",
  "last_call_ok",
  "last_call_failed",
  "timeout",
  "rate_limited",
  "active",
  "draft_failed",
  "draft_in_progress",
  "sync_ok",
  "sync_running",
  "sync_failed",
] as const;
export type HealthDetailCode = (typeof HEALTH_DETAIL_CODES)[number];

export type HealthRow = {
  service: HealthService;
  status: HealthStatus;
  detail: HealthDetailCode;
  /** Active generation id for the vector index row. */
  generationId?: string;
  /** Epoch ms of the evidence behind the row, when there is one: the audit, the promotion, the draft or the sync. */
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

type EvalRunSummary = {
  key: string;
  label: string;
  date: string;
  passed: number;
  scored: number;
  passRate: number;
  note: string;
};

export type EvalFailure = {
  id: string;
  category: string;
  detail: string;
  question: string;
  askedAs: string;
  expected: { documentId: string; title: string; section: string | null }[];
  note: string;
};

export type EvalsAdminView = {
  title: string;
  model: string;
  questions: number;
  documents: number;
  latestKey: string;
  runs: EvalRunSummary[];
  categories: { id: string; label: string; passed: number; scored: number }[];
  retrieval: {
    recallAt3: number;
    mrr: number;
    ndcg: number;
    liveRetrievedRecall: number;
    aclLeaks: number;
  };
  failures: EvalFailure[];
};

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
  passed: number;
  /** Cases that name an expected source, and how many of those cited it. */
  expectedSources: number;
  expectedCited: number;
  /** Median case latency; null when no case recorded one. */
  medianLatencyMs: number | null;
  answerModel: string | null;
  corpusGenerationId: string | null;
  promptVersion: string | null;
  retrievalConfigVersion: string | null;
};

export type EvalRunsResponse = { runs: EvalRunListItem[] };

export type EvalCaseOutcome = {
  id: string;
  question: string;
  category: string;
  expectation: string;
  status: "pass" | "fail";
  answerType: string;
  citedSources: string[];
  /** The source the case must cite, when it names one. */
  expectedSource: string | null;
  latencyMs: number | null;
  detail: string;
};

/** A case's detail once Brain dropped cited sources the viewing admin can't read. */
export const HIDDEN_CITED_SOURCES_DETAIL = "Some cited sources are hidden because you can't read them.";

export type EvalRunDetailResponse = {
  run: EvalRunListItem;
  cases: EvalCaseOutcome[];
  /** The completed run started just before this one, if any. */
  previous: { id: string; startedAt: number } | null;
  /** Case ids that passed in the previous run and fail now, and the reverse. */
  newlyFailing: string[];
  newlyPassing: string[];
};

export type EvalRunStartResponse = { run: EvalRunListItem };
