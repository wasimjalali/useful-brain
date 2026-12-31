/**
 * Live turn events: what a running turn tells the person who asked, in order,
 * through the conversation Durable Object's publish and SSE stream (one channel per turn).
 *
 * The union is closed and host-written. Steps carry integer counts, "sources"
 * carries the titles of documents this turn's search returned, and "paragraph"
 * carries one finished paragraph of the answer, sent only after it passed the
 * checks the stored answer must pass (decision 0015). No variant can hold a
 * draft, the question, tool arguments or a passage. The search runs ACL first,
 * so a title or a cited quote here is always from a document the asker may
 * read; a denied document never reaches an event (AGENTS.md section 6).
 */
import { parseBoundedId } from "./bounded-id";
import { isTurnProgressCount } from "./turn-progress";

/** A pending turn older than this is stuck (its worker died), not running: no page reattaches to it. */
export const RUNNING_TURN_MAX_AGE_MS = 10 * 60 * 1000;
/** The most titles a "sources" event carries, and the longest title kept. */
export const MAX_SOURCE_TITLES = 8;
export const MAX_SOURCE_TITLE_CHARS = 120;
/** The most events one turn may publish. A turn sends about ten, and one for each early paragraph. */
export const MAX_TURN_EVENTS = 64;
/** The most paragraphs shown before the answer is finished, and the longest one: the rest waits for the whole answer. */
export const MAX_EARLY_PARAGRAPHS = 24;
export const MAX_PARAGRAPH_CHARS = 4000;
const MAX_PARAGRAPH_CITATIONS = 99;
const CITATION_LABEL = /^\[\d{1,2}\]$/;

export type TurnEventStep =
  /** The turn holds its conversation's lock. A stored turn names its conversation. */
  | { kind: "started"; conversationId?: string }
  /** The person's own file is being read for this question (decision 0028). Never its name. */
  | { kind: "file" }
  | { kind: "searching"; documents: number }
  | { kind: "sources"; count: number; titles: string[] }
  | { kind: "reading"; passages: number }
  | { kind: "writing" }
  | { kind: "checking" }
  /** Paragraph `index` (from 0) of the answer, exactly as it will be stored: its text and its citation labels. */
  | { kind: "paragraph"; index: number; text: string; citations: string[] }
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
    case "paragraph": {
      const { index, text, citations } = step;
      if (!hasOnly(step, ["kind", "index", "text", "citations"])) return null;
      if (typeof index !== "number" || !Number.isInteger(index) || index < 0 || index >= MAX_EARLY_PARAGRAPHS) return null;
      if (typeof text !== "string" || !text.trim() || text.length > MAX_PARAGRAPH_CHARS) return null;
      if (!Array.isArray(citations) || citations.length === 0 || citations.length > MAX_PARAGRAPH_CITATIONS) return null;
      if (!citations.every((label) => typeof label === "string" && CITATION_LABEL.test(label))) return null;
      return { kind: "paragraph", index, text, citations: [...citations] as string[] };
    }
    case "file":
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
