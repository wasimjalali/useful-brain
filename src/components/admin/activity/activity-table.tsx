"use client";

import { useState } from "react";

import { ChevronRightIcon, ThumbsDownIcon, ThumbsUpIcon } from "@/components/icons";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { FEEDBACK_REASON_LABEL } from "@/lib/labels";
import { cn } from "@/lib/utils";
import { Button } from "@/ui/button";
import { StatusDot } from "@/ui/status";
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
  ActivityRowView,
  TraceStepView,
} from "@/lib/contracts/admin-insights-view";

import { OUTCOME_LABEL } from "@/app/(app)/admin/activity/mappers";

import { groupByDay } from "./by-day";
import { formatTime, useViewerTimeZone } from "./local-time";
import { OUTCOME_TONE, wentWrong } from "./outcome-tone";
import { TraceTimeline } from "./trace-timeline";

// Under 64rem the person moves under their question and Sources goes (the trace has it), so the question keeps room.
// Under 40rem the rows scroll sideways inside the table, while the expanded trace and Load more keep the screen width.
const COLUMNS = "20px 48px minmax(0,1fr) 148px 124px 92px 64px 64px";
const COMPACT = "20px 48px minmax(0,1fr) 124px 92px 56px";
const COMPACT_COLUMNS = { under64rem: COMPACT, under42rem: COMPACT };
const ROW = "min-w-160 gap-x-3.5 px-3 @max-5xl:gap-x-3";

function Feedback({ value, reason }: { value: ActivityRowView["feedback"]; reason: ActivityRowView["feedbackReason"] }) {
  if (value === null) return <span className="text-muted-foreground">-</span>;
  const Icon = value === "up" ? ThumbsUpIcon : ThumbsDownIcon;
  const why = reason ? FEEDBACK_REASON_LABEL[reason] : null;
  const name = value === "up" ? "Thumbs up" : "Thumbs down";
  return (
    <span aria-label={why ? `${name}, ${why}` : name} className="inline-flex flex-col items-center gap-0.5" role="img">
      <Icon className={`size-3.5 ${value === "up" ? "text-foreground-3" : "text-destructive"}`} />
      {why ? <span className="text-xs leading-4 whitespace-nowrap text-foreground-3">{why}</span> : null}
    </span>
  );
}

/** A trace's shape while it loads, so the row doesn't jump when the steps arrive. */
function TraceLoading() {
  return (
    <div className="flex flex-col gap-4 py-1" role="status">
      <span className="sr-only">Loading trace</span>
      {["w-2/5", "w-1/2", "w-5/12", "w-1/3"].map((width) => (
        <span aria-hidden="true" className={`block h-3 rounded-sm bg-fill-hover ${width}`} key={width} />
      ))}
    </div>
  );
}

function ActivityRow({
  row: r,
  timeZone,
  isOpen,
  onOpenChange,
  trace,
  traceFailed,
  onRetryTrace,
}: {
  row: ActivityRowView;
  timeZone: string | undefined;
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  trace: TraceStepView[] | undefined;
  traceFailed: boolean;
  onRetryTrace: () => void;
}) {
  return (
    <Collapsible asChild onOpenChange={onOpenChange} open={isOpen}>
      <TableBody>
        <TableRow
          className={`${ROW} min-h-12 cursor-pointer py-1 text-foreground`}
          onClick={() => onOpenChange(!isOpen)}
        >
          <PlainTableCell className="flex">
            <CollapsibleTrigger
              aria-label={`Details for ${r.question}`}
              className="ub-ring inline-flex rounded-xs text-foreground-3"
              // The row's own click toggles it, so the button's click stops here.
              onClick={(event) => event.stopPropagation()}
            >
              <span
                className="inline-flex transition-transform duration-(--app-dur-color)"
                data-testid="row-chevron"
                style={{ transform: isOpen ? "rotate(90deg)" : "rotate(0deg)" }}
              >
                <ChevronRightIcon className="size-4" />
              </span>
            </CollapsibleTrigger>
          </PlainTableCell>
          <PlainTableCell className="font-mono text-xs leading-4 text-foreground-3">
            <time dateTime={new Date(r.createdAt).toISOString()}>{formatTime(r.createdAt, timeZone)}</time>
          </PlainTableCell>
          <PlainTableCell className="flex min-w-0 flex-col whitespace-normal">
            <TextTip text={r.question}>
              <span className="line-clamp-2 text-sm leading-4.5 wrap-anywhere">{r.question}</span>
            </TextTip>
            <TextTip text={r.person}>
              <span className="hidden truncate text-xs leading-4 text-muted-foreground @max-5xl:block">
                {r.person}
              </span>
            </TextTip>
          </PlainTableCell>
          <TableCell className={`text-foreground-3 ${HIDDEN_UNDER_64REM}`}>{r.person}</TableCell>
          <PlainTableCell
            className={cn(
              "inline-flex items-center gap-2 text-sm",
              wentWrong(r.outcome) ? "font-medium text-foreground" : "text-foreground-3",
            )}
          >
            <StatusDot tone={OUTCOME_TONE[r.outcome]} />
            {OUTCOME_LABEL[r.outcome]}
          </PlainTableCell>
          <PlainTableCell className="flex justify-center text-sm">
            <Feedback reason={r.feedbackReason} value={r.feedback} />
          </PlainTableCell>
          <PlainTableCell className={`text-right text-sm text-foreground-3 ${HIDDEN_UNDER_64REM}`}>
            {r.sources ?? "-"}
          </PlainTableCell>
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
                {r.feedbackReason ? (
                  <span className="text-foreground">Thumbs down: {FEEDBACK_REASON_LABEL[r.feedbackReason]}</span>
                ) : null}
                {traceFailed ? (
                  <span className="flex items-center gap-3 text-foreground">
                    Could not load this trace
                    <Button onClick={onRetryTrace} size={32} variant="secondary">
                      Retry trace
                    </Button>
                  </span>
                ) : trace === undefined ? (
                  <TraceLoading />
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
  const timeZone = useViewerTimeZone();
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
          <TableHead>Question</TableHead>
          <TableHead className={HIDDEN_UNDER_64REM}>Person</TableHead>
          <TableHead>Outcome</TableHead>
          <TableHead>
            <span className="block text-center">Feedback</span>
          </TableHead>
          <TableHead className={HIDDEN_UNDER_64REM}>
            <span className="block text-right">Sources</span>
          </TableHead>
          <TableHead>
            <span className="block text-right">Latency</span>
          </TableHead>
        </TableHeaderRow>
        {groupByDay(rows, timeZone).flatMap(({ day, rows: dayRows }) => [
          <TableBody key={day}>
            <tr className="block" role="row">
              <th className="block px-3 pt-5 pb-1.5 text-left text-xs leading-4 font-medium text-foreground-3" scope="rowgroup">
                {/* The server and the first paint show UTC, and say so. */}
                {timeZone ? `${day}, ${timeZone}` : day}
              </th>
            </tr>
          </TableBody>,
          ...dayRows.map((row) => (
            <ActivityRow
              isOpen={openId === row.id}
              key={row.id}
              onOpenChange={(open) => setOpen(row.id, open)}
              onRetryTrace={() => loadTrace(row.id)}
              row={row}
              timeZone={timeZone}
              trace={traces[row.id]}
              traceFailed={Boolean(traceFailed[row.id])}
            />
          )),
        ])}
      </Table>
      {hasMore ? (
        <div className="flex flex-col items-center gap-2 pt-4">
          {loadMoreFailed ? (
            <p className="m-0 text-sm text-destructive" role="alert">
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
