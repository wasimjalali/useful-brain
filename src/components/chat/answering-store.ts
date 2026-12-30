"use client";

import { useSyncExternalStore } from "react";

import { isTerminalTurnEvent, RUNNING_TURN_MAX_AGE_MS } from "@/lib/cf/turn-events";
import type { RecentChat } from "@/lib/contracts/shell";

import { applyPolledProgress, EMPTY_LIVE_TURN } from "./live-turn";
import { followTurn, pollTurn } from "./turn-feed";

/**
 * Chats still answering, for the rail's dot: conversation id to the request
 * id of its running turn. A chat is marked when its turn starts in this tab,
 * or when the shell loads while it runs, and cleared when that same turn
 * ends, wherever the person is by then.
 */
const answering = new Map<string, string>();
let snapshot: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();
/** Background followers of turns no open chat follows. */
const watching = new Map<string, () => void>();
/** Turns this tab saw end: shell data read before then can't bring their dot back. */
const ended = new Set<string>();
/** Turns Brain is known to have stored: the shell's list named them, or a step of theirs reached this tab. */
const stored = new Set<string>();

function stopWatching(requestId: string) {
  watching.get(requestId)?.();
  watching.delete(requestId);
}

function publish() {
  snapshot = new Set(answering.keys());
  for (const listener of listeners) listener();
}

/** An open chat follows this turn from here on, so a background follower of it stops. */
export function markAnswering(conversationId: string, requestId: string): void {
  stopWatching(requestId);
  if (answering.get(conversationId) === requestId) return;
  answering.set(conversationId, requestId);
  publish();
}

/**
 * Clears the mark only when it is still this turn's: a newer turn in the chat keeps its dot. `lost`: nobody knows whether
 * the turn ended, so the shell's list may bring its dot back.
 */
export function clearAnswering(conversationId: string, requestId: string, lost = false): void {
  if (!lost) ended.add(requestId);
  stopWatching(requestId);
  if (answering.get(conversationId) !== requestId) return;
  answering.delete(conversationId);
  publish();
}

/** A step of this turn reached the tab, so Brain has it. */
export function heardFrom(requestId: string): void {
  stored.add(requestId);
}

/**
 * The page's part in this turn is over. `lost`: its reply never came, so the turn may still run. Its dot stays only if a
 * step showed Brain has it.
 */
export function endAnswering(conversationId: string, requestId: string, lost: boolean): void {
  if (lost && stored.has(requestId)) watchUntilDone(conversationId, requestId);
  else clearAnswering(conversationId, requestId, lost);
}

/**
 * No open chat follows this running turn: follow it in the background (live
 * steps, else the poll) only to clear the dot when it ends. A turn whose
 * worker died never says so, so the dot goes at the running turn's age limit.
 */
export function watchUntilDone(conversationId: string, requestId: string): void {
  if (answering.get(conversationId) !== requestId || watching.has(requestId)) return;
  let stopPoll: (() => void) | null = null;
  const end = () => clearAnswering(conversationId, requestId);
  const stopFeed = followTurn(requestId, {
    onEvent: (event) => {
      stored.add(requestId);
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
  const stuck = setTimeout(end, RUNNING_TURN_MAX_AGE_MS);
  watching.set(requestId, () => {
    clearTimeout(stuck);
    stopFeed();
    stopPoll?.();
  });
}

/**
 * The turn a chat's dot is for, if Brain has stored it. A read of the chat sent after this that finds nothing running
 * proves that turn ended. One only just sent may not be stored yet, so it isn't returned.
 */
export function storedAnswering(conversationId: string): string | null {
  const requestId = answering.get(conversationId);
  return requestId && stored.has(requestId) ? requestId : null;
}

/** Marks the chats the shell loaded as still answering. A turn this tab already marked in a chat stays. */
export function seedAnswering(conversations: readonly RecentChat[]): void {
  for (const { id, runningRequestId } of conversations) {
    if (!runningRequestId || answering.has(id) || ended.has(runningRequestId)) continue;
    stored.add(runningRequestId);
    markAnswering(id, runningRequestId);
    watchUntilDone(id, runningRequestId);
  }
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
  ended.clear();
  stored.clear();
  answering.clear();
  publish();
}
