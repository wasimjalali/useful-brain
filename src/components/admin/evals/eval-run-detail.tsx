import type { EvalRunDetailView } from "@/app/(app)/admin/evals/mappers";
import { StatusLabel } from "@/ui/status-label";

import { LocalTime } from "../activity/local-time";

const HEADING = "m-0 border-b border-border pb-2.5 text-xs leading-4 font-medium text-muted-foreground";

function Flipped({ title, cases }: { title: string; cases: EvalRunDetailView["newlyFailing"] }) {
  if (cases.length === 0) return null;
  return (
    <div className="flex flex-col gap-1">
      <h4 className="m-0 text-xs leading-4 font-medium text-foreground-3">{title}</h4>
      <ul className="m-0 flex list-none flex-col gap-0.5 p-0 text-[13px] leading-5">
        {cases.map((c) => (
          <li className="flex gap-2" key={c.id}>
            <span className="font-mono text-xs leading-5 text-foreground-3">{c.id}</span>
            <span className="min-w-0 truncate text-foreground">{c.question}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** One run's cases, and what flipped since the completed run before it. */
export function EvalRunDetail({ detail }: { detail: EvalRunDetailView }) {
  return (
    <section aria-label="Run detail" className="flex flex-col gap-4">
      <h3 className={HEADING}>
        {"Run started "}
        <LocalTime at={detail.startedAt} />
        {` by ${detail.startedBy}`}
        {detail.versions ? <span className="font-mono">{` · ${detail.versions}`}</span> : null}
      </h3>
      <div className="flex flex-col gap-3 text-[13px] leading-5">
        {detail.previousAt === null ? (
          <p className="m-0 text-foreground-3">No earlier completed run to compare with.</p>
        ) : detail.newlyFailing.length + detail.newlyPassing.length === 0 ? (
          <p className="m-0 text-foreground-3">
            {"Same results as the run of "}
            <LocalTime at={detail.previousAt} />.
          </p>
        ) : (
          <>
            <p className="m-0 text-foreground-3">
              {"Compared with the run of "}
              <LocalTime at={detail.previousAt} />
            </p>
            <Flipped cases={detail.newlyFailing} title="Newly failing" />
            <Flipped cases={detail.newlyPassing} title="Newly passing" />
          </>
        )}
      </div>
      <ul aria-label="Cases" className="m-0 flex list-none flex-col p-0">
        {detail.cases.map((c) => (
          <li className="grid grid-cols-[60px_56px_minmax(0,1fr)_64px] items-start gap-x-3 border-b border-border py-2.5" key={c.id}>
            <span className="font-mono text-xs leading-5 text-foreground-3">{c.id}</span>
            <span>
              <StatusLabel tone={c.passed ? "success" : "danger"}>{c.passed ? "Pass" : "Fail"}</StatusLabel>
            </span>
            <span className="flex min-w-0 flex-col gap-0.5 text-[13px] leading-5">
              <span className="text-foreground">{c.question}</span>
              <span className="text-xs leading-4 text-muted-foreground">{c.meta}</span>
              {c.passed ? null : <span className="text-xs leading-4 text-foreground-3">{c.detail}</span>}
            </span>
            <span className="text-right font-mono text-xs leading-5 text-foreground-3">{c.latency}</span>
          </li>
        ))}
      </ul>
      {detail.pendingNote ? (
        <p className="m-0 text-[13px] leading-5 text-muted-foreground">{detail.pendingNote}</p>
      ) : null}
    </section>
  );
}
