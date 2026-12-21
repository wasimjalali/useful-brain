import {
  createAssistantMessageEventStream,
  type AssistantMessage,
  type AssistantMessageEventStream,
  type Model,
} from "@earendil-works/pi-ai";

import { hasMarkdownTable, type GroundedAnswerParagraph } from "../answer/contract";
import { MAX_EARLY_PARAGRAPHS, MAX_PARAGRAPH_CHARS } from "../cf/turn-events";
import { StartupConfigError } from "../cf/startup";
import { zeroUsage } from "../models/workers-ai-chat";
import { SEARCH_KNOWLEDGE_TOOL, sentenceSignalsInsufficientEvidence } from "./host-grounding";

/**
 * Whether the asker sees a paragraph as soon as it passes the answer's checks (Brain's EARLY_PARAGRAPHS var), or the
 * whole answer at the end. Decision 0015.
 */
export const EARLY_PARAGRAPHS_MODES = ["off", "on"] as const;
export type EarlyParagraphsMode = (typeof EARLY_PARAGRAPHS_MODES)[number];

/** An unset EARLY_PARAGRAPHS. */
export const DEFAULT_EARLY_PARAGRAPHS: EarlyParagraphsMode = "off";

export class EarlyParagraphsConfigError extends StartupConfigError {
  readonly code = "EARLY_PARAGRAPHS_MISCONFIGURED";

  constructor(message: string) {
    super(`EARLY_PARAGRAPHS_MISCONFIGURED: ${message}`);
    this.name = "EarlyParagraphsConfigError";
  }
}

/** Reads EARLY_PARAGRAPHS from Brain's env, failing loud on an unknown value. It was measured on Workers AI only. */
export function resolveEarlyParagraphs(env: { EARLY_PARAGRAPHS?: string; CHAT_BACKEND?: string }): EarlyParagraphsMode {
  const raw = env.EARLY_PARAGRAPHS ?? DEFAULT_EARLY_PARAGRAPHS;
  if (!(EARLY_PARAGRAPHS_MODES as readonly string[]).includes(raw)) {
    throw new EarlyParagraphsConfigError(`EARLY_PARAGRAPHS must be one of ${EARLY_PARAGRAPHS_MODES.join(", ")}`);
  }
  if (raw === "on" && env.CHAT_BACKEND === "vertex-gateway") {
    throw new EarlyParagraphsConfigError("EARLY_PARAGRAPHS=on runs only on Workers AI; set EARLY_PARAGRAPHS=off");
  }
  return raw as EarlyParagraphsMode;
}

/** Whether a live event may carry this paragraph. */
function fits(text: string, index: number): boolean {
  return index < MAX_EARLY_PARAGRAPHS && text.length <= MAX_PARAGRAPH_CHARS;
}

/** The answer paragraphs a piece of prose makes when it passes the finished answer's checks as it stands, else null. */
export type ProseCheck = (prose: string) => GroundedAnswerParagraph[] | null;

/**
 * The paragraphs of one turn's answer that were shown before the answer was finished. What is released is final: the
 * finished answer starts with exactly these paragraphs (`assertKept`), so a paragraph is released only once nothing
 * later can change it:
 *
 * - The model has written past it, and everything so far passes the checks the finished answer must pass.
 * - It doesn't hold a table (a later table under the same header would join it) and doesn't read as a refusal. Either
 *   one ends early release for the draft.
 * - The run makes no search after it: a message that released a paragraph loses its search calls, since a later search
 *   could fail the turn or bring evidence that changes a paragraph's citations.
 */
export class EarlyParagraphs {
  /** The released paragraphs, as the finished answer stores them. */
  readonly released: GroundedAnswerParagraph[] = [];
  /** The model's own prose behind them. */
  prose = "";
  private closed = false;
  /** Where the last blank line looked at starts, so each paragraph is checked once. */
  private checkedTo = 0;

  constructor(private readonly publish: (paragraph: GroundedAnswerParagraph, index: number) => void) {}

  /**
   * Passes a model message through, releasing its paragraphs as they are written. `check` is null when this call may
   * release nothing. Whatever throws on the way (a check, the send, the model's own stream) ends the message as an
   * error, so the turn fails instead of waiting on it: the checks answer a bad draft with null and never by throwing.
   */
  watch(
    inner: AssistantMessageEventStream,
    check: ProseCheck | null,
    signal: AbortSignal | undefined,
    model: Model<string>,
  ): AssistantMessageEventStream {
    const outer = createAssistantMessageEventStream();
    this.pass(inner, outer, check, signal).catch((error: unknown) => {
      // The name only: a message can quote the answer.
      const name = error instanceof Error ? error.name : "unknown";
      console.error(`early_paragraphs_failed ${name}`);
      const reason = signal?.aborted ? ("aborted" as const) : ("error" as const);
      const failed: AssistantMessage = {
        role: "assistant",
        content: [],
        api: model.api,
        provider: model.provider,
        model: model.id,
        usage: zeroUsage(),
        stopReason: reason,
        errorMessage: `early paragraphs failed: ${name}`,
        timestamp: Date.now(),
      };
      outer.push({ type: "error", reason, error: failed });
      outer.end(failed);
    });
    return outer;
  }

  private async pass(
    inner: AssistantMessageEventStream,
    outer: AssistantMessageEventStream,
    check: ProseCheck | null,
    signal: AbortSignal | undefined,
  ): Promise<void> {
    // Each model message is a draft of its own; what one released still ends early release for good.
    this.checkedTo = 0;
    this.closed = this.released.length > 0;
    let text = "";
    for await (const event of inner) {
      if (event.type === "text_start" || event.type === "text_end") continue;
      if (event.type === "text_delta") {
        text += event.delta;
        if (check && !signal?.aborted) this.offerDraft(text, check);
        continue;
      }
      if (event.type === "done") {
        const message = this.withoutSearches(event.message);
        this.closed ||= this.released.length > 0;
        outer.push({ type: "done", reason: message.stopReason === event.message.stopReason ? event.reason : "stop", message });
        outer.end(message);
        return;
      }
      outer.push(event);
      if (event.type === "error") {
        outer.end(event.error);
        return;
      }
    }
    throw new Error("the model stream ended without a message");
  }

  /** Releases what a draft still being written has finished: every paragraph with a blank line after it. */
  private offerDraft(text: string, check: ProseCheck): void {
    const breaks = [...text.matchAll(/\n\s*\n/gu)];
    const end = breaks.at(-1)?.index ?? 0;
    if (this.closed || end <= this.checkedTo) return;
    this.checkedTo = end;
    const prose = text.slice(0, end);
    if (prose.includes("|") || sentenceSignalsInsufficientEvidence(prose)) {
      this.closed = true;
      return;
    }
    const paragraphs = check(prose);
    if (paragraphs && this.release(paragraphs)) {
      this.prose = prose;
    }
  }

  /**
   * Releases a finished, checked answer. With `mayGrow` (the coverage pass may still add paragraphs) it stops at the
   * first table, which an added row could join.
   */
  releaseFinished(paragraphs: GroundedAnswerParagraph[], mayGrow: boolean): void {
    // Rows without a header are given one when the answer is shown, from evidence the live view doesn't have.
    const stop = paragraphs.findIndex(
      ({ text }, index) => !fits(text, index) || (text.includes("|") && (mayGrow || !hasMarkdownTable(text))),
    );
    this.release(stop < 0 ? paragraphs : paragraphs.slice(0, stop));
  }

  private release(paragraphs: GroundedAnswerParagraph[]): boolean {
    if (!this.keptBy(paragraphs) || !paragraphs.every(({ text }, index) => fits(text, index))) return false;
    for (const paragraph of paragraphs.slice(this.released.length)) {
      this.publish(paragraph, this.released.length);
      this.released.push(paragraph);
    }
    return true;
  }

  private keptBy(paragraphs: GroundedAnswerParagraph[]): boolean {
    return this.released.every((shown, index) => {
      const stored = paragraphs[index];
      return stored?.text === shown.text && stored.citations.join() === shown.citations.join();
    });
  }

  /** Fails the turn when its answer doesn't start with what was shown: a bug, and better loud than a changed answer. */
  assertKept(paragraphs: GroundedAnswerParagraph[]): void {
    if (!this.keptBy(paragraphs)) {
      throw new Error("the finished answer changed a paragraph that was already shown");
    }
  }

  private withoutSearches(message: AssistantMessage): AssistantMessage {
    if (this.released.length === 0) return message;
    const content = message.content.filter((part) => part.type !== "toolCall" || part.name !== SEARCH_KNOWLEDGE_TOOL);
    return {
      ...message,
      content,
      stopReason: content.some((part) => part.type === "toolCall") ? message.stopReason : "stop",
    };
  }
}
