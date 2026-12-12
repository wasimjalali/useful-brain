"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import type { EvalRunRowView } from "@/app/(app)/admin/evals/mappers";
import { StatusDot, type StatusTone } from "@/ui/status";
import { PlainTableCell, Table, TableBody, TableHead, TableHeaderRow, TableRow } from "@/ui/table";
import { Tip } from "@/ui/tip";

import { LocalTime } from "../activity/local-time";

const TONE: Record<EvalRunRowView["status"], StatusTone> = {
  running: "ink",
  completed: "success",
  interrupted: "danger",
};

const COLUMNS = "120px 148px 64px 88px 72px minmax(0,1fr) 96px";
const ROW = "min-w-[720px] gap-x-3.5 px-3";
const POLL_MS = 5000;

/** While a run is running, reloads the page's data every few seconds so its progress shows. */
function useRefreshWhile(running: boolean) {
  const router = useRouter();
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => router.refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [running, router]);
}

/** Every admin's recent runs, newest first. A row opens its run below. */
export function EvalRuns({ runs, selectedId }: { runs: EvalRunRowView[]; selectedId: string | null }) {
  useRefreshWhile(runs.some((run) => run.status === "running"));
  return (
    <Table columns={COLUMNS} label="Eval runs" scroll>
      <TableHeaderRow className={`${ROW} leading-4`}>
        <TableHead>Started</TableHead>
        <TableHead>Status</TableHead>
        <TableHead>
          <span className="block text-right">Passed</span>
        </TableHead>
        <TableHead>
          <span className="block text-right">Source cited</span>
        </TableHead>
        <TableHead>
          <span className="block text-right">Median</span>
        </TableHead>
        <TableHead>Model</TableHead>
        <TableHead>Generation</TableHead>
      </TableHeaderRow>
      <TableBody>
        {runs.map((run) => {
          const selected = run.id === selectedId;
          return (
            <TableRow className={`${ROW} h-11 min-h-0 text-[13px] ${selected ? "bg-fill" : "hover:bg-fill"}`} key={run.id}>
              <PlainTableCell>
                <Link
                  aria-current={selected ? "true" : undefined}
                  aria-label={`Open the run started by ${run.startedBy}`}
                  className="ub-ring rounded-xs font-mono text-xs leading-4 text-foreground underline-offset-2 hover:underline"
                  href={`/admin/evals?run=${encodeURIComponent(run.id)}`}
                  scroll={false}
                >
                  <LocalTime at={run.startedAt} />
                </Link>
              </PlainTableCell>
              <PlainTableCell className="inline-flex items-center gap-[7px]">
                <StatusDot tone={TONE[run.status]} />
                {run.statusLabel}
              </PlainTableCell>
              <PlainTableCell className="text-right font-mono text-xs leading-4">{run.passed}</PlainTableCell>
              <PlainTableCell className="text-right font-mono text-xs leading-4">{run.expectedCited}</PlainTableCell>
              <PlainTableCell className="text-right font-mono text-xs leading-4 text-foreground-3">{run.latency}</PlainTableCell>
              <PlainTableCell className="truncate">
                <Tip text={run.modelId ?? undefined}>
                  <span>{run.model}</span>
                </Tip>
              </PlainTableCell>
              <PlainTableCell className="font-mono text-xs leading-4 text-foreground-3">
                <Tip text={run.generationId ?? undefined}>
                  <span>{run.generation}</span>
                </Tip>
              </PlainTableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
