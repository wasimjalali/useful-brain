import type { ReactNode } from "react";

import {
  ClipboardCheckIcon,
  LayersIcon,
  MessageSquareIcon,
  SearchIcon,
  SquarePenIcon,
  TicketIcon,
} from "@/components/icons";
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@/components/ui/trace";
import { cn } from "@/lib/utils";
import { StatusDot, type StatusTone } from "@/ui/status";
import type { TraceStepView } from "@/lib/contracts/admin-insights-view";
import { SEARCH_CAPPED_WORDS, TURN_REASONS, type TurnReason } from "@/lib/turn-reasons";
import { modelDisplayName, shortGenerationId } from "@/lib/labels";
import { Tip } from "@/ui/tip";

const STEP_NAME: Record<string, string> = {
  rewrite: "Rewrite question",
  retrieve: "Search",
  rerank: "Rerank",
  generate: "Write answer",
  "tool call": "Proposal",
  tool_call: "Proposal",
  approval: "Approval",
  result: "Result",
};

const STEP_ICON: Record<string, ReactNode> = {
  rewrite: <SquarePenIcon />,
  retrieve: <SearchIcon />,
  rerank: <LayersIcon />,
  generate: <MessageSquareIcon />,
  "tool call": <TicketIcon />,
  tool_call: <TicketIcon />,
  approval: <ClipboardCheckIcon />,
};

/** Steps that happen inside the answer step, so they nest under it. */
const NESTED = new Set(["tool call", "tool_call", "approval"]);

/** The detail each step leads with, beside its name. The rest opens below. */
const HEADLINE: Record<string, string> = {
  rewrite: "queryTokens",
  retrieve: "candidates",
  generate: "citations",
  "tool call": "tool",
  tool_call: "tool",
  approval: "state",
  result: "answerType",
};

const RESULT: Record<string, { label: string; tone: StatusTone }> = {
  grounded: { label: "Answered", tone: "success" },
  insufficient_evidence: { label: "No evidence", tone: "faint" },
  invalid_citation: { label: "Invalid citation", tone: "warning" },
  must_retrieve: { label: "Needed a search", tone: "warning" },
  unavailable: { label: "Unavailable", tone: "danger" },
};

/** The approval's current status, read from the approvals record when the trace loads. */
const APPROVAL: Record<string, string> = {
  pending: "Waiting for approval",
  approved: "Approved",
  rejected: "Denied",
  expired: "Expired",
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

/** A chip with more to say than it shows is a button, so Tab reaches it and its hint is read out. */
function Chip({ children, mono, title }: { children: ReactNode; mono?: boolean; title?: string }) {
  const As = title ? "button" : "span";
  return (
    <Tip text={title}>
      <As
        className={cn("inline-flex items-center rounded-full bg-card px-2.5 py-0.5 text-xs leading-4 text-foreground", mono && "font-mono", title && "ub-ring cursor-default")}
        type={title ? "button" : undefined}
      >
        {children}
      </As>
    </Tip>
  );
}

function detailText(step: string, key: string, value: string): string {
  switch (`${step}.${key}`) {
    // A word count of the rewritten search query, not model tokens.
    case "rewrite.queryTokens":
      return plural(value, "word in the search", "words in the search");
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
    case "generate.ownFile":
      return "Also read a file of the person's own";
    case "generate.toolProposals":
      return plural(value, "ticket proposal", "ticket proposals");
    case "approval.state":
      return APPROVAL[value] ?? humanize(value);
    case "tool call.tool":
    case "tool_call.tool":
      return humanize(value);
    default:
      return `${humanize(key)} ${value}`.trim();
  }
}

const WHY_KEYS = new Set(["reason", "capped"]);

/** Why the turn was refused or failed, in plain words. A trace from before reasons were stored has none. */
function why({ step, detail }: TraceStepView): string | null {
  if (step !== "result") return null;
  const parsed = new Map(parseDetail(detail));
  const reason = parsed.get("reason");
  const words = [
    reason === undefined ? null : (TURN_REASONS[reason as TurnReason] ?? humanize(reason)),
    parsed.get("capped") === "true" ? SEARCH_CAPPED_WORDS : null,
  ].filter(Boolean);
  return words.length > 0 ? words.join(" ") : null;
}

/** A step's details: its headline for the line, and chips for everything else. */
function splitDetail(
  step: string,
  detail: string,
): { headline: ReactNode; chips: ReactNode[]; icon?: ReactNode } {
  const parsed = parseDetail(detail);
  // Rerank reports its leading scores as score1, score2, ...: the headline lists them in rank order.
  if (step === "rerank") {
    const scores = parsed.filter(([k]) => /^score\d+$/.test(k)).map(([, v]) => v);
    const rest = parsed.filter(([k]) => !/^score\d+$/.test(k));
    return {
      headline: scores.length === 0 ? null : `${scores.length === 1 ? "Top score" : "Top scores"} ${scores.join(" · ")}`,
      chips: rest.map(([k, v]) => chip(step, k, v)),
    };
  }
  const lead = parsed.find(([k]) => k === HEADLINE[step]);
  let headline: ReactNode = lead ? detailText(step, lead[0], lead[1]) : null;
  let icon: ReactNode;
  if (step === "result" && lead) {
    // The outcome's dot stands in for the step icon.
    const o = RESULT[lead[1]] ?? { label: humanize(lead[1]), tone: "faint" as StatusTone };
    headline = <span className="text-foreground">{o.label}</span>;
    icon = <StatusDot tone={o.tone} />;
  }
  const chips = parsed.filter((entry) => entry !== lead && !(step === "result" && WHY_KEYS.has(entry[0])));
  return { headline, icon, chips: chips.map(([k, v]) => chip(step, k, v)) };
}

function chip(step: string, k: string, v: string): ReactNode {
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
  return <Chip key={k}>{detailText(step, k, v)}</Chip>;
}

function timing(step: TraceStepView, total?: string): string | null {
  if (step.step === "result") return total && total !== "-" ? `${total} total` : null;
  const ms = millis(step.duration);
  if (ms === null) return null;
  return ms === 0 ? "instant" : `${(ms / 1000).toFixed(1)} s`;
}

type Node = { step: TraceStepView; nested: TraceStepView[] };

function nest(steps: TraceStepView[]): Node[] {
  const nodes: Node[] = [];
  for (const step of steps) {
    const parent = nodes.at(-1);
    if (NESTED.has(step.step) && parent?.step.step === "generate") {
      parent.nested.push(step);
    } else {
      nodes.push({ step, nested: [] });
    }
  }
  return nodes;
}

function Line({ step, total }: { step: TraceStepView; total?: string }) {
  const { headline, icon } = splitDetail(step.step, step.detail);
  const time = timing(step, total);
  return (
    <TraceLine className="gap-2 text-[13px] leading-5">
      <TraceIcon className="text-foreground-3 [&_svg]:size-3.5">
        {icon ?? STEP_ICON[step.step] ?? <span className="size-1.5 rounded-full bg-faint" />}
      </TraceIcon>
      <TraceTitle className="font-medium text-foreground">{STEP_NAME[step.step] ?? humanize(step.step)}</TraceTitle>
      {headline ? <span className="min-w-0 truncate text-foreground-3">{headline}</span> : null}
      {time ? <TraceDescription className="font-mono text-xs leading-4">{time}</TraceDescription> : null}
    </TraceLine>
  );
}

function Step({ node, total }: { node: Node; total?: string }) {
  const { chips } = splitDetail(node.step.step, node.step.detail);
  const reason = why(node.step);
  if (chips.length === 0 && node.nested.length === 0) {
    return (
      <div role="listitem">
        <Line step={node.step} total={total} />
        {reason ? <p className="pl-6 text-[13px] leading-5 text-foreground-3">{reason}</p> : null}
      </div>
    );
  }
  return (
    <TraceCollapsible defaultOpen={node.nested.length > 0} role="listitem">
      <TraceCollapsibleTrigger className="ub-ring">
        <Line step={node.step} total={total} />
      </TraceCollapsibleTrigger>
      <TraceCollapsibleContent className="flex flex-col gap-2.5">
        {chips.length > 0 ? <span className="flex flex-wrap items-center gap-1.5">{chips}</span> : null}
        {node.nested.length > 0 ? (
          <Trace className="gap-2.5" role="list">
            {node.nested.map((step, i) => (
              <Step key={`${step.step}-${i}`} node={{ step, nested: [] }} />
            ))}
          </Trace>
        ) : null}
      </TraceCollapsibleContent>
    </TraceCollapsible>
  );
}

/**
 * A question's steps on the base Trace: each step's name, its headline detail and its time on one line, and its
 * other details one click below (TraceCollapsible). Ticket and approval steps nest under Write answer, which opens
 * when it has them. `total` is the turn latency as shown in the table row. Steps overlap, so times are never summed.
 */
export function TraceTimeline({ steps, total }: { steps: TraceStepView[]; total?: string }) {
  return (
    <Trace className="col-span-full gap-2.5" role="list">
      {nest(steps).map((node, i) => (
        <Step key={`${node.step.step}-${i}`} node={node} total={total} />
      ))}
    </Trace>
  );
}
