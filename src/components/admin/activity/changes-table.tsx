"use client";

import type { ChangeRowView } from "@/app/(app)/admin/activity/changes";
import { PlainTableCell, Table, TableBody, TableHead, TableHeaderRow, TableRow } from "@/ui/table";

import { groupByDay } from "./by-day";
import { DayHeading } from "./day-heading";
import { formatDateTime, useViewerTimeZone } from "./local-time";

const COLUMNS = "minmax(0,1fr) 104px";

/** The change log by day, newest first: what happened, then when. */
export function ChangesTable({ rows }: { rows: ChangeRowView[] }) {
  const timeZone = useViewerTimeZone();
  return (
    <Table columns={COLUMNS} label="Admin changes">
      <TableHeaderRow>
        <TableHead>Change</TableHead>
        <TableHead>
          <span className="block text-right">Time</span>
        </TableHead>
      </TableHeaderRow>
      {groupByDay(rows, timeZone).flatMap(({ day, rows: dayRows }) => [
        <DayHeading day={day} key={day} timeZone={timeZone} />,
        <TableBody key={`${day} rows`}>
          {dayRows.map((row) => (
            <TableRow className="min-h-10 py-2 text-foreground" key={row.id}>
              <PlainTableCell className="min-w-0 text-sm leading-5 wrap-anywhere whitespace-normal">{row.sentence}</PlainTableCell>
              <PlainTableCell className="self-start text-right font-mono text-xs leading-5 text-foreground-3">
                <time dateTime={new Date(row.createdAt).toISOString()}>{formatDateTime(row.createdAt, timeZone)}</time>
              </PlainTableCell>
            </TableRow>
          ))}
        </TableBody>,
      ])}
    </Table>
  );
}
