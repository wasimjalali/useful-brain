"use client";

import { TraceCollapsibleContent, TraceDescription, TraceLine, TraceTitle } from "@/components/ui/trace";
import type { TurnStepName } from "@/lib/contracts/admin-metrics";
import type { ChatStepsView } from "@/lib/contracts/chat";
import { cn } from "@/lib/utils";

import { formatSeconds, plural } from "./format";

const STEP_WORDS: Record<Exclude<TurnStepName, "result">, string> = {
  rewrite: "Read the question",
  retrieve: "Searched",
  rerank: "Ranked passages",
  generate: "Wrote the answer",
  tool_call: "Used a tool",
  approval: "Asked for approval",
};

/** "Searched once, 4 steps": what a finished answer's steps fold into when its time isn't known. Null when there is nothing to show. */
export function stepsSummary(view: ChatStepsView): string | null {
  const shown = view.steps.filter((row) => row.step !== "result").length;
  const searched =
    view.searches === 0 ? null : view.searches === 1 ? "Searched once" : `Searched ${view.searches} times`;
  const steps = shown === 0 ? null : plural(shown, "step", "steps");
  if (!searched) return steps ? steps.charAt(0).toUpperCase() + steps.slice(1) : null;
  return steps ? `${searched}, ${steps}` : searched;
}

/**
 * A finished answer's work, opened from its actions row: one row per stored step with how long it took. Only step
 * names and times; no queries, ids or scores reach the page.
 */
export function StepsList({ steps, belowReasons = false }: { steps: ChatStepsView; /** In a narrow column, leaves room for the reasons' thank-you above. */ belowReasons?: boolean }) {
  const rows = steps.steps.filter(
    (row): row is { step: Exclude<TurnStepName, "result">; durationMs: number | null } => row.step !== "result",
  );
  return (
    <TraceCollapsibleContent className={cn("flex flex-col gap-1", belowReasons && "@max-2xl:mt-5")}>
      {rows.map((row, index) => (
        <TraceLine className="text-xs leading-4" key={index}>
          <TraceTitle>{STEP_WORDS[row.step]}</TraceTitle>
          {row.durationMs !== null ? <TraceDescription>{formatSeconds(row.durationMs)}</TraceDescription> : null}
        </TraceLine>
      ))}
    </TraceCollapsibleContent>
  );
}
