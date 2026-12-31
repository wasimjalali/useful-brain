import {
  isTerminalTurnEvent,
  type TurnEvent,
  type TurnEventKind,
} from "@/lib/cf/turn-events";
import { isTurnProgressCount, normalizeTurnStage } from "@/lib/cf/turn-progress";

import { plural } from "./answer/format";

/** A paragraph of the answer shown before the rest is finished, exactly as it will be stored. */
export type LiveParagraph = { text: string; citations: string[] };

/** The live steps a running turn has shown, folded from its events (or, as the fallback, its polled stage). */
export type LiveTurn = {
  /** The newest step: what the status line says. */
  step: Exclude<TurnEventKind, "paragraph" | "done" | "failed" | "cancelled"> | null;
  documents: number | null;
  sources: { count: number; titles: string[] } | null;
  passages: number | null;
  /** The answer's first paragraphs, once they passed its checks. The finished answer starts with exactly these. */
  paragraphs: LiveParagraph[];
  /** How the turn ended, once it has. */
  end: "done" | "failed" | "cancelled" | null;
  /** The newest seq folded in; older or repeated events change nothing. */
  seq: number;
};

export const EMPTY_LIVE_TURN: LiveTurn = {
  step: null,
  documents: null,
  sources: null,
  passages: null,
  paragraphs: [],
  end: null,
  seq: 0,
};

/** Two "label: value" cells side by side. Only holds a paragraph back, so shape is enough. */
const ROW_SHAPED = /: [^;\n]*; [^:;\n]+: /;

/** Folds one event in. Events arrive in seq order; a repeat (a reconnect's replay) is ignored. */
export function applyTurnEvent(live: LiveTurn, event: TurnEvent): LiveTurn {
  if (event.seq <= live.seq || live.end) {
    return live;
  }
  const next: LiveTurn = { ...live, seq: event.seq };
  if (isTerminalTurnEvent(event)) {
    return { ...next, end: event.kind as LiveTurn["end"] };
  }
  switch (event.kind) {
    case "searching":
      return { ...next, step: "searching", documents: event.documents };
    case "sources":
      return { ...next, step: "sources", sources: { count: event.count, titles: event.titles } };
    case "reading":
      return { ...next, step: "reading", passages: event.passages };
    case "paragraph":
      // One that was lost on the way leaves a gap: what follows waits for the whole answer. So does a spreadsheet row,
      // which takes its labels and values from the passage that only the whole answer brings (record-rows.ts).
      return event.index === live.paragraphs.length && !ROW_SHAPED.test(event.text)
        ? { ...next, paragraphs: [...live.paragraphs, { text: event.text, citations: event.citations }] }
        : next;
    default:
      return { ...next, step: event.kind as LiveTurn["step"] };
  }
}

/**
 * Folds the polled progress in (the fallback when the event stream can't be
 * read): searching, reading, writing, done or failed. The poll carries no seq,
 * so it moves the line only forward. Anything else is not progress.
 */
export function applyPolledProgress(live: LiveTurn, body: unknown): LiveTurn {
  if (!body || typeof body !== "object" || live.end) {
    return live;
  }
  const record = body as Record<string, unknown>;
  if (record.stage === "done") return { ...live, end: "done" };
  if (record.stage === "failed") {
    return { ...live, end: record.errorCode === "CANCELLED" ? "cancelled" : "failed" };
  }
  const stage = normalizeTurnStage(record.stage);
  const order: Array<LiveTurn["step"]> = [null, "started", "file", "searching", "sources", "reading", "writing", "checking"];
  const ahead = (step: LiveTurn["step"]) => order.indexOf(step) >= order.indexOf(live.step);
  if (stage === "searching" && isTurnProgressCount(record.readableDocuments) && ahead("searching")) {
    return { ...live, step: "searching", documents: record.readableDocuments };
  }
  if (stage === "reading" && isTurnProgressCount(record.passages) && ahead("reading")) {
    return { ...live, step: "reading", passages: record.passages };
  }
  if (stage === "writing" && ahead("writing")) {
    return {
      ...live,
      step: "writing",
      passages: isTurnProgressCount(record.passages) ? record.passages : live.passages,
    };
  }
  return live;
}

/**
 * The status line's words: the newest step the run sent, never a placeholder
 * of ours. Nothing before the first step (the server hasn't taken the send
 * yet) and nothing once the turn has ended (its answer takes the line's place).
 */
export function statusWords(live: LiveTurn | null): string | null {
  if (!live || live.end || !live.step) {
    return null;
  }
  switch (live.step) {
    case "started":
      return "Starting";
    case "file":
      return "Reading your file";
    case "searching":
      return `Searching ${plural(live.documents ?? 0, "document", "documents")}`;
    case "sources":
      return live.sources && live.sources.count > 0
        ? `Found ${plural(live.sources.count, "source", "sources")}`
        : "No sources found";
    case "reading":
      return `Reading ${plural(live.passages ?? 0, "passage", "passages")}`;
    case "writing":
      return "Writing";
    case "checking":
      return "Checking citations";
  }
}
