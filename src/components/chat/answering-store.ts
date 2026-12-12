"use client";

import { useSyncExternalStore } from "react";

import { isTerminalTurnEvent } from "@/lib/cf/turn-events";

import { applyPolledProgress, EMPTY_LIVE_TURN } from "./live-turn";
import { followTurn, pollTurn } from "./turn-feed";

/**
 * Chats still answering in this tab, for the rail's dot: conversation id to
 * the request id of its running turn. A chat is marked when its turn starts
 * and cleared when that same turn ends, wherever the person is by then.
 */
const answering = new Map<string, string>();
let snapshot: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();
/** Background followers of turns whose chat was left while answering. */
const watching = new Map<string, () => void>();

function publish() {
  snapshot = new Set(answering.keys());
  for (const listener of listeners) listener();
}

export function markAnswering(conversationId: string, requestId: string): void {
  if (answering.get(conversationId) === requestId) return;
  answering.set(conversationId, requestId);
  publish();
}

/** Clears the mark only when it is still this turn's: a newer turn in the chat keeps its dot. */
export function clearAnswering(conversationId: string, requestId: string): void {
  if (answering.get(conversationId) !== requestId) return;
  answering.delete(conversationId);
  watching.get(requestId)?.();
  watching.delete(requestId);
  publish();
}

/**
 * The chat was left while its turn runs: keep following that turn in the
 * background (live steps, else the poll) only to clear the dot when it ends.
 */
export function watchUntilDone(conversationId: string, requestId: string): void {
  if (answering.get(conversationId) !== requestId || watching.has(requestId)) return;
  let stopPoll: (() => void) | null = null;
  const end = () => clearAnswering(conversationId, requestId);
  const stopFeed = followTurn(requestId, {
    onEvent: (event) => {
      if (isTerminalTurnEvent(event)) end();
    },
    onFallback: () => {
      stopPoll = pollTurn(requestId, {
        onBody: (body) => {
          const ended = applyPolledProgress(EMPTY_LIVE_TURN, body).end !== null;
          if (ended) end();
          return ended;
        },
      });
    },
  });
  watching.set(requestId, () => {
    stopFeed();
    stopPoll?.();
  });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const EMPTY: ReadonlySet<string> = new Set();

/** The ids of chats answering right now. */
export function answeringChats(): ReadonlySet<string> {
  return snapshot;
}

/** The ids of chats answering right now, re-rendering when they change. */
export function useAnsweringChats(): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, answeringChats, () => EMPTY);
}

/** Forgets every mark and stops every watcher (tests). */
export function resetAnswering(): void {
  for (const stop of watching.values()) stop();
  watching.clear();
  answering.clear();
  publish();
}
