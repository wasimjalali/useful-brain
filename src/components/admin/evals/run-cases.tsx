"use client";

import type { ReactNode } from "react";

import type { EvalCaseView, EvalRunDetailView } from "@/app/(app)/admin/evals/mappers";
import { ChevronRightIcon, CircleAlertIcon, CircleCheckIcon, CircleXIcon } from "@/components/icons";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { StatusLabel } from "@/ui/status-label";

type Outcome = "passed" | "failed" | "unchecked";

const OUTCOME = {
  passed: { label: "Passed", color: "text-success", Icon: CircleCheckIcon },
  failed: { label: "Failed", color: "text-destructive", Icon: CircleXIcon },
  unchecked: { label: "Couldn't be checked", color: "text-foreground-3", Icon: CircleAlertIcon },
} as const;

function Case({ item, outcome }: { item: EvalCaseView; outcome: Outcome }) {
  const { label, color, Icon } = OUTCOME[outcome];
  return (
    <li className="grid grid-cols-[--spacing(4)_minmax(0,1fr)_auto] items-start gap-x-3 border-t border-border py-3">
      <span className={`pt-0.5 ${color}`}>
        <Icon className="size-4" />
        <span className="sr-only">{label}</span>
      </span>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm leading-5 font-medium text-foreground">
          {item.question}
          {outcome === "failed" && item.flipped ? <StatusLabel tone="danger">Newly failing</StatusLabel> : null}
        </span>
        {item.reason ? <span className="text-sm leading-5 text-foreground wrap-anywhere">{item.reason}</span> : null}
        <span className="text-xs leading-4 text-muted-foreground wrap-anywhere">
          {item.meta} · <span className="font-mono">{item.id}</span>
        </span>
      </span>
      <span className="font-mono text-xs leading-5 text-foreground-3">{item.latency}</span>
    </li>
  );
}

const HEADING = "m-0 flex items-baseline gap-2 text-base leading-5 font-semibold text-foreground";

function Count({ children }: { children: ReactNode }) {
  return <span className="text-sm font-normal text-muted-foreground">{children}</span>;
}

function CaseGroup({ title, cases, outcome }: { title: string; cases: EvalCaseView[]; outcome: Outcome }) {
  if (cases.length === 0) return null;
  return (
    <div className="flex flex-col gap-2.5">
      <h3 className={HEADING}>
        {title} <Count>{cases.length}</Count>
      </h3>
      <ul aria-label={title} className="m-0 list-none p-0">
        {cases.map((item) => (
          <Case item={item} key={item.id} outcome={outcome} />
        ))}
      </ul>
    </div>
  );
}

/** A run's questions: what failed and why, what newly passes, then the rest folded away until asked for. */
export function RunCases({ detail }: { detail: EvalRunDetailView }) {
  const { failed, newlyPassing, unchecked, passed, hidden, pendingNote } = detail;
  return (
    <div className="flex flex-col gap-6">
      <CaseGroup cases={failed} outcome="failed" title="Failed" />
      <CaseGroup cases={unchecked} outcome="unchecked" title="Couldn't be checked" />
      <CaseGroup cases={newlyPassing} outcome="passed" title="Newly passing" />
      {passed.length > 0 ? (
        <Collapsible className="group/passed flex flex-col gap-2.5">
          <h3 className={HEADING}>
            <CollapsibleTrigger className="ub-ring -ml-1 flex items-baseline gap-2 rounded-sm px-1 hover:text-foreground-3">
              Passed <Count>{passed.length}</Count>
              <ChevronRightIcon
                aria-hidden="true"
                className="size-3.5 self-center text-foreground-3 transition-transform duration-(--app-dur-color) group-data-[state=open]/passed:rotate-90"
              />
            </CollapsibleTrigger>
          </h3>
          <CollapsibleContent>
            <ul aria-label="Passed" className="m-0 list-none p-0">
              {passed.map((item) => (
                <Case item={item} key={item.id} outcome="passed" />
              ))}
            </ul>
          </CollapsibleContent>
        </Collapsible>
      ) : null}
      {hidden ? <p className="m-0 text-sm leading-5 text-foreground-3">{hidden}</p> : null}
      {pendingNote ? <p className="m-0 text-sm leading-5 text-foreground-3">{pendingNote}</p> : null}
    </div>
  );
}
