"use client";

import { useState } from "react";

import { ChevronRightIcon, ThumbsDownIcon, ThumbsUpIcon } from "@/components/icons";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Button } from "@/ui/button";
import { StatusDot, type StatusTone } from "@/ui/status";
import {
  HIDDEN_UNDER_64REM,
  PlainTableCell,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderRow,
  TableRow,
} from "@/ui/table";
import { TextTip } from "@/ui/tip";
import type {
  ActivityOutcome,
  ActivityRowView,
  TraceStepView,
} from "@/lib/contracts/admin-insights-view";

import { OUTCOME_LABEL } from "@/app/(app)/admin/activity/mappers";

import { LocalTime } from "./local-time";
import { TraceTimeline } from "./trace-timeline";

const TONE: Record<ActivityOutcome, StatusTone> = {
  answered: "success",
  no_evidence: "faint",
  invalid_citation: "warning",
  must_retrieve: "warning",
  approved: "success",
  denied: "muted",
  expired: "muted",
  error: "danger",
};

// Under 64rem the person moves under their question and the rest narrow, so the question keeps room. Under 40rem the
// rows scroll sideways inside the table, while the expanded trace and Load more keep the screen width.
const COLUMNS = "20px 104px 132px minmax(0,1fr) 120px 64px 64px 64px";
const COMPACT = "20px 100px minmax(0,1fr) 112px 56px 52px 52px";
const COMPACT_COLUMNS = { under64rem: COMPACT, under42rem: COMPACT };
const ROW = "min-w-160 gap-x-3.5 px-3 @max-5xl:gap-x-3";

function Feedback({ value }: { value: ActivityRowView["feedback"] }) {
  if (value === null) return <span className="text-muted-foreground">-</span>;
  const Icon = value === "up" ? ThumbsUpIcon : ThumbsDownIcon;
  return (
    <span aria-label={value === "up" ? "Thumbs up" : "Thumbs down"} className="inline-flex" role="img">
      <Icon className={`size-3.5 ${value === "up" ? "text-foreground-3" : "text-destructive"}`} />
    </span>
  );
}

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
      <Table columns={COLUMNS} compactColumns={COMPACT_COLUMNS} label="Activity" scroll>
        <TableHeaderRow className={`${ROW} leading-4`}>
          <TableHead>
            <span className="sr-only">Details</span>
          </TableHead>
          <TableHead>Time</TableHead>
          <TableHead className={HIDDEN_UNDER_64REM}>Person</TableHead>
          <TableHead>Question</TableHead>
          <TableHead>Outcome</TableHead>
          <TableHead>
            <span className="block text-center">Feedback</span>
          </TableHead>
          <TableHead>
            <span className="block text-right">Sources</span>
          </TableHead>
          <TableHead>
            <span className="block text-right">Latency</span>
          </TableHead>
        </TableHeaderRow>
        {rows.map((r) => {
          const isOpen = openId === r.id;
          const tone = TONE[r.outcome];
          const trace = traces[r.id];
          return (
            <Collapsible asChild key={r.id} onOpenChange={(open) => setOpen(r.id, open)} open={isOpen}>
              <TableBody>
                <TableRow
                  className={`${ROW} min-h-12 cursor-pointer py-1 text-foreground`}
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
                  <PlainTableCell className="font-mono text-xs leading-4 text-foreground-3">
                    <LocalTime at={r.createdAt} />
                  </PlainTableCell>
                  <TableCell className={HIDDEN_UNDER_64REM}>{r.person}</TableCell>
                  <PlainTableCell className="flex min-w-0 flex-col whitespace-normal">
                    <TextTip text={r.question}>
                      <span className="line-clamp-2 text-[13px] leading-[18px] wrap-anywhere">{r.question}</span>
                    </TextTip>
                    <TextTip text={r.person}>
                      <span className="hidden truncate text-xs leading-4 text-muted-foreground @max-5xl:block">
                        {r.person}
                      </span>
                    </TextTip>
                  </PlainTableCell>
                  <PlainTableCell className="inline-flex items-center gap-[7px] text-[13px]">
                    <StatusDot tone={tone} />
                    {OUTCOME_LABEL[r.outcome]}
                  </PlainTableCell>
                  <PlainTableCell className="text-center text-[13px]">
                    <Feedback value={r.feedback} />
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
