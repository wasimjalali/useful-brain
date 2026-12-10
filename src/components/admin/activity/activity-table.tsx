"use client";

import { useState } from "react";

import { ChevronRightIcon } from "@/components/icons";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Button } from "@/ui/button";
import { StatusDot, type StatusTone } from "@/ui/status";
import { PlainTableCell, Table, TableBody, TableHead, TableHeaderRow, TableRow } from "@/ui/table";
import { Tip } from "@/ui/tip";
import type {
  ActivityOutcome,
  ActivityRowView,
  TraceStepView,
} from "@/lib/contracts/admin-insights-view";

import { TraceTimeline } from "./trace-timeline";

const OUTCOME: Record<ActivityOutcome, { label: string; tone: StatusTone }> = {
  answered: { label: "Answered", tone: "success" },
  no_evidence: { label: "No evidence", tone: "faint" },
  approved: { label: "Approved", tone: "success" },
  denied: { label: "Denied", tone: "muted" },
  error: { label: "Error", tone: "danger" },
};

// The seven columns need about 720px: below that the rows scroll sideways inside the table, while
// the expanded trace and Load more keep the screen width.
const COLUMNS = "20px 72px 132px minmax(0,1fr) 108px 64px 64px";
const ROW = "min-w-[720px] gap-x-3.5 px-3";

export function ActivityTable({
  rows,
  loadTrace,
  traces,
  traceFailed = {},
  loadMoreFailed = false,
  onLoadMore,
  hasMore,
  loadingMore,
}: {
  rows: ActivityRowView[];
  /** Called when a row opens so the page can fetch its trace. */
  loadTrace: (id: string) => void;
  /** Trace per row id. A missing entry means it is still loading. */
  traces: Record<string, TraceStepView[] | undefined>;
  /** Row ids whose trace request failed, so the row can offer a retry. */
  traceFailed?: Record<string, boolean | undefined>;
  loadMoreFailed?: boolean;
  onLoadMore?: () => void;
  hasMore?: boolean;
  loadingMore?: boolean;
}) {
  // One row open at a time: opening a row closes the last one.
  const [openId, setOpenId] = useState<string | null>(null);
  const setOpen = (id: string, open: boolean) => {
    if (!open) return setOpenId(null);
    setOpenId(id);
    loadTrace(id);
  };

  return (
    <div>
      <Table columns={COLUMNS} label="Activity" scroll>
        <TableHeaderRow className={`${ROW} leading-4`}>
          <TableHead>
            <span className="sr-only">Details</span>
          </TableHead>
          <TableHead>Time (UTC)</TableHead>
          <TableHead>Person</TableHead>
          <TableHead>Question</TableHead>
          <TableHead>Outcome</TableHead>
          <TableHead>
            <span className="block text-right">Sources</span>
          </TableHead>
          <TableHead>
            <span className="block text-right">Latency</span>
          </TableHead>
        </TableHeaderRow>
        {rows.map((r) => {
          const isOpen = openId === r.id;
          const o = OUTCOME[r.outcome];
          const trace = traces[r.id];
          return (
            <Collapsible asChild key={r.id} onOpenChange={(open) => setOpen(r.id, open)} open={isOpen}>
              <TableBody>
                <TableRow
                  className={`${ROW} h-12 min-h-0 cursor-pointer text-foreground`}
                  onClick={() => setOpen(r.id, !isOpen)}
                >
                  <PlainTableCell>
                    <CollapsibleTrigger
                      aria-label={`Details for ${r.question}`}
                      className="ub-ring inline-flex rounded-xs text-foreground-3"
                      // The row's own click toggles it, so the button's click stops here.
                      onClick={(event) => event.stopPropagation()}
                    >
                      <span
                        className="inline-flex transition-transform duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)]"
                        data-testid="row-chevron"
                        style={{ transform: isOpen ? "rotate(90deg)" : "rotate(0deg)" }}
                      >
                        <ChevronRightIcon className="size-[15px]" />
                      </span>
                    </CollapsibleTrigger>
                  </PlainTableCell>
                  <PlainTableCell className="font-mono text-xs leading-4 text-foreground-3">{r.time}</PlainTableCell>
                  <PlainTableCell className="truncate text-[13px]">{r.person}</PlainTableCell>
                  <Tip text={r.question}>
                    <PlainTableCell className="truncate text-[13px]">{r.question}</PlainTableCell>
                  </Tip>
                  <PlainTableCell className="inline-flex items-center gap-[7px] text-[13px]">
                    <StatusDot tone={o.tone} />
                    {o.label}
                  </PlainTableCell>
                  <PlainTableCell className="text-right text-[13px] text-foreground-3">{r.sources ?? "-"}</PlainTableCell>
                  <PlainTableCell className="text-right font-mono text-xs leading-4 text-foreground-3">
                    {r.latency}
                  </PlainTableCell>
                </TableRow>
                <CollapsibleContent asChild>
                  <tr className="block">
                    <td className="block p-0">
                      <div
                        aria-label={`Trace for ${r.question}`}
                        className="mb-3 ml-[46px] mr-3 mt-1 grid grid-cols-1 gap-y-3 rounded-card bg-fill px-4 py-3.5"
                        role="group"
                      >
                        {traceFailed[r.id] ? (
                          <span className="flex items-center gap-3 text-foreground">
                            Could not load this trace
                            <Button onClick={() => loadTrace(r.id)} size={32} variant="secondary">
                              Retry trace
                            </Button>
                          </span>
                        ) : trace === undefined ? (
                          <span className="text-muted-foreground">Loading trace</span>
                        ) : trace.length === 0 ? (
                          <span className="text-muted-foreground">No trace recorded</span>
                        ) : (
                          <TraceTimeline steps={trace} total={r.latency} />
                        )}
                      </div>
                    </td>
                  </tr>
                </CollapsibleContent>
              </TableBody>
            </Collapsible>
          );
        })}
      </Table>
      {hasMore ? (
        <div className="flex flex-col items-center gap-2 pt-4">
          {loadMoreFailed ? (
            <p className="text-[13px] text-destructive" role="alert">
              Couldn&apos;t load more activity. Try again.
            </p>
          ) : null}
          <Button disabled={loadingMore} onClick={onLoadMore} variant="secondary">
            Load more
          </Button>
        </div>
      ) : null}
    </div>
  );
}
