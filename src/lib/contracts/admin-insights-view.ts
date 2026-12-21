/** View models for the admin Overview, Evals and Activity screens. */

import type { ActivityOutcome } from "./admin-metrics";

export type KpiView = {
  id: string;
  label: string;
  value: string;
  delta: string;
  /** Daily values, oldest first. */
  points: number[];
  /** Labels under the sparkline, taken from the data. */
  startLabel: string;
  endLabel: string;
};

/** One fact in Overview's knowledge-base strip. `live` marks the active generation's state with a dot. */
export type FactView = { label: string; value: string; live?: boolean };

export type UnansweredView = {
  id: string;
  question: string;
  meta: string;
  asks: number;
};

export type SystemRowView = {
  id: string;
  name: string;
  status: "ok" | "warning" | "error";
  detail?: string;
  /** Full value behind a shortened detail. */
  title?: string;
  mono?: boolean;
};

export type EvalsSummaryView = {
  /** The newest completed run, null before the first one finishes. */
  latest: {
    passed: number;
    total: number;
    expectedCited: number;
    expectedSources: number;
    finishedAt: number;
  } | null;
  running: boolean;
};

export type EvalRunView = {
  id: string;
  name: string;
  passed: number;
  total: number;
};

export type EvalCategoryView = { id: string; name: string; passed: number; total: number };

export type RetrievalMetricView = {
  id: string;
  label: string;
  value: string;
  tone?: "success";
  /** What the number measures, in plain words. */
  note: string;
};

export type EvalFailureView = {
  id: string;
  category: string;
  question: string;
  askedAs: string;
  /** Why it failed, in plain words. */
  reason: string;
  /** Empty when the right answer was that there isn't enough evidence. */
  expected: { document: string; section: string }[];
  note: string;
  /** The turn never got an answer (the Brain stayed unavailable); not a wrong answer. */
  unavailable?: boolean;
};

/** The wire union itself, so a new outcome reaches every filter and label switch. */
export type { ActivityOutcome };

export type ActivityFilterValue = "all" | ActivityOutcome;

export type ActivityFeedbackFilterValue = "any" | "up" | "down";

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
};

/** The Overview's token row: one line per answer model this week, then today. */
export type TokenUsageView = {
  rows: Array<{ id: string; name: string; detail: string }>;
  /** Set when some answers this week recorded no usage. */
  note?: string;
};

/** One Overview card's data, or its failure: each card loads and fails on its own. */
export type CardState<T> = { ok: true; data: T } | { ok: false };
