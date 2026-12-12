import {
  isTerminalTurnEvent,
  MAX_SOURCE_TITLES,
  sourceTitle,
  type TurnEventStep,
} from "../cf/turn-events";
import type { SearchHit } from "../retrieve/types";

/** The turn's channel on the conversation Durable Object (`ConversationRunLock.publish`). */
export type TurnChannel = { publish(step: TurnEventStep): Promise<unknown> };

/** Catalog titles by document id, for ids the asker may already read. */
export type TitleLookup = (documentIds: readonly string[]) => Promise<Map<string, string>>;

export type TurnEmitter = {
  /** Queues a step. Never throws and never waits: the turn doesn't slow down for its audience. */
  emit(step: TurnEventStep): void;
  /** Adds one search's hits to the sources found so far, and says so when a new document joined. */
  noteSearch(hits: readonly SearchHit[]): void;
  /** Resolves once every queued step was sent (or failed to send). */
  flush(): Promise<void>;
};

/**
 * Live steps of one turn, sent in order, one at a time, best-effort: a failed
 * send or title lookup is logged once and never fails the turn. Writing and
 * Checking repeat at each model call, so a repeat of the last step is
 * dropped. Nothing is sent after a terminal step.
 *
 * Source titles are looked up only for the documents of the turn's own search
 * hits. Search authorizes before fusion, rerank and context, so every hit is
 * a document the asker may read. The lookup runs on the send queue, never on
 * the turn's path.
 */
export function createTurnEmitter(channel: TurnChannel | undefined, lookupTitles?: TitleLookup): TurnEmitter {
  let chain: Promise<void> = Promise.resolve();
  let last: TurnEventStep["kind"] | null = null;
  let ended = false;
  let failed = false;
  /** Every document found so far, in the order found, and the titles resolved for them. */
  const found: string[] = [];
  const fallbackTitles = new Map<string, string>();
  const titles = new Map<string, string>();
  let sourcesSent = false;

  function logFailure() {
    if (!failed) {
      failed = true;
      console.error("turn_event_publish_failed");
    }
  }

  function enqueue(task: () => Promise<TurnEventStep | null>): void {
    chain = chain.then(async () => {
      try {
        const step = await task();
        if (step) {
          await channel!.publish(step);
        }
      } catch {
        logFailure();
      }
    });
  }

  function accept(step: TurnEventStep): boolean {
    if (!channel || ended) return false;
    if (last === step.kind && (step.kind === "writing" || step.kind === "checking")) return false;
    last = step.kind;
    ended = isTerminalTurnEvent(step);
    return true;
  }

  return {
    emit(step) {
      if (accept(step)) {
        enqueue(async () => step);
      }
    },
    noteSearch(hits) {
      if (!channel || ended) return;
      const added: string[] = [];
      for (const hit of hits) {
        const id = hit.citation.documentId;
        if (!fallbackTitles.has(id)) {
          fallbackTitles.set(id, sourceTitle(hit.citation.sourceName) || sourceTitle(id));
          found.push(id);
          added.push(id);
        }
      }
      if (added.length === 0 && sourcesSent) return;
      sourcesSent = true;
      const count = found.length;
      const shown = found.slice(0, MAX_SOURCE_TITLES);
      if (!accept({ kind: "sources", count, titles: [] })) return;
      enqueue(async () => {
        const missing = shown.filter((id) => !titles.has(id));
        if (lookupTitles && missing.length > 0) {
          try {
            for (const [id, title] of await lookupTitles(missing)) {
              const clean = sourceTitle(title);
              if (clean) titles.set(id, clean);
            }
          } catch {
            logFailure();
          }
        }
        const named = shown.map((id) => titles.get(id) ?? fallbackTitles.get(id)!);
        return { kind: "sources", count, titles: [...new Set(named)] };
      });
    },
    flush: () => chain,
  };
}
