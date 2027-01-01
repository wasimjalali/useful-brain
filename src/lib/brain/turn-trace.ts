import type { TurnStepDetail } from "../contracts/admin-metrics";
import type { RetrievalTrace } from "../retrieve/types";
import type { TurnStepInput } from "../store/turn-steps";
import type { TurnReason } from "../turn-reasons";

const KEY_PATTERN = /^[a-z][A-Za-z0-9_]{0,31}$/;
const TEXT_VALUE_PATTERN = /^[A-Za-z0-9@:._/-]{1,64}$/;
const MAX_KEYS = 12;
const TOP_SCORES = 3;

export type SearchRecord = {
  query: string;
  startedAt: number;
  endedAt: number;
  hits: number;
  trace: RetrievalTrace;
};

export type TurnTraceInput = {
  generationId: string | null;
  /** How many shared documents the asker can read: an admin reads it, so their private ones aren't in it. */
  sharedDocuments: number | null;
  searches: SearchRecord[];
  relevanceFloor: number;
  model: string;
  /** The providers that ran the model for this answer. */
  providers: Iterable<string>;
  citationCount: number;
  toolProposals: string[];
  /** The question came with a file of the person's own. All an admin learns of it. */
  usedFile?: boolean;
  /** The asker's question, used only to decide whether a search query was rewritten. */
  question: string;
  approvalState: "pending" | null;
  answerType: string;
  generateMs: number;
  /** Why it was refused, and whether the search limit was reached (`turn-reasons.ts`). */
  reason?: TurnReason;
  capped?: boolean;
};

/**
 * Keeps only values turn_steps accepts (ids, counts, scores, model names), so a
 * value outside the pattern drops one field instead of failing the whole trace.
 */
function safeStepDetail(detail: Record<string, unknown>): TurnStepDetail {
  const safe: TurnStepDetail = {};
  for (const [key, value] of Object.entries(detail)) {
    if (Object.keys(safe).length >= MAX_KEYS) {
      break;
    }
    if (!KEY_PATTERN.test(key)) {
      continue;
    }
    if (value === null || typeof value === "boolean") {
      safe[key] = value;
    } else if (typeof value === "number" && Number.isFinite(value)) {
      safe[key] = value;
    } else if (typeof value === "string" && TEXT_VALUE_PATTERN.test(value)) {
      safe[key] = value;
    }
  }
  return safe;
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** Word count of a query (stored as queryTokens; the trace shows it as words). A count only, never the text. */
function queryWordCount(query: string): number {
  return query.split(/\s+/u).filter(Boolean).length;
}

/** Time with at least one search running: overlapping searches count once, the model's time between rounds not at all. */
function searchingMs(searches: SearchRecord[]): number {
  let total = 0;
  let coveredTo = -Infinity;
  for (const { startedAt, endedAt } of [...searches].sort((a, b) => a.startedAt - b.startedAt)) {
    total += Math.max(0, endedAt - Math.max(startedAt, coveredTo));
    coveredTo = Math.max(coveredTo, endedAt);
  }
  return total;
}

/** "DeepInfra", or "DeepInfra/Together" when one stood in for the other. A name's spaces aren't allowed in a step. */
function providerDetail(providers: Iterable<string>): { provider?: string } {
  const names = [...providers].map((name) => name.replace(/\s+/gu, "-"));
  return names.length > 0 ? { provider: names.join("/") } : {};
}

export function buildTurnSteps(input: TurnTraceInput): TurnStepInput[] {
  const steps: TurnStepInput[] = [];
  const first = input.searches[0];

  if (first && first.query.trim() !== input.question.trim()) {
    steps.push({ step: "rewrite", detail: safeStepDetail({ queryTokens: queryWordCount(first.query) }) });
  }

  if (first) {
    const degraded = input.searches.some((search) => search.trace.vectorChannelError);
    steps.push({
      step: "retrieve",
      detail: safeStepDetail({
        mode: degraded ? "keyword_only" : "hybrid",
        generation: input.generationId,
        shared: input.sharedDocuments,
        candidates: first.trace.candidateCount ?? first.hits,
        searches: input.searches.length,
      }),
      durationMs: Math.round(searchingMs(input.searches)),
    });
    // Scores alone. A passage's id holds its document and section, and leaving out only a private one's would tell.
    const top: Record<string, unknown> = { floor: input.relevanceFloor };
    first.trace.finalChunkIds.slice(0, TOP_SCORES).forEach((chunkId, index) => {
      const score = first.trace.rerankScores[chunkId];
      if (typeof score === "number") {
        top[`score${index + 1}`] = round(score);
      }
    });
    steps.push({ step: "rerank", detail: safeStepDetail(top) });
  }

  steps.push({
    step: "generate",
    detail: safeStepDetail({
      model: input.model,
      ...providerDetail(input.providers),
      citations: input.citationCount,
      toolProposals: input.toolProposals.length,
      ...(input.usedFile ? { ownFile: true } : {}),
    }),
    durationMs: Math.max(0, Math.round(input.generateMs)),
  });

  for (const tool of input.toolProposals) {
    steps.push({ step: "tool_call", detail: safeStepDetail({ tool }) });
  }
  if (input.approvalState) {
    steps.push({ step: "approval", detail: safeStepDetail({ state: input.approvalState }) });
  }
  steps.push(resultStep(input.answerType, input.reason, input.capped));
  return steps;
}

/** The last step of a turn, and the only one of a turn that failed. */
export function resultStep(answerType: string, reason?: TurnReason, capped?: boolean): TurnStepInput {
  return {
    step: "result",
    detail: safeStepDetail({ answerType, ...(reason ? { reason } : {}), ...(capped ? { capped } : {}) }),
  };
}

/**
 * The trace with its approval step showing the approval's current status. The
 * step is written as pending when the answer proposes an action; the decision
 * (approved, rejected or expired) lands later on the approvals row, which wins.
 */
export function withApprovalStatus<T extends { step: string; detail: Record<string, unknown> }>(
  steps: T[],
  status: "pending" | "approved" | "rejected" | "expired" | null,
): T[] {
  if (!status) {
    return steps;
  }
  return steps.map((item) => (item.step === "approval" ? { ...item, detail: { ...item.detail, state: status } } : item));
}
