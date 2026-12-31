import Link from "next/link";

import type { StatusView } from "@/app/(app)/admin/overview/status-mapper";
import { CONNECTOR_ROW } from "@/app/(app)/admin/overview/connector-rows";
import { ArrowRightIcon } from "@/components/icons";
import type { CardState, SystemRowView } from "@/lib/contracts/admin-insights-view";
import { ArrowLink, HEADLINE, Panel } from "@/ui/panel";
import { RetryAlert } from "@/ui/retry-alert";
import { StatusDot } from "@/ui/status";

import { SystemHealth } from "./system-health";

const PROBLEM = "flex items-baseline gap-2.5 border-t border-border py-2.5 text-sm leading-5 text-foreground";

/** A connector with a problem already has its row, so the status line leaves it out. */
const saidAbove = (row: SystemRowView, { problems }: StatusView) =>
  row.id.startsWith(CONNECTOR_ROW) && problems.some((problem) => problem.id === row.id);

/**
 * "Is everything all right, and what needs me now?" in one line, then each problem by name with the way to its
 * screen, then every check behind the answer.
 */
export function StatusPanel({
  status,
  system,
  toFixFailed = false,
}: {
  status: StatusView;
  system: CardState<SystemRowView[]>;
  toFixFailed?: boolean;
}) {
  return (
    <Panel className="gap-5 py-5" label="Status">
      <div className="flex flex-col gap-1">
        <h2 className={HEADLINE}>
          {status.href ? (
            <ArrowLink href={status.href}>{status.headline}</ArrowLink>
          ) : (
            status.headline
          )}
        </h2>
        {status.note ? <p className="m-0 text-sm leading-5 text-foreground-3">{status.note}</p> : null}
      </div>
      {status.problems.length > 0 ? (
        <ul aria-label="Needs a look" className="m-0 list-none border-b border-border p-0">
          {status.problems.map((problem) => {
            const text = (
              <>
                <StatusDot tone={problem.tone} />
                <span className="font-medium">{problem.name}</span>
                <span className="min-w-0 flex-1 text-foreground-3">{problem.detail}</span>
              </>
            );
            return (
              <li key={problem.id}>
                {problem.href ? (
                  <Link className={`ub-ring group/problem ${PROBLEM}`} href={problem.href}>
                    {text}
                    <ArrowRightIcon className="size-4 self-center text-foreground-3 transition-transform duration-(--app-dur-tone) motion-safe:group-hover/problem:translate-x-0.5 motion-safe:group-active/problem:translate-x-1" />
                  </Link>
                ) : (
                  <span className={PROBLEM}>{text}</span>
                )}
              </li>
            );
          })}
        </ul>
      ) : null}
      {toFixFailed ? <RetryAlert>{"Couldn't load what there is to fix."}</RetryAlert> : null}
      {system.ok ? <SystemHealth rows={system.data.filter((row) => !saidAbove(row, status))} /> : <RetryAlert>{"Couldn't load system health."}</RetryAlert>}
    </Panel>
  );
}
