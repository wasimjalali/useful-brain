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
            <CollapsibleTrigger className="ub-ring grid w-full grid-cols-[--spacing(4)_minmax(0,1fr)_auto] items-start gap-x-3 rounded-sm py-3 text-left text-foreground transition-colors duration-(--app-dur-tone) hover:text-foreground-3">
              <span
                className="inline-flex pt-0.5 text-foreground-3 transition-transform duration-(--app-dur-color) group-data-[state=open]/failure:rotate-90"
                data-testid="failure-chevron"
              >
                <ChevronRightIcon className="size-4" />
              </span>
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="text-sm leading-5 font-medium">{f.question}</span>
                <span className="text-sm leading-5 text-foreground-3">{f.reason}</span>
              </span>
              <span className="flex items-center gap-2.5">
                {f.unavailable ? <StatusLabel tone="warning">Unavailable</StatusLabel> : null}
                <span className="rounded-sm bg-fill px-2 py-px text-xs leading-4 text-foreground-3">{f.category}</span>
                <span className="font-mono text-xs leading-5 text-foreground-3">{f.id}</span>
              </span>
            </CollapsibleTrigger>
            <CollapsibleContent asChild>
              <dl className="m-0 mb-3 ml-7 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 rounded-sm bg-fill px-3 py-2.5 text-sm leading-5">
                <dt className="text-muted-foreground">Asked as</dt>
                <dd className="m-0 text-foreground">{askedAsLabel(f.askedAs)}</dd>
                <dt className="text-muted-foreground">Expected</dt>
                <dd className="m-0 flex flex-col gap-0.5 text-foreground">
                  {f.expected.length === 0 ? "To say there isn't enough evidence" : null}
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
