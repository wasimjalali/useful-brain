/** View models for the admin Overview, Evals and Activity screens. */

import type { ActivityFeedback } from "./admin-metrics";
import type { FeedbackReason } from "./chat";
import type { ActivityOutcome } from "./admin-metrics";

/** One day of a key number. `percent` is its column's height; null on a day with nothing to measure. */
export type KpiDayView = { day: string; name: string; percent: number | null; value: string };

export type KpiView = {
  id: string;
  label: string;
  /** Null when there's nothing to measure in the window. */
  value: string | null;
  delta: string;
  /** A second figure that explains the first; null when there's nothing to say. */
  note: string | null;
  /** Where the note's questions can be read. */
  noteHref?: string;
  /** Oldest first, every day of the window. */
  days: KpiDayView[];
  /** The columns are shares of 100%. Otherwise they're scaled to the largest day. */
  share: boolean;
};

/** One fact in Overview's knowledge-base strip. `live` marks the active generation's state with a dot. */

/** What waits in To fix: "9 problems", then "6 questions · 3 documents" (empty with none). */
export type ToFixSummaryView = { total: number; headline: string; detail: string };

export type SystemRowView = {
  id: string;
  name: string;
  /** `idle`: nothing is failing. With a `href` it's still worth knowing, such as a paused folder, so it's listed too. */
  status: "ok" | "idle" | "warning" | "error";
  detail?: string;
  /** The screen where a problem with it can be looked into. */
  href?: string;
  /** A sync or a draft's checks are on their way, so the row changes by itself. */
  moving?: true;
};

export type EvalsSummaryView = {
  /** The newest completed run, null before the first one finishes. */
  latest: {
    passed: number;
    /** Questions a failed model call or search kept out of the score. */
    unchecked: number;
    total: number;
    expectedCited: number;
    expectedSources: number;
    finishedAt: number;
    /** Questions passed against the completed run before it that asked the same ones; null with none to compare with. */
    change: number | null;
  } | null;
  running: boolean;
};

export type EvalCategoryView = { id: string; name: string; passed: number; total: number };

/** The wire union itself, so a new outcome reaches every filter and label switch. */
export type { ActivityOutcome };

export type ActivityFilterValue = "all" | ActivityOutcome;

export type ActivityFeedbackFilterValue = "any" | ActivityFeedback;

export type ActivityFeedbackFilterView = { value: ActivityFeedbackFilterValue; label: string; count?: number };

export type ActivityFilterView = { value: ActivityFilterValue; label: string; count: number };

export type TraceStepView = { step: string; detail: string; duration: string };

export type ActivityRowView = {
  id: string;
  /** Epoch ms; shown as date and time in the viewer's time zone. */
  createdAt: number;
  person: string;
  question: string;
  outcome: ActivityOutcome;
  /** Null renders an em-free placeholder "-". */
  sources: number | null;
  latency: string;
  feedback: "up" | "down" | null;
  feedbackReason: FeedbackReason | null;
};

/** The Overview's token row: one line per answer model this week, then today and the questions asked today. */
export type TokenUsageView = {
  rows: Array<{ id: string; name: string; detail: string }>;
  /** Set when some answers this week recorded no usage. */
  note?: string;
};

/** One Overview card's data, or its failure: each card loads and fails on its own. */
export type CardState<T> = { ok: true; data: T } | { ok: false };
