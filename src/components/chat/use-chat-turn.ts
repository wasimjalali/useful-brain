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
import { findTurn, followTurn, pollTurn } from "./turn-feed";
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
  /** Fires when the server confirms a conversation (first answer, stop), even once the person has left. */
  onConversationChange?: (conversationId: string, turns: ChatTurnState[]) => void;
  /** Fires when a new chat's first turn starts in the conversation Brain just created. */
  onConversationStarted?: (conversationId: string, question: string) => void;
  /** Fires when Retry finds its question in another chat than the open one: that chat shows it, this one stays as it is. */
  onOtherChat?: (conversationId: string, question: string) => void;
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
 * The chat as Brain stored it, with this view's own choices and the turns only it knows. A turn keeps the id it has
 * here: a vote, an approval or an open panel holds on to that one. A turn whose reply was lost is known by its request.
 */
function mergeStored(
  current: ChatTurnState[],
  { turns }: ConversationView,
  patched: ReadonlyMap<string, Partial<ChatTurnState>>,
): ChatTurnState[] {
  const stored = withMessageIds(turns as ChatTurnState[]);
  const placed = new Set<ChatTurnState | undefined>();
  const settled = stored.map((turn) => {
    const known = current.find(
      (local) => messageIdOf(local) === turn.id || (local.requestId && local.requestId === turn.requestId),
    );
    // Retried here since this copy was read: the retry is the newer one.
    const retry = known ? undefined : current.find((local) => local.replaces?.includes(turn.id));
    placed.add(known ?? retry);
    if (!known) return retry ?? turn;
    // Brain doesn't store what was read before a turn failed: this view keeps it.
    const { id, shownEarly } = known;
    return { ...turn, id, ...(shownEarly ? { shownEarly } : {}), ...patched.get(id) };
  });
  return [...settled, ...current.filter((turn) => turn.id.startsWith("turn_") && !placed.has(turn))];
}

/** The chat Brain stored a lost request in, or null when Brain never got it. Throws when that can't be read. */
async function readLost(requestId: string, load: LoadConversationAction) {
  const id = await findTurn(requestId);
  if (!id) return null;
  const loaded = await load(id);
  if (!loaded.ok) throw new Error(loaded.error.message);
  return loaded.data;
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
  onOtherChat,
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
  const [replacedTurnId, setReplacedTurnId] = useState<string | null>(null);
  // The failed card the running turn stands in for: the one it retries, or its own, whose reply was lost.
  const retryingTurnId =
    turns.find((turn) => turn.requestId && turn.requestId === pendingRequestId)?.id ?? replacedTurnId;
  const [live, setLive] = useState<{ requestId: string; view: LiveTurn } | null>(null);
  /** The turn whose answer arrived while the person watched: it reveals in a few quick steps. */
  const [freshTurnId, setFreshTurnId] = useState<string | null>(null);
  const [isStopping, setIsStopping] = useState(false);
  const [stopError, setStopError] = useState<string | null>(null);

  // Bumped on reset, on unmount and when the user leaves, so an in-flight
  // answer from an abandoned conversation is dropped instead of landing here.
  const guard = useRef(0);
  const left = useRef(false);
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
  const latest = useRef({ turns, conversationId, onConversationChange, onConversationStarted, onOtherChat, onNavigate, getAssumedPrincipal, loadConversation });
  useEffect(() => {
    latest.current = { turns, conversationId, onConversationChange, onConversationStarted, onOtherChat, onNavigate, getAssumedPrincipal, loadConversation };
  });

  const markTurnAnswering = useCallback((id: string, requestId: string) => {
    answeringRef.current = { conversationId: id, requestId };
    markAnswering(id, requestId);
  }, []);

  /** `lost`: its reply never came, so the turn may still run. Its dot stays only if a live step showed Brain has it. */
  const endTurnAnswering = useCallback((requestId: string | null, lost = false) => {
    const current = answeringRef.current;
    if (current && (requestId === null || current.requestId === requestId)) {
      answeringRef.current = null;
      if (lost && shownRef.current?.requestId === requestId) watchUntilDone(current.conversationId, current.requestId);
      else clearAnswering(current.conversationId, current.requestId, lost);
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

  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
      guard.current += 1;
      handOffAnswering();
    };
  }, [handOffAnswering]);

  useEffect(() => {
    if (resumable && initialConversationId) {
      markTurnAnswering(initialConversationId, resumable.requestId);
    }
    // Once, for the turn the page loaded with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** What was changed here on each turn (a vote, a request, an approval): newer than a stored copy read meanwhile. */
  const patches = useRef(new Map<string, Partial<ChatTurnState>>());

  /** A new chat: Brain made its conversation, so the rail can list it and Retry stays in it, even if no answer arrives. */
  const learnChat = useCallback((id: string, question: string) => {
    setConversationId(id);
    latest.current.onConversationStarted?.(id, question);
  }, []);

  /** A reattached turn ended: show the stored conversation, its answer revealed. */
  const finishResumed = useCallback(
    async (requestId: string, end: NonNullable<LiveTurn["end"]>) => {
      const guardToken = guard.current;
      const id = latest.current.conversationId;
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
      const isIt = (turn: ChatTurnState) => turn.requestId === requestId;
      if (loaded?.ok) {
        const view = loaded.data;
        const patched = new Map(patches.current);
        setTurns((current) =>
          mergeStored(current, view, patched).map((turn) => (isIt(turn) ? { ...turn, ...shownBy(requestId) } : turn)),
        );
        // A Retry that found this turn running hid its failed card, which is now the answer.
        if (end === "done") setFreshTurnId((latest.current.turns.find(isIt) ?? view.turns.find(isIt))?.id ?? null);
      } else {
        turnSeq.current += 1;
        const question = pendingQuestionRef.current ?? "";
        setTurns((current) => [
          ...current.filter((turn) => !isIt(turn)),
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
      setReplacedTurnId(null);
    },
    [endTurnAnswering, shownBy],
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
    const startedIn = (id: string) => {
      // The answer can win the race with its first step: its turn is over then, and nothing would clear the dot.
      const question = pendingQuestionRef.current;
      if (question === null || answeringRef.current) return;
      markTurnAnswering(id, requestId);
      if (resumedRef.current !== requestId) learnChat(id, question);
    };
    let stopPoll: (() => void) | null = null;
    const stopFeed = follow(requestId, {
      onEvent: (event) => {
        show(applyTurnEvent(view, event));
        if (event.kind === "started" && event.conversationId) startedIn(event.conversationId);
        if (isTerminalTurnEvent(event)) {
          endTurnAnswering(requestId);
        }
      },
      onFallback: () => {
        if (!pollable) return;
        stopPoll = poll(requestId, {
          onBody: (body) => {
            // The poll may be all this turn has: its first step was lost with the stream.
            const id = (body as { conversationId?: unknown } | null)?.conversationId;
            if (typeof id === "string") startedIn(id);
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
  }, [endTurnAnswering, finishResumed, follow, learnChat, markTurnAnswering, pendingRequestId, poll, pollable]);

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
      options: {
        retryOfMessageId?: string;
        replaceTurnId?: string;
        repeatOf?: string;
        scopeDocumentId?: string;
        /** The chat it's in, when this view has only just learned it. */
        chat?: string;
      } = {},
    ) => {
      const question = rawValue.trim();
      if (!question || pendingQuestion) {
        return;
      }
      const guardToken = guard.current;
      const chat = options.chat ?? conversationId;
      const requestId = createId();
      const scope = options.scopeDocumentId ?? (chat === null ? (scopeDocumentId ?? undefined) : undefined);
      // Among the turns as they are by then: a vote made meanwhile stays, and a card a reread dropped has no place left.
      const place = (turn: ChatTurnState) => (current: ChatTurnState[]) =>
        current.some((prior) => prior.id === options.replaceTurnId)
          ? current.map((prior) =>
              prior.id === options.replaceTurnId ? retried(prior, turn, options.retryOfMessageId) : prior,
            )
          : [...current, turn];

      lastAsked.current = requestId;
      setStopError(null);
      pendingQuestionRef.current = question;
      setPendingQuestion(question);
      setPendingRequestId(requestId);
      setStartedAt(Date.now());
      setReplacedTurnId(options.replaceTurnId ?? null);
      if (chat) {
        markTurnAnswering(chat, requestId);
      }
      let lost = false;
      try {
        const result = await askAction({
          question,
          conversationId: chat,
          requestId,
          assumePrincipal: latest.current.getAssumedPrincipal?.() ?? null,
          ...(assumePrincipalId ? { assumePrincipalId } : {}),
          ...(options.retryOfMessageId ? { retryOfMessageId: options.retryOfMessageId } : {}),
          repeatOfMessageId: options.repeatOf,
          ...(scope ? { scopeDocumentId: scope } : {}),
        });
        if (guard.current !== guardToken) {
          // The person left before the first step named the new chat: the rail lists it now.
          const id = result.ok ? result.data.conversationId : result.error.turn?.conversationId;
          if (id && left.current && latest.current.conversationId === null) {
            latest.current.onConversationChange?.(id, [{ id: requestId, question, answer: null, error: null }]);
          }
          return;
        }
        turnSeq.current += 1;

        if (!result.ok) {
          lost = result.error.code === "INTERNAL_ERROR" && !result.error.turn;
          const cancelled = result.error.code === "CANCELLED";
          // Brain stored the failed turn (in a conversation it may have just
          // created): keep both ids so Retry and the next question stay in it.
          const storedTurn = result.error.turn;
          const placeFailed = place({
            id: `turn_${turnSeq.current}`,
            question,
            answer: null,
            requestId,
            error: cancelled ? null : result.error.message,
            errorRetryable: result.error.retryable,
            repeatOf: options.repeatOf,
            scopeDocumentId: scope,
            ...(cancelled ? {} : { errorCode: result.error.code }),
            ...(storedTurn ? { messageId: storedTurn.assistantMessageId } : {}),
            cancelled,
            ...shownBy(requestId),
          });
          setTurns(placeFailed);
          if (storedTurn && chat === null) {
            // List the new conversation in the sidebar; a failure never navigates.
            setConversationId(storedTurn.conversationId);
            latest.current.onConversationChange?.(storedTurn.conversationId, placeFailed(latest.current.turns));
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
        setTurns(place(newTurn));
        setFreshTurnId(newTurn.id);
        const backendConversationId = result.data.conversationId ?? chat;
        if (backendConversationId) {
          setConversationId(backendConversationId);
          latest.current.onConversationChange?.(backendConversationId, place(newTurn)(latest.current.turns));
          latest.current.onNavigate?.(backendConversationId);
          if (result.data.assistantMessageId) {
            void enrich(newTurn.id, result.data.assistantMessageId, backendConversationId, guardToken);
          }
        }
      } catch {
        if (guard.current !== guardToken) return;
        lost = true;
        turnSeq.current += 1;
        setTurns(
          place({
            id: `turn_${turnSeq.current}`,
            question,
            answer: null,
            requestId,
            error: "Could not generate an answer.",
            repeatOf: options.repeatOf,
            scopeDocumentId: scope,
            ...shownBy(requestId),
          }),
        );
      } finally {
        if (guard.current === guardToken) {
          endTurnAnswering(requestId, lost);
          pendingQuestionRef.current = null;
          setPendingQuestion(null);
          setPendingRequestId(null);
          setStartedAt(null);
          setReplacedTurnId(null);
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
    ],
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
    setReplacedTurnId(null);
    setConversationId(result.data.conversationId);
    latest.current.onNavigate?.(result.data.conversationId);
  }, [cancelAction, endTurnAnswering, isStopping, pendingQuestion, pendingRequestId, retryingTurnId, shownBy, turns]);

  /**
   * Settles a chat painted from memory on what Brain has stored, keeping turns only this view knows. `follow` also takes
   * over Brain's word on the running turn; it's false once the person asked something here, whose turn is newer.
   */
  const settle = useCallback(
    (stored: ConversationView, follow: boolean) => {
      const patched = new Map(patches.current);
      setTurns((current) => mergeStored(current, stored, patched));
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

  /**
   * Retry. A failed or stopped turn re-runs its saved question through
   * retryOfMessageId and takes the failed turn's place. One whose connection
   * was lost may still be running or have finished in Brain: that answer shows
   * instead, and nothing is asked twice. An answered turn is asked again as a
   * new turn, which Brain reads where the answered one stands.
   */
  const retryTurn = useCallback(
    async (turnId: string) => {
      const turn = turns.find((candidate) => candidate.id === turnId);
      if (!turn || pendingQuestion) {
        return;
      }
      const { scopeDocumentId, requestId } = turn;
      if (turn.answer) {
        await submit(turn.question, { repeatOf: messageIdOf(turn) ?? undefined, scopeDocumentId });
        return;
      }
      let failedId = messageIdOf(turn);
      let chat: string | undefined;
      // View as stores no chat, so there's nothing to find.
      if (!failedId && requestId && loadConversation && assumePrincipalId === null) {
        const guardToken = guard.current;
        const asked = lastAsked.current;
        let lost: Awaited<ReturnType<typeof readLost>> | undefined;
        try {
          lost = await readLost(requestId, loadConversation);
        } catch {
          // Said below: asking now could pay for the same answer twice.
        }
        // The person left, or asked or retried something else meanwhile.
        if (guard.current !== guardToken || lastAsked.current !== asked) return;
        if (lost === undefined) {
          setTurns((current) =>
            current.map((local) => (local.id === turn.id ? { ...local, errorCode: "PROVIDER_TEMPORARY" } : local)),
          );
          return;
        }
        if (lost) {
          const ended = lost.turns.find((stored) => stored.requestId === requestId);
          const running = lost.running?.requestId === requestId;
          if (conversationId === null || conversationId === lost.id) {
            chat = lost.id;
            if (conversationId === null) learnChat(chat, turn.question);
            if (ended?.answer || running) {
              settle(lost, true);
              if (!running) setFreshTurnId(turn.id);
              return;
            }
            failedId = ended?.id ?? null;
          } else if (ended || running) {
            // The next question opened a chat of its own before this one's was known.
            latest.current.onOtherChat?.(lost.id, turn.question);
            return;
          }
        }
        // This attempt left no failure in Brain: the one it retried still stands.
        failedId ??= turn.replaces?.at(-1) ?? null;
      }
      await submit(turn.question, {
        ...(failedId ? { retryOfMessageId: failedId } : { repeatOf: turn.repeatOf }),
        replaceTurnId: turn.id,
        scopeDocumentId,
        chat,
      });
    },
    [assumePrincipalId, conversationId, learnChat, loadConversation, pendingQuestion, settle, submit, turns],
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
    setReplacedTurnId(null);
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
