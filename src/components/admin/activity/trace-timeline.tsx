import type { ReactNode } from "react";

import { StatusDot, type StatusTone } from "@/ui/status";
import type { TraceStepView } from "@/lib/contracts/admin-insights-view";
import { modelDisplayName, shortGenerationId } from "@/lib/labels";
import { Tip } from "@/ui/tip";

const STEP_NAME: Record<string, string> = {
  rewrite: "Rewrite question",
  retrieve: "Search",
  rerank: "Rerank",
  generate: "Write answer",
  "tool call": "Create ticket",
  tool_call: "Create ticket",
  approval: "Approval",
  result: "Result",
};

const RESULT: Record<string, { label: string; tone: StatusTone }> = {
  grounded: { label: "Answered", tone: "success" },
  insufficient_evidence: { label: "No evidence", tone: "faint" },
};

function humanize(text: string): string {
  const spaced = text
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

function plural(n: string, one: string, many: string): string {
  return `${n} ${n === "1" ? one : many}`;
}

function parseDetail(detail: string): [string, string][] {
  if (detail === "-" || detail.trim() === "") return [];
  return detail.split(" · ").map((part): [string, string] => {
    const at = part.indexOf(": ");
    return at < 0 ? [part, ""] : [part.slice(0, at), part.slice(at + 2)];
  });
}

function millis(duration: string): number | null {
  const m = /^(\d+(?:\.\d+)?) ms$/.exec(duration);
  return m ? Number(m[1]) : null;
}

function Chip({ children, mono, title }: { children: ReactNode; mono?: boolean; title?: string }) {
  return (
    <Tip text={title}>
      <span
        className={`inline-flex items-center rounded-full bg-card px-2.5 py-0.5 text-xs leading-4 text-foreground ${mono ? "font-mono" : ""}`}
      >
        {children}
      </span>
    </Tip>
  );
}

function chipText(step: string, key: string, value: string): string {
  switch (`${step}.${key}`) {
    case "rewrite.queryTokens":
      return plural(value, "token", "tokens");
    case "retrieve.mode":
      return value === "hybrid" ? "Hybrid" : value === "keyword_only" ? "Keyword only" : humanize(value);
    case "retrieve.searches":
      return plural(value, "search", "searches");
    case "retrieve.candidates":
      return plural(value, "candidate", "candidates");
    case "retrieve.readable":
      return plural(value, "readable document", "readable documents");
    case "rerank.floor":
      return `Floor ${value}`;
    case "generate.citations":
      return plural(value, "citation", "citations");
    case "generate.toolProposals":
      return plural(value, "ticket proposal", "ticket proposals");
    default:
      return `${humanize(key)} ${value}`.trim();
  }
}

function Chips({ step, detail }: { step: string; detail: string }) {
  const parsed = parseDetail(detail);
  // Rerank reports its leading scores as score1, score2, ...: one chip lists them in rank order.
  const scores = step === "rerank" ? parsed.filter(([k]) => /^score\d+$/.test(k)) : [];
  const entries = scores.length > 0 ? parsed.filter(([k]) => !/^score\d+$/.test(k)) : parsed;
  return (
    <>
      {scores.length > 0 ? (
        <Chip key="scores">
          {scores.length === 1 ? "Top score" : "Top scores"} {scores.map(([, v]) => v).join(" · ")}
        </Chip>
      ) : null}
      {entries.map(([k, v]) => {
        if (step === "result" && k === "answerType") {
          const o = RESULT[v] ?? { label: humanize(v), tone: "faint" as StatusTone };
          return (
            <span className="inline-flex items-center gap-[7px] text-[13px] text-foreground" key={k}>
              <StatusDot tone={o.tone} />
              {o.label}
            </span>
          );
        }
        if (step === "retrieve" && k === "generation") {
          return (
            <Chip key={k} mono title={v}>
              {shortGenerationId(v)}
            </Chip>
          );
        }
        if (step === "generate" && k === "model") {
          // Add new models to MODEL_NAMES in src/lib/labels.ts (modelDisplayName).
          return (
            <Chip key={k} title={v}>
              {modelDisplayName(v)}
            </Chip>
          );
        }
        if (step === "rerank" && /^chunk\d+$/.test(k)) {
          return (
            <Chip key={k} mono title={v}>
              {humanize(k)}
            </Chip>
          );
        }
        return <Chip key={k}>{chipText(step, k, v)}</Chip>;
      })}
    </>
  );
}

/** `total` is the turn latency as shown in the table row. Steps overlap, so durations are never summed. */
export function TraceTimeline({ steps, total }: { steps: TraceStepView[]; total?: string }) {
  const timings = steps.map((s) => millis(s.duration));
  const longest = Math.max(0, ...timings.map((t) => t ?? 0));
  return (
    <ol className="col-span-full m-0 flex list-none flex-col gap-3 p-0">
      {steps.map((s, i) => {
        const ms = timings[i];
        return (
          <li
            className="grid grid-cols-1 items-center gap-x-4 gap-y-1.5 font-sans text-[13px] sm:grid-cols-[132px_minmax(0,1fr)_132px]"
            key={`${s.step}-${i}`}
          >
            <span className="inline-flex items-center gap-2 text-foreground">
              <span aria-hidden className="size-1.5 rounded-full bg-faint" />
              {STEP_NAME[s.step] ?? humanize(s.step)}
            </span>
            <span className="flex flex-wrap items-center gap-1.5">
              <Chips detail={s.detail} step={s.step} />
            </span>
            <span className="flex items-center gap-2 text-xs leading-4 text-foreground-3 sm:justify-end">
              {s.step === "result" ? (
                total && total !== "-" ? <span>{`${total} total`}</span> : null
              ) : ms === null ? null : ms === 0 ? (
                <span className="text-muted-foreground">instant</span>
              ) : (
                <>
                  <span aria-hidden className="h-1 w-12 overflow-hidden rounded-full bg-border">
                    <span
                      className="block h-full rounded-full bg-foreground-3"
                      data-testid={`bar-${s.step}`}
                      style={{ width: `${Math.round((ms / longest) * 100)}%` }}
                    />
                  </span>
                  <span className="font-mono">{`${(ms / 1000).toFixed(1)} s`}</span>
                </>
              )}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
