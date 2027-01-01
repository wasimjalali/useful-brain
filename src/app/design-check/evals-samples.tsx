"use client";

import { mapRunDetail, mapRunHistory, mapRunRows } from "@/app/(app)/admin/evals/mappers";
import { EvalRuns } from "@/components/admin/evals/eval-runs";
import { FullCheck } from "@/components/admin/evals/full-check";
import { RunReport } from "@/components/admin/evals/run-report";
import { RunStatus } from "@/components/admin/evals/run-status";
import { MODELS } from "@/lib/models/models";
import type { EvalCaseOutcome, EvalRunListItem } from "@/lib/contracts/admin-metrics";
import { Panel, PANEL_TITLE } from "@/ui/panel";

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
    finishedAt: startedAt + 40 * 60_000,
    startedBy: "Jordan Ellis",
    total: 99,
    done: 99,
    scored: over.done ?? 99,
    passed,
    unchecked: 0,
    expectedSources: 88,
    expectedCited: passed - 11,
    medianLatencyMs: 3200 - day * 40,
    answerModel: MODELS.answer.id,
    corpusGenerationId: "g-c305cf57-1111-4222-8333-444455556666",
    promptVersion: "grounded-answer.v15",
    retrievalConfigVersion: "real-stack-v2",
    previousId: null,
    ...over,
  };
}

const LATEST = run(21, 88, { scored: 92, unchecked: 1, corpusGenerationId: "g-e4892416-1111-4222-8333-444455556666", previousId: "eval-sample-19" });
const RUNS: EvalRunListItem[] = [
  LATEST,
  run(19, 96, { previousId: "eval-sample-14" }),
  run(18, 28, { status: "interrupted", done: 30, expectedSources: 30, expectedCited: 28, startedBy: "Priya Raman" }),
  run(14, 96, { previousId: "eval-sample-5" }),
  // Another admin reads fewer documents, so this run asked fewer questions and stands on its own.
  run(9, 55, { total: 57, done: 57, expectedSources: 46, expectedCited: 44, startedBy: "Priya Raman" }),
  run(5, 94, { previousId: "eval-sample-2" }),
  run(2, 93, { previousId: "eval-sample-0" }),
  run(0, 90, { answerModel: "@cf/zai-org/glm-5.3-flash" }),
];

const passed = (id: string, over: Partial<EvalCaseOutcome>): EvalCaseOutcome => ({
  id,
  question: "",
  category: "single_doc",
  status: "pass",
  answerType: "grounded",
  expected: [],
  cited: over.expected ?? [],
  citedHidden: false,
  latencyMs: 3400,
  ...over,
});
const failed = (id: string, over: Partial<EvalCaseOutcome>) => passed(id, { status: "fail", cited: [], ...over });

const CASES: EvalCaseOutcome[] = [
  passed("bw001", {
    question: "Do customers on the Hub Essentials plan get offline mode in the mobile app, or is that only on higher plans?",
    expected: ["Hub Release Notes 2026"],
  }),
  failed("bw010", {
    question: "What are the company's priorities for 2027?",
    expected: ["Company Priorities 2027"],
    cited: ["Relay Connector Catalog"],
    latencyMs: 4100,
  }),
  failed("bw060", {
    question: "Which form do I need for a new vendor, and who approves it?",
    category: "cross_doc",
    expected: ["Vendor Approval Policy", "Procurement Forms Guide"],
    cited: ["Vendor Approval Policy"],
    latencyMs: 6200,
  }),
  failed("bw081", {
    question: "Who does the CISO report to?",
    category: "image",
    expected: ["Org Chart"],
    answerType: "insufficient_evidence",
    latencyMs: 2900,
  }),
  passed("bw071", {
    question: "What's the annual-billing list price for Hub Professional per user per month, and what's the minimum number of seats?",
    category: "table",
    expected: ["Price List 2027"],
  }),
  passed("bw090", {
    question: "How many days of notice does a scheduled maintenance window need?",
    status: "unchecked",
    expected: ["Scheduled Maintenance Policy"],
  }),
  passed("bw109", {
    question: "What's the company match on our 401(k)?",
    category: "unanswerable",
    answerType: "insufficient_evidence",
    latencyMs: 2100,
  }),
];

const DETAIL = mapRunDetail(
  {
    run: LATEST,
    // A few of its 99 questions are enough to see each group.
    cases: CASES,
    previous: { id: RUNS[1].id, startedAt: RUNS[1].startedAt },
    newlyFailing: ["bw081", "bw060"],
    newlyPassing: ["bw071"],
    hidden: 6,
    fullCheckPassed: 87,
  },
  RUNS,
);

export function EvalsSamples() {
  const rows = mapRunRows([run(22, 36, { status: "running", done: 38 }), run(20, 11, { status: "interrupted", done: 12 }), ...RUNS]);
  return (
    <div className="flex flex-col gap-5">
      <RunStatus open={false} run={rows[0]} />
      <RunStatus open={false} run={rows[1]} />
      <RunReport detail={DETAIL} history={mapRunHistory(RUNS, LATEST.id)} latest />
      <Panel label="Runs">
        <h2 className={PANEL_TITLE}>Runs</h2>
        <EvalRuns runs={mapRunRows(RUNS)} selectedId={LATEST.id} />
      </Panel>
      <FullCheck />
      <FullCheck lead />
    </div>
  );
}
