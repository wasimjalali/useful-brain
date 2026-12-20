"use client";

import { ChevronRightIcon } from "@/components/icons";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { StatusLabel } from "@/ui/status-label";
import type { EvalFailureView } from "@/lib/contracts/admin-insights-view";

function askedAsLabel(role: string): string {
  const spaced = role.replace(/_/g, " ");
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

export function FailuresList({
  failures,
  initiallyOpenId,
}: {
  failures: EvalFailureView[];
  initiallyOpenId?: string;
}) {
  return (
    <ul className="m-0 list-none p-0">
      {failures.map((f) => (
        <Collapsible asChild defaultOpen={f.id === initiallyOpenId} key={f.id}>
          <li className="group/failure border-t border-border">
            <CollapsibleTrigger className="ub-ring grid min-h-11 w-full grid-cols-[16px_44px_100px_minmax(0,1fr)] items-center gap-x-3 rounded-sm py-2 text-left text-foreground">
              <span
                className="inline-flex text-foreground-3 transition-transform duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] group-data-[state=open]/failure:rotate-90"
                data-testid="failure-chevron"
              >
                <ChevronRightIcon className="size-[15px]" />
              </span>
              <span className="font-mono text-xs leading-4">{f.id}</span>
              <span className="justify-self-start rounded-sm bg-fill px-[7px] py-px text-xs leading-4 text-foreground-3">{f.category}</span>
              {f.unavailable ? (
                <span className="flex min-w-0 items-center gap-2">
                  <StatusLabel tone="warning">Unavailable</StatusLabel>
                  <span className="truncate text-[13px] leading-5">{f.question}</span>
                </span>
              ) : (
                <span className="truncate text-[13px] leading-5">{f.question}</span>
              )}
            </CollapsibleTrigger>
            <CollapsibleContent asChild>
              <dl className="m-0 mb-3 ml-7 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 rounded-sm bg-fill px-3 py-2.5 text-[13px] leading-5">
                <dt className="text-muted-foreground">Asked as</dt>
                <dd className="m-0 text-foreground">{askedAsLabel(f.askedAs)}</dd>
                <dt className="text-muted-foreground">Expected</dt>
                <dd className="m-0 flex flex-col gap-0.5 text-foreground">
                  {f.expected.map((e) => (
                    <span key={`${e.document}:${e.section}`}>
                      {e.document} <span className="text-muted-foreground">{`· ${e.section}`}</span>
                    </span>
                  ))}
                </dd>
                <dt className="text-muted-foreground">Looks for</dt>
                <dd className="m-0 text-foreground-3">{f.note}</dd>
              </dl>
            </CollapsibleContent>
          </li>
        </Collapsible>
      ))}
    </ul>
  );
}
