"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import type { EvalRunRowView } from "@/app/(app)/admin/evals/mappers";
import { Button } from "@/ui/button";
import { Meter } from "@/ui/meter";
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

import { LocalTime } from "../activity/local-time";
import { runHref } from "./run-href";

const COLUMNS = "136px 180px 72px 96px 72px minmax(0,1fr) 104px";
// A narrower page gives up Model and Generation: both are in the open run's figures.
const NARROW_COLUMNS = "minmax(0,1fr) 180px 72px 96px 72px";
const COMPACT_COLUMNS = { under64rem: NARROW_COLUMNS, under42rem: NARROW_COLUMNS };
const NUMBER = "text-right font-mono text-xs leading-4";
/** A run answers a question about every 24 seconds, so asking more often shows nothing new. */
const POLL_MS = 15_000;
/** Rows shown before Show all: enough to see the last change without pushing the rest of the page away. */
const SHOWN = 6;

/** While a run is running, reloads the page's data now and then so its progress shows. */
function useRefreshWhile(running: boolean) {
  const router = useRouter();
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => router.refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [running, router]);
}

function Result({ run }: { run: EvalRunRowView }) {
  return (
    <PlainTableCell className="flex items-center gap-2.5 text-sm leading-5">
      <span className="w-9 font-mono text-xs leading-4 text-foreground">{run.passed}</span>
      {run.status === "completed" && run.unchecked ? (
        <>
          <span className="text-xs leading-4 whitespace-nowrap text-foreground-3">{run.unchecked}</span>
          <span className="sr-only">{run.statusLabel}</span>
        </>
      ) : run.status === "completed" ? (
        <>
          <Meter className="w-20 bg-fill-hover" percent={run.percent} />
          <span className="sr-only">{run.statusLabel}</span>
        </>
      ) : (
        <span className="inline-flex items-center gap-1.5 text-xs leading-4 whitespace-nowrap text-foreground-3">
          <StatusDot tone={run.status === "running" ? "ink" : "warning"} />
          {run.statusLabel}
        </span>
      )}
    </PlainTableCell>
  );
}

/** Every admin's recent runs, newest first. A row opens its run in the report above. */
export function EvalRuns({ runs, selectedId }: { runs: EvalRunRowView[]; selectedId: string | null }) {
  useRefreshWhile(runs.some((run) => run.status === "running"));
  const [all, setAll] = useState(false);
  // The open run always shows, even when a link opened an old one.
  const shown = runs.filter((run, index) => all || index < SHOWN || run.id === selectedId);
  return (
    <div className="flex flex-col gap-2">
      <Table className="-mx-3 w-auto" columns={COLUMNS} compactColumns={COMPACT_COLUMNS} label="Eval runs">
        <TableHeaderRow>
          <TableHead>Started</TableHead>
          <TableHead>Passed</TableHead>
          <TableHead className="text-right">Change</TableHead>
          <TableHead className="text-right">Source cited</TableHead>
          <TableHead className="text-right">Median</TableHead>
          <TableHead className={`pl-5 ${HIDDEN_UNDER_64REM}`}>Model</TableHead>
          <TableHead className={HIDDEN_UNDER_64REM}>Generation</TableHead>
        </TableHeaderRow>
        <TableBody>
          {shown.map((run) => {
            const selected = run.id === selectedId;
            return (
              <TableRow className="relative h-11 min-h-0 hover:bg-fill data-[state=selected]:bg-fill" data-state={selected ? "selected" : undefined} key={run.id}>
                <PlainTableCell className="text-sm leading-5">
                  {/* The link covers its row, so the whole row opens the run. */}
                  <Link
                    aria-current={selected ? "true" : undefined}
                    className="ub-ring rounded-xs text-foreground after:absolute after:inset-0"
                    href={runHref(run.id)}
                    scroll={false}
                  >
                    <LocalTime at={run.startedAt} />
                    <span className="sr-only">{`, started by ${run.startedBy}`}</span>
                  </Link>
                </PlainTableCell>
                <Result run={run} />
                <PlainTableCell className={`${NUMBER} ${run.change?.worse ? "text-destructive" : "text-foreground-3"}`}>
                  {run.change?.text ?? "-"}
                </PlainTableCell>
                <PlainTableCell className={NUMBER}>{run.expectedCited}</PlainTableCell>
                <PlainTableCell className={`${NUMBER} text-foreground-3`}>{run.latency}</PlainTableCell>
                <TableCell className={`pl-5 ${HIDDEN_UNDER_64REM}`}>{run.model}</TableCell>
                <TableCell className={`font-mono text-xs text-foreground-3 ${HIDDEN_UNDER_64REM}`}>{run.generation}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      {shown.length < runs.length ? (
        <div className="-ml-3">
          <Button onClick={() => setAll(true)} size={32} variant="ghost">
            {`Show all ${runs.length} runs`}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
