"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { isTerminalTurnEvent } from "@/lib/cf/turn-events";
import type { AskInput, AssumedPrincipalTuple, ConversationView, RunningTurnView } from "@/lib/contracts/chat";
import type { ActionResult } from "@/lib/rag/app-errors";
import { createId } from "@/lib/rag/chat-history";
import type { GroundedAnswerResponse } from "@/lib/rag/grounded-answer";

import { clearAnswering, markAnswering, watchUntilDone } from "./answering-store";
import { applyPolledProgress, applyTurnEvent, EMPTY_LIVE_TURN, type LiveParagraph, type LiveTurn } from "./live-turn";
import { clockStart } from "./task-clock";
import { followTurn, pollTurn } from "./turn-feed";
import { isUnsavedTurn, messageIdOf, type ChatTurnState } from "./turn-model";

export type AskAction = (input: AskInput) => Promise<ActionResult<GroundedAnswerResponse>>;

/** `runId` is the stopped turn's message id. */
export type StoppedTurn = { conversationId: string; runId: string };

export type CancelAction = (
  requestId: string,
) => Promise<ActionResult<StoppedTurn>>;

export type LoadConversationAction = (
  conversationId: string,
) => Promise<ActionResult<ConversationView>>;

export type UseChatTurnOptions = {
  askAction: AskAction;
  cancelAction?: CancelAction;
  /** Reads stored turns back: failed message ids for Retry, latency and titles after an answer. */
  loadConversation?: LoadConversationAction;
  initialTurns?: ChatTurnState[];
  initialConversationId?: string | null;
  /** Document to scope the first turn to (Library "Ask about this"). */
  scopeDocumentId?: string | null;
  /** Read at submit time so a View as change applies to the next question. */
  getAssumedPrincipal?: () => AssumedPrincipalTuple | null;
  /** Admin View as: a principals.id. View-as turns stream live steps but have no polled fallback. */
  assumePrincipalId?: string | null;
  /** The conversation's turn still running when the page loaded: followed and shown when it ends. */
  initialRunning?: RunningTurnView | null;
  /** Fires when the server confirms a conversation (first answer, stop). */
  onConversationChange?: (conversationId: string, turns: ChatTurnState[]) => void;
  /** Fires when a new chat's first turn starts in the conversation Brain just created. */
  onConversationStarted?: (conversationId: string, question: string) => void;
  /** Fires when the URL should move to the conversation. */
  onNavigate?: (conversationId: string) => void;
  /** Seams for tests: how a turn's live steps and its polled fallback are read. */
  follow?: typeof followTurn;
  poll?: typeof pollTurn;
};

function withMessageIds(turns: ChatTurnState[]): ChatTurnState[] {
  // A stored failed turn is keyed by its assistant message id.
  return turns.map((turn) =>
    turn.answer === null && !turn.messageId && !isUnsavedTurn(turn) ? { ...turn, messageId: turn.id } : turn,
  );
}

/**
 * Stored extras of a just-finished turn (latency, passage count, catalog
 * titles, approval). Local choices made since the answer landed win.
 */
function mergeStoredTurn(local: ChatTurnState, stored: ChatTurnState): ChatTurnState {
  return {
    ...local,
    latencyMs: stored.latencyMs ?? local.latencyMs ?? null,
    passagesRetrieved: stored.passagesRetrieved ?? local.passagesRetrieved ?? null,
    steps: stored.steps ?? local.steps,
    approval: local.approval ?? stored.approval,
    documentRequested: local.documentRequested || stored.documentRequested || false,
    requestOutcome: stored.requestOutcome ?? local.requestOutcome,
    answer:
      local.answer && stored.answer
        ? {
            ...local.answer,
            retrieval: { ...local.answer.retrieval, results: stored.answer.retrieval.results },
          }
        : local.answer,
  };
}

/** A retry's outcome, in the failed turn's place. */
function retried(from: ChatTurnState, turn: ChatTurnState, failedId = messageIdOf(from)): ChatTurnState {
  return { ...turn, replaces: [...(from.replaces ?? []), ...(failedId ? [failedId] : [])] };
}

/**
 * One chat session: submit, retry, stop, the turn's live steps, cancel and
 * the abandoned-conversation guard. The awaited ask action is the only source
 * of a fresh answer; live steps only move the status line. A turn the page
 * reattached to after a reload has no ask to await: its end reads the stored
 * conversation instead.
 */
export function useChatTurn({
  askAction,
  cancelAction,
  loadConversation,
  initialTurns = [],
  initialConversationId = null,
  scopeDocumentId = null,
  getAssumedPrincipal,
  assumePrincipalId = null,
  initialRunning = null,
  onConversationChange,
  onConversationStarted,
  onNavigate,
  follow = followTurn,
  poll = pollTurn,
}: UseChatTurnOptions) {
  const [turns, setTurns] = useState<ChatTurnState[]>(() => withMessageIds(initialTurns));
  const [conversationId, setConversationId] = useState<string | null>(
    initialConversationId,
  );
  // A running turn the page reattached to shows as pending from the first frame.
  const resumable = initialRunning && initialConversationId ? initialRunning : null;
  const [pendingQuestion, setPendingQuestion] = useState<string | null>(resumable?.question ?? null);
  const [pendingRequestId, setPendingRequestId] = useState<string | null>(resumable?.requestId ?? null);
  const [startedAt, setStartedAt] = useState<number | null>(() =>
    resumable ? clockStart(resumable.startedAt, Date.now()) : null,
  );
  const [retryingTurnId, setRetryingTurnId] = useState<string | null>(null);
  const [live, setLive] = useState<{ requestId: string; view: LiveTurn } | null>(null);
  /** The turn whose answer arrived while the person watched: it reveals in a few quick steps. */
  const [freshTurnId, setFreshTurnId] = useState<string | null>(null);
  const [isStopping, setIsStopping] = useState(false);
  const [stopError, setStopError] = useState<string | null>(null);

  // Bumped on reset, on unmount and when the user leaves, so an in-flight
  // answer from an abandoned conversation is dropped instead of landing here.
  const guard = useRef(0);
  const turnSeq = useRef(0);
  const resumedRef = useRef<string | null>(resumable?.requestId ?? null);
  const pendingQuestionRef = useRef<string | null>(resumable?.question ?? null);
  /** The paragraphs the running turn has shown: its turn keeps them, however it ends. */
  const shownRef = useRef<{ requestId: string; paragraphs: LiveParagraph[] } | null>(null);
  const shownBy = useCallback((requestId: string): Pick<ChatTurnState, "shownEarly"> => {
    const shown = shownRef.current;
    return shown?.requestId === requestId && shown.paragraphs.length > 0 ? { shownEarly: shown.paragraphs } : {};
  }, []);
  /** The running turn's chat in the rail's answering set, while this session follows it. */
  const answeringRef = useRef<{ conversationId: string; requestId: string } | null>(null);
  const latest = useRef({ turns, onConversationChange, onConversationStarted, onNavigate, getAssumedPrincipal, loadConversation });
  useEffect(() => {
    latest.current = { turns, onConversationChange, onConversationStarted, onNavigate, getAssumedPrincipal, loadConversation };
  });

  const markTurnAnswering = useCallback((id: string, requestId: string) => {
    answeringRef.current = { conversationId: id, requestId };
    markAnswering(id, requestId);
  }, []);

  const endTurnAnswering = useCallback((requestId: string | null) => {
    const current = answeringRef.current;
    if (current && (requestId === null || current.requestId === requestId)) {
      answeringRef.current = null;
      clearAnswering(current.conversationId, current.requestId);
    }
  }, []);

  /** This session stops following a turn that keeps running: the rail's dot clears when it ends. */
  const handOffAnswering = useCallback(() => {
    const current = answeringRef.current;
    answeringRef.current = null;
    if (current) {
      watchUntilDone(current.conversationId, current.requestId);
    }
  }, []);

  useEffect(
    () => () => {
      guard.current += 1;
      handOffAnswering();
    },
    [handOffAnswering],
  );

  useEffect(() => {
    if (resumable && initialConversationId) {
      markTurnAnswering(initialConversationId, resumable.requestId);
    }
    // Once, for the turn the page loaded with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** A reattached turn ended: show the stored conversation, its answer revealed. */
  const finishResumed = useCallback(
    async (requestId: string, end: NonNullable<LiveTurn["end"]>) => {
      const guardToken = guard.current;
      const id = initialConversationId;
      const load = latest.current.loadConversation;
      let loaded: Awaited<ReturnType<LoadConversationAction>> | null = null;
      if (id && load) {
        try {
          loaded = await load(id);
        } catch {
          loaded = null;
        }
      }
      if (guard.current !== guardToken || resumedRef.current !== requestId) return;
      resumedRef.current = null;
      if (loaded?.ok) {
        const stored = withMessageIds(loaded.data.turns as ChatTurnState[]);
        // The newest turn this view didn't have. Not always the last: a retry stands in its question's place.
        const known = new Set(latest.current.turns.flatMap((turn) => [turn.id, messageIdOf(turn)]));
        const ended = stored.findLast((turn) => !known.has(turn.id));
        setTurns(stored.map((turn) => (turn === ended ? { ...turn, ...shownBy(requestId) } : turn)));
        if (end === "done") setFreshTurnId(ended?.id ?? null);
      } else {
        turnSeq.current += 1;
        const question = pendingQuestionRef.current ?? "";
        setTurns((current) => [
          ...current,
          {
            id: `turn_${turnSeq.current}`,
            question,
            answer: null,
            error: "The answer finished, but it couldn't be loaded. Reload the page to see it.",
            errorRetryable: false,
            ...shownBy(requestId),
          },
        ]);
      }
      endTurnAnswering(requestId);
      pendingQuestionRef.current = null;
      setPendingQuestion(null);
      setPendingRequestId(null);
      setStartedAt(null);
    },
    [endTurnAnswering, initialConversationId, shownBy],
  );

  // The running turn's live steps: the event stream first, the polled stage
  // as the fallback (stored turns only: View as has no progress endpoint).
  const pollable = assumePrincipalId === null;
  useEffect(() => {
    if (!pendingRequestId) {
      return;
    }
    const requestId = pendingRequestId;
    let view: LiveTurn = EMPTY_LIVE_TURN;
    let ended = false;
    const show = (next: LiveTurn) => {
      if (next === view) return;
      view = next;
      shownRef.current = { requestId, paragraphs: view.paragraphs };
      setLive({ requestId, view });
      if (next.end && !ended) {
        ended = true;
        if (resumedRef.current === requestId) {
          void finishResumed(requestId, next.end);
        }
      }
    };
    let stopPoll: (() => void) | null = null;
    const stopFeed = follow(requestId, {
      onEvent: (event) => {
        show(applyTurnEvent(view, event));
        // The answer can win the race with its first step: its turn is over then, and nothing would clear the dot.
        const pending = pendingQuestionRef.current !== null;
        if (event.kind === "started" && event.conversationId && pending && !answeringRef.current) {
          markTurnAnswering(event.conversationId, requestId);
          // A new chat: Brain made its conversation, so the rail can list it now.
          if (resumedRef.current !== requestId) {
            // Known before the answer, which may never arrive: Retry then finds the turn Brain stored.
            setConversationId(event.conversationId);
            latest.current.onConversationStarted?.(event.conversationId, pendingQuestionRef.current ?? "");
          }
        }
        if (isTerminalTurnEvent(event)) {
          endTurnAnswering(requestId);
        }
      },
      onFallback: () => {
        if (!pollable) return;
        stopPoll = poll(requestId, {
          onBody: (body) => {
            show(applyPolledProgress(view, body));
            return view.end !== null;
          },
        });
      },
    });
    return () => {
      stopFeed();
      stopPoll?.();
    };
  }, [endTurnAnswering, finishResumed, follow, markTurnAnswering, pendingRequestId, poll, pollable]);

  /** What was changed here on each turn (a vote, a request, an approval): newer than a stored copy read meanwhile. */
  const patches = useRef(new Map<string, Partial<ChatTurnState>>());
  const patchTurn = useCallback((turnId: string, patch: Partial<ChatTurnState>) => {
    patches.current.set(turnId, { ...patches.current.get(turnId), ...patch });
    setTurns((current) =>
      current.map((turn) => (turn.id === turnId ? { ...turn, ...patch } : turn)),
    );
  }, []);

  /** Best effort: stored latency, passage count and catalog titles for a finished turn. */
  const enrich = useCallback(
    async (turnId: string, assistantMessageId: string, backendConversationId: string, guardToken: number) => {
      if (!loadConversation) return;
      let loaded: Awaited<ReturnType<LoadConversationAction>>;
      try {
        loaded = await loadConversation(backendConversationId);
      } catch {
        return;
      }
      if (!loaded.ok || guard.current !== guardToken) return;
      const stored = loaded.data.turns.find((turn) => turn.id === assistantMessageId);
      if (!stored) return;
      setTurns((current) =>
        current.map((turn) =>
          turn.id === turnId ? mergeStoredTurn(turn, stored as ChatTurnState) : turn,
        ),
      );
    },
    [loadConversation],
  );

  /** The request this view sent last. A stop that lands after a newer one leaves that one alone. */
  const lastAsked = useRef<string | null>(null);

  const submit = useCallback(
    async (
      rawValue: string,
      options: { retryOfMessageId?: string; replaceTurnId?: string; repeatOf?: string; scopeDocumentId?: string } = {},
    ) => {
      const question = rawValue.trim();
      if (!question || pendingQuestion) {
        return;
      }
      const guardToken = guard.current;
      const priorTurns = turns;
      const requestId = createId();
      const scope = options.scopeDocumentId ?? (conversationId === null ? (scopeDocumentId ?? undefined) : undefined);
      const place = (turn: ChatTurnState): ChatTurnState[] =>
        options.replaceTurnId
          ? priorTurns.map((prior) =>
              prior.id === options.replaceTurnId ? retried(prior, turn, options.retryOfMessageId) : prior,
            )
          : [...priorTurns, turn];

      lastAsked.current = requestId;
      setStopError(null);
      pendingQuestionRef.current = question;
      setPendingQuestion(question);
      setPendingRequestId(requestId);
      setStartedAt(Date.now());
      setRetryingTurnId(options.replaceTurnId ?? null);
      if (conversationId) {
        markTurnAnswering(conversationId, requestId);
      }
      try {
        const result = await askAction({
          question,
          conversationId,
          requestId,
          assumePrincipal: latest.current.getAssumedPrincipal?.() ?? null,
          ...(assumePrincipalId ? { assumePrincipalId } : {}),
          ...(options.retryOfMessageId ? { retryOfMessageId: options.retryOfMessageId } : {}),
          repeatOfMessageId: options.repeatOf,
          ...(scope ? { scopeDocumentId: scope } : {}),
        });
        if (guard.current !== guardToken) return;
        turnSeq.current += 1;

        if (!result.ok) {
          const cancelled = result.error.code === "CANCELLED";
          // Brain stored the failed turn (in a conversation it may have just
          // created): keep both ids so Retry and the next question stay in it.
          const storedTurn = result.error.turn;
          const failedTurns = place({
            id: `turn_${turnSeq.current}`,
            question,
            answer: null,
            error: cancelled ? null : result.error.message,
            errorRetryable: result.error.retryable,
            repeatOf: options.repeatOf,
            scopeDocumentId: scope,
            ...(cancelled ? {} : { errorCode: result.error.code }),
            ...(storedTurn ? { messageId: storedTurn.assistantMessageId } : {}),
            cancelled,
            ...shownBy(requestId),
          });
          setTurns(failedTurns);
          if (storedTurn && conversationId === null) {
            // List the new conversation in the sidebar; a failure never navigates.
            setConversationId(storedTurn.conversationId);
            latest.current.onConversationChange?.(storedTurn.conversationId, failedTurns);
          }
          return;
        }

        const data = result.data as GroundedAnswerResponse &
          Pick<ChatTurnState, "approval" | "assumedPerson" | "adminDiagnostic">;
        const newTurn: ChatTurnState = {
          id: `turn_${turnSeq.current}`,
          question,
          answer: result.data,
          error: null,
          scopeDocumentId: scope,
          ...shownBy(requestId),
          ...(data.approval ? { approval: data.approval } : {}),
          ...(data.assumedPerson ? { assumedPerson: data.assumedPerson } : {}),
          ...(data.adminDiagnostic ? { adminDiagnostic: data.adminDiagnostic } : {}),
        };
        const nextTurns = place(newTurn);
        setTurns(nextTurns);
        setFreshTurnId(newTurn.id);
        const backendConversationId = result.data.conversationId ?? conversationId;
        if (backendConversationId) {
          setConversationId(backendConversationId);
          latest.current.onConversationChange?.(backendConversationId, nextTurns);
          latest.current.onNavigate?.(backendConversationId);
          if (result.data.assistantMessageId) {
            void enrich(newTurn.id, result.data.assistantMessageId, backendConversationId, guardToken);
          }
        }
      } catch {
        if (guard.current !== guardToken) return;
        turnSeq.current += 1;
        setTurns(
          place({
            id: `turn_${turnSeq.current}`,
            question,
            answer: null,
            error: "Could not generate an answer.",
            repeatOf: options.repeatOf,
            scopeDocumentId: scope,
            ...shownBy(requestId),
          }),
        );
      } finally {
        if (guard.current === guardToken) {
          endTurnAnswering(requestId);
          pendingQuestionRef.current = null;
          setPendingQuestion(null);
          setPendingRequestId(null);
          setStartedAt(null);
          setRetryingTurnId(null);
        }
      }
    },
    [
      askAction,
      assumePrincipalId,
      conversationId,
      endTurnAnswering,
      enrich,
      markTurnAnswering,
      pendingQuestion,
      scopeDocumentId,
      shownBy,
      turns,
    ],
  );

  /**
   * Retry. A failed or stopped turn re-runs its saved question through
   * retryOfMessageId and takes the failed turn's place. An answered turn is
   * asked again as a new turn, which Brain reads where the answered one stands.
   */
  const retryTurn = useCallback(
    async (turnId: string) => {
      const turn = turns.find((candidate) => candidate.id === turnId);
      if (!turn || pendingQuestion) {
        return;
      }
      if (turn.answer) {
        await submit(turn.question, { repeatOf: messageIdOf(turn) ?? undefined, scopeDocumentId: turn.scopeDocumentId });
        return;
      }
      let failedId = messageIdOf(turn);
      if (!failedId && conversationId && loadConversation) {
        try {
          const loaded = await loadConversation(conversationId);
          if (loaded.ok) {
            const failed = [...loaded.data.turns]
              .reverse()
              .find((stored) => stored.answer === null && stored.question === turn.question);
            failedId = failed?.id ?? null;
          }
        } catch {
          failedId = null;
        }
      }
      const { scopeDocumentId } = turn;
      if (failedId) {
        await submit(turn.question, { retryOfMessageId: failedId, replaceTurnId: turn.id, scopeDocumentId });
      } else {
        // Brain never stored this failure (it came before the turn existed),
        // so there is no message to retry. Ask the saved question again.
        await submit(turn.question, { replaceTurnId: turn.id, repeatOf: turn.repeatOf, scopeDocumentId });
      }
    },
    [conversationId, loadConversation, pendingQuestion, submit, turns],
  );

  const stop = useCallback(async () => {
    if (!cancelAction || !pendingRequestId || !pendingQuestion || isStopping) {
      return;
    }
    setStopError(null);
    setIsStopping(true);
    const question = pendingQuestion;
    const guardToken = guard.current;
    const asked = lastAsked.current;
    let result: Awaited<ReturnType<CancelAction>> | null = null;
    try {
      result = await cancelAction(pendingRequestId);
    } catch {
      // Said below, like a refused stop.
    }
    setIsStopping(false);
    // The stopped answer ended first and the person has asked again: what's on screen is about the new question.
    if (lastAsked.current !== asked) return;
    // The person left while the stop was on its way: the rail lists the chat, and nothing here is about it any more.
    const left = guard.current !== guardToken;
    if (!result?.ok) {
      if (!left) setStopError(result ? result.error.message : "The answer could not be stopped.");
      return;
    }
    turnSeq.current += 1;
    endTurnAnswering(pendingRequestId);
    const stoppedTurn: ChatTurnState = {
      id: `turn_${turnSeq.current}`,
      question,
      answer: null,
      error: null,
      cancelled: true,
      messageId: result.data.runId,
      ...shownBy(pendingRequestId),
    };
    const nextTurns = retryingTurnId
      ? turns.map((turn) => (turn.id === retryingTurnId ? retried(turn, stoppedTurn) : turn))
      : [...turns, stoppedTurn];
    latest.current.onConversationChange?.(result.data.conversationId, nextTurns);
    if (left) return;
    guard.current += 1;
    resumedRef.current = null;
    pendingQuestionRef.current = null;
    setTurns(nextTurns);
    setPendingQuestion(null);
    setPendingRequestId(null);
    setStartedAt(null);
    setRetryingTurnId(null);
    setConversationId(result.data.conversationId);
    latest.current.onNavigate?.(result.data.conversationId);
  }, [cancelAction, endTurnAnswering, isStopping, pendingQuestion, pendingRequestId, retryingTurnId, shownBy, turns]);

  /**
   * Settles a chat painted from memory on what Brain has stored, keeping turns only this view knows. `follow` also takes
   * over Brain's word on the running turn; it's false once the person asked something here, whose turn is newer.
   */
  const settle = useCallback(
    (stored: ConversationView, follow: boolean) => {
      const storedTurns = withMessageIds(stored.turns as ChatTurnState[]);
      const ids = new Set(storedTurns.map((turn) => turn.id));
      const patched = new Map(patches.current);
      setTurns((current) => {
        const settled = storedTurns.map((turn) => {
          const known = current.find((local) => messageIdOf(local) === turn.id);
          // Retried here since this copy was read: the retry is the newer one.
          if (!known) return current.find((local) => local.replaces?.includes(turn.id)) ?? turn;
          // Brain doesn't store what was read before a turn failed: this view keeps it.
          return { ...turn, ...(known.shownEarly ? { shownEarly: known.shownEarly } : {}), ...patched.get(known.id) };
        });
        const own = current.filter((turn) => turn.id.startsWith("turn_") && !ids.has(messageIdOf(turn) ?? ""));
        return [...settled, ...own.filter((turn) => !settled.includes(turn))];
      });
      const running = stored.running ?? null;
      if (!follow || (running?.requestId ?? null) === pendingRequestId) return;
      endTurnAnswering(null);
      resumedRef.current = running?.requestId ?? null;
      pendingQuestionRef.current = running?.question ?? null;
      setPendingQuestion(running?.question ?? null);
      setPendingRequestId(running?.requestId ?? null);
      setStartedAt(running ? clockStart(running.startedAt, Date.now()) : null);
      if (running) markTurnAnswering(stored.id, running.requestId);
    },
    [endTurnAnswering, markTurnAnswering, pendingRequestId],
  );

  /** New chat: drop the transcript and any in-flight answer. */
  const reset = useCallback(() => {
    guard.current += 1;
    handOffAnswering();
    resumedRef.current = null;
    pendingQuestionRef.current = null;
    setTurns([]);
    setConversationId(null);
    setPendingQuestion(null);
    setPendingRequestId(null);
    setStartedAt(null);
    setRetryingTurnId(null);
    setStopError(null);
    setIsStopping(false);
  }, [handOffAnswering]);

  const shownLive: LiveTurn | null = pendingRequestId
    ? live?.requestId === pendingRequestId
      ? live.view
      : EMPTY_LIVE_TURN
    : null;

  return {
    turns,
    conversationId,
    pendingQuestion,
    pendingRequestId,
    retryingTurnId,
    /** The running turn's live steps (empty until the server takes the send), or null when none runs. */
    live: shownLive,
    /** When the running turn's clock started, or null. */
    startedAt: pendingRequestId ? startedAt : null,
    freshTurnId,
    isStopping,
    stopError,
    submit,
    retryTurn,
    patchTurn,
    stop,
    settle,
    reset,
  };
}
