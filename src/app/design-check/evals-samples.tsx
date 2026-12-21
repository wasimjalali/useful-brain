"use client";

import { mapEvals, mapRunDetail, mapRunHistory, mapRunRows } from "@/app/(app)/admin/evals/mappers";
import { EvalRuns } from "@/components/admin/evals/eval-runs";
import { CARD_TITLE, EvalsCard } from "@/components/admin/evals/evals-card";
import { HistoricalBenchmark } from "@/components/admin/evals/evals-view";
import { RunReport } from "@/components/admin/evals/run-report";
import { RunStatus } from "@/components/admin/evals/run-status";
import type { EvalCaseOutcome, EvalRunListItem, EvalsAdminView } from "@/lib/contracts/admin-metrics";
import { MANUAL_EVAL_SET } from "@/lib/eval/manual-eval-set";

// The demo can't run evals, so these samples are where the suite sees the page with runs. They go through the page's
// own mappers from Brain's wire shapes, so the words here are the words an admin reads.

const DAY = 86_400_000;
const FIRST = Date.UTC(2026, 10, 30, 9, 30);

function run(day: number, passed: number, over: Partial<EvalRunListItem> = {}): EvalRunListItem {
  const startedAt = FIRST + day * DAY;
  return {
    id: `eval-sample-${day}`,
    status: "completed",
    startedAt,
    finishedAt: startedAt + 60_000,
    startedBy: "Jordan Ellis",
    total: 10,
    done: 10,
    passed,
    expectedSources: 7,
    expectedCited: Math.min(7, passed - 2),
    medianLatencyMs: 3200 - day * 40,
    answerModel: "@cf/deepseek-ai/deepseek-v4.1-flash-1017",
    corpusGenerationId: "g-c305cf57-1111-4222-8333-444455556666",
    promptVersion: "grounded-answer.v15",
    retrievalConfigVersion: "real-stack-v2",
    ...over,
  };
}

const LATEST = run(21, 8, { corpusGenerationId: "g-e4892416-1111-4222-8333-444455556666" });
const RUNS: EvalRunListItem[] = [
  LATEST,
  run(19, 9),
  run(18, 2, { status: "interrupted", done: 3, expectedSources: 3, expectedCited: 2, startedBy: "Priya Raman" }),
  run(14, 9),
  run(9, 10, { startedBy: "Priya Raman" }),
  run(5, 8),
  run(2, 7),
  run(0, 6, { answerModel: "@cf/zai-org/glm-5.3-flash" }),
];

const FAILED: Partial<Record<string, Pick<EvalCaseOutcome, "answerType" | "citedSources" | "detail">>> = {
  "eval-04": { answerType: "insufficient_evidence", citedSources: [], detail: "Expected a grounded answer." },
  "eval-10": { answerType: "grounded", citedSources: ["employee-handbook.md"], detail: "Expected a citation." },
};

const CASES: EvalCaseOutcome[] = MANUAL_EVAL_SET.map((item, index) => {
  const expectedSource = "mustCiteSource" in item.assertion ? item.assertion.mustCiteSource : null;
  const failed = FAILED[item.id];
  return {
    id: item.id,
    question: item.question,
    category: item.category,
    expectation: item.expectation,
    status: failed ? "fail" : "pass",
    answerType: expectedSource ? "grounded" : "insufficient_evidence",
    citedSources: expectedSource ? [expectedSource] : [],
    expectedSource,
    latencyMs: 1400 + index * 210,
    detail: "",
    ...failed,
  };
});

const DETAIL = mapRunDetail(
  {
    run: LATEST,
    cases: CASES,
    previous: { id: RUNS[1].id, startedAt: RUNS[1].startedAt },
    newlyFailing: ["eval-10", "eval-04"],
    newlyPassing: ["eval-07"],
  },
  RUNS,
);

const CAMPAIGN: EvalsAdminView = {
  title: "Northwind live battery",
  model: "@cf/deepseek-ai/deepseek-v4.1-flash-1017",
  questions: 120,
  documents: 65,
  latestKey: "latest",
  runs: [
    { key: "baseline", label: "Baseline", date: "2026-08-30", passed: 77, scored: 107, passRate: 0.72, note: "" },
    { key: "coverage", label: "Coverage", date: "2026-09-06", passed: 95, scored: 120, passRate: 0.79, note: "" },
    { key: "latest", label: "Latest", date: "2026-10-25", passed: 118, scored: 120, passRate: 0.98, note: "" },
  ],
  categories: [
    { id: "factual", label: "Factual", passed: 70, scored: 70 },
    { id: "permission", label: "Permission", passed: 12, scored: 13 },
    { id: "multi_hop", label: "Multi-hop", passed: 9, scored: 10 },
  ],
  retrieval: { recallAt3: 0.912, mrr: 0.825, ndcg: 0.837, liveRetrievedRecall: 0.995, aclLeaks: 0 },
  failures: [
    {
      id: "q071",
      category: "permission",
      detail: "Unavailable.",
      question: "What is the monthly spending limit on a VP's corporate card?",
      askedAs: "hr_generalist",
      expected: [],
      note: "The corporate card policy is for managers, directors and finance.",
    },
    {
      id: "q090",
      category: "multi_hop",
      detail: "Missing the second-hop citation for doc-dsar.",
      question: "A customer received a full refund on a terminated annual plan and now wants their data deleted right away. What timelines apply?",
      askedAs: "support_agent",
      expected: [
        { documentId: "doc-refund", title: "Refund Policy", section: "Refund and Data" },
        { documentId: "doc-dsar", title: "Data Request Process", section: "Response Windows" },
      ],
      note: "The refund starts a 30-day deletion schedule.",
    },
  ],
};

export function EvalsSamples() {
  const rows = mapRunRows([run(22, 2, { status: "running", done: 3 }), run(20, 1, { status: "interrupted", done: 2 }), ...RUNS]);
  return (
    <div className="flex flex-col gap-5">
      <RunStatus open={false} run={rows[0]} />
      <RunStatus open={false} run={rows[1]} />
      <RunReport detail={DETAIL} history={mapRunHistory(RUNS)} latest />
      <EvalsCard label="Runs">
        <h2 className={CARD_TITLE}>Runs</h2>
        <EvalRuns runs={mapRunRows(RUNS)} selectedId={LATEST.id} />
      </EvalsCard>
      <HistoricalBenchmark view={mapEvals(CAMPAIGN)} />
    </div>
  );
}
