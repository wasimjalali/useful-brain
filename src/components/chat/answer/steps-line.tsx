"use client";

import {
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceLine,
  TraceTitle,
} from "@/components/ui/trace";
import type { TurnStepName } from "@/lib/contracts/admin-metrics";
import type { ChatStepsView } from "@/lib/contracts/chat";

import { formatSeconds, plural } from "./format";

const STEP_WORDS: Record<Exclude<TurnStepName, "result">, string> = {
  rewrite: "Read the question",
  retrieve: "Searched",
  rerank: "Ranked passages",
  generate: "Wrote the answer",
  tool_call: "Used a tool",
  approval: "Asked for approval",
};

/** "Searched once, 4 steps": the summary a finished answer's steps fold into. Null when there is nothing to show. */
export function stepsSummary(view: ChatStepsView): string | null {
  const shown = view.steps.filter((row) => row.step !== "result").length;
  const searched =
    view.searches === 0 ? null : view.searches === 1 ? "Searched once" : `Searched ${view.searches} times`;
  const steps = shown === 0 ? null : plural(shown, "step", "steps");
  if (!searched) return steps ? steps.charAt(0).toUpperCase() + steps.slice(1) : null;
  return steps ? `${searched}, ${steps}` : searched;
}

/**
 * A finished answer's work, folded: "Searched 2 times, 5 steps", opening to
 * one row per stored step with how long it took. Only step names and times;
 * no queries, ids or scores reach the page.
 */
export function StepsLine({ steps }: { steps: ChatStepsView }) {
  const summary = stepsSummary(steps);
  if (!summary) return null;
  const rows = steps.steps.filter(
    (row): row is { step: Exclude<TurnStepName, "result">; durationMs: number | null } => row.step !== "result",
  );
  return (
    <TraceCollapsible>
      <TraceCollapsibleTrigger className="text-xs leading-4">
        <span className="min-w-0 truncate">{summary}</span>
      </TraceCollapsibleTrigger>
      <TraceCollapsibleContent className="flex flex-col gap-1">
        {rows.map((row, index) => (
          <TraceLine className="text-xs leading-4" key={index}>
            <TraceTitle>{STEP_WORDS[row.step]}</TraceTitle>
            {row.durationMs !== null ? <TraceDescription>{formatSeconds(row.durationMs)}</TraceDescription> : null}
          </TraceLine>
        ))}
      </TraceCollapsibleContent>
    </TraceCollapsible>
  );
}
