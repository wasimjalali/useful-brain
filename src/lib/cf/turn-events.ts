/**
 * Live turn events: what a running turn tells the person who asked, in order,
 * through the conversation Durable Object's publish and SSE stream (one channel per turn).
 *
 * The union is closed and host-written. No variant can hold model text, the
 * question, tool arguments or passage text: steps carry integer counts, and
 * "sources" carries the titles of documents this turn's search returned. The
 * search runs ACL first, so a title here is always one the asker may read; a
 * denied document never reaches an event (AGENTS.md section 6).
 */
import { parseBoundedId } from "./bounded-id";
import { isTurnProgressCount } from "./turn-progress";

/** The most titles a "sources" event carries, and the longest title kept. */
export const MAX_SOURCE_TITLES = 8;
export const MAX_SOURCE_TITLE_CHARS = 120;
/** The most events one turn may publish. A turn sends about ten. */
export const MAX_TURN_EVENTS = 64;

export type TurnEventStep =
  /** The turn holds its conversation's lock. A stored turn names its conversation. */
  | { kind: "started"; conversationId?: string }
  | { kind: "searching"; documents: number }
  | { kind: "sources"; count: number; titles: string[] }
  | { kind: "reading"; passages: number }
  | { kind: "writing" }
  | { kind: "checking" }
  | { kind: "done" }
  | { kind: "failed" }
  | { kind: "cancelled" };

export type TurnEventKind = TurnEventStep["kind"];

/** A published step: `seq` counts from 1 per turn, `at` is the channel's clock (ms). */
export type TurnEvent = TurnEventStep & { seq: number; at: number };

const TERMINAL: ReadonlySet<TurnEventKind> = new Set(["done", "failed", "cancelled"]);

export function isTerminalTurnEvent(step: { kind: TurnEventKind }): boolean {
  return TERMINAL.has(step.kind);
}

/** The channel of one turn: only its asker can name it, so no row lookup is needed to authorize it. */
export function turnChannelName(principalId: string, requestId: string): string {
  return `turn:${principalId}:${requestId}`;
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function hasOnly(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).every((key) => keys.includes(key));
}

/** A title as shown: control characters become spaces, runs collapse, long ones end in an ellipsis. */
export function sourceTitle(value: string): string {
  const clean = value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  return clean.length > MAX_SOURCE_TITLE_CHARS ? `${clean.slice(0, MAX_SOURCE_TITLE_CHARS - 1)}…` : clean;
}

/**
 * Reads one step, or null for anything outside the closed union: an unknown
 * kind, an extra field, a count that isn't a bounded integer, or titles that
 * aren't short clean strings. Never repairs a value.
 */
export function parseTurnEventStep(value: unknown): TurnEventStep | null {
  const step = record(value);
  if (!step || typeof step.kind !== "string") {
    return null;
  }
  switch (step.kind) {
    case "started": {
      if (!hasOnly(step, ["kind", "conversationId"])) return null;
      if (step.conversationId === undefined) return { kind: "started" };
      try {
        const conversationId = parseBoundedId(step.conversationId, "conversation id");
        return conversationId === step.conversationId ? { kind: "started", conversationId } : null;
      } catch {
        return null;
      }
    }
    case "searching":
      return hasOnly(step, ["kind", "documents"]) && isTurnProgressCount(step.documents)
        ? { kind: "searching", documents: step.documents }
        : null;
    case "reading":
      return hasOnly(step, ["kind", "passages"]) && isTurnProgressCount(step.passages)
        ? { kind: "reading", passages: step.passages }
        : null;
    case "sources": {
      if (!hasOnly(step, ["kind", "count", "titles"]) || !isTurnProgressCount(step.count)) return null;
      const titles = step.titles;
      if (!Array.isArray(titles) || titles.length > MAX_SOURCE_TITLES || titles.length > step.count) return null;
      if (!titles.every((title) => typeof title === "string" && title.length > 0 && sourceTitle(title) === title)) {
        return null;
      }
      return { kind: "sources", count: step.count, titles: [...titles] as string[] };
    }
    case "writing":
    case "checking":
    case "done":
    case "failed":
    case "cancelled":
      return hasOnly(step, ["kind"]) ? { kind: step.kind } : null;
    default:
      return null;
  }
}

/** Reads a published event (a step plus its positive `seq` and `at`), or null. */
export function parseTurnEvent(value: unknown): TurnEvent | null {
  const event = record(value);
  if (!event) return null;
  const { seq, at, ...rest } = event;
  if (typeof seq !== "number" || !Number.isInteger(seq) || seq < 1 || seq > MAX_TURN_EVENTS) return null;
  if (typeof at !== "number" || !Number.isInteger(at) || at < 0) return null;
  const step = parseTurnEventStep(rest);
  return step ? { ...step, seq, at } : null;
}
