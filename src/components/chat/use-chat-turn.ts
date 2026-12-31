"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { isTerminalTurnEvent, RUNNING_TURN_MAX_AGE_MS } from "@/lib/cf/turn-events";
import type { AskInput, ConversationView } from "@/lib/contracts/chat";
import type { ActionResult } from "@/lib/rag/app-errors";
import { createId } from "@/lib/rag/chat-history";
import type { GroundedAnswerResponse } from "@/lib/rag/grounded-answer";

import { endAnswering, heardFrom, markAnswering, watchUntilDone } from "./answering-store";
import { applyPolledProgress, applyTurnEvent, EMPTY_LIVE_TURN, type LiveParagraph, type LiveTurn } from "./live-turn";
import { clockStart } from "./task-clock";
import { findTurn, followTurn, pollTurn } from "./turn-feed";
import { isUnsavedTurn, messageIdOf, runningIndex, type ChatTurnState, type RunningTurn } from "./turn-model";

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
  /** Admin View as: a principals.id. View-as turns stream live steps but have no polled fallback. */
  assumePrincipalId?: string | null;
  /** The conversation's turn still running when the page loaded: followed and shown when it ends. */
  initialRunning?: RunningTurn | null;
  /** Fires when the server confirms a conversation (first answer, stop), even once the person has left. */
  onConversationChange?: (conversationId: string, turns: ChatTurnState[]) => void;
  /** Fires when a new chat's first turn starts in the conversation Brain just created. */
  onConversationStarted?: (conversationId: string, question: string) => void;
  /** Fires when Retry finds its question in another chat than the open one: that chat shows it, this one stays as it is. */
  onOtherChat?: (conversationId: string, question: string) => void;
  /** Fires when a new chat's first question ends after its page was left, with the chat it made, if any. */
  onLeftEnded?: (requestId: string, conversationId: string | null) => void;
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
    // Asked again, a question can search every document: once an admin answered the request for it.
    scopeDocumentId: stored.scopeDocumentId,
    scopeHidden: stored.scopeHidden,
    scopeTitle: stored.scopeTitle,
    approval: local.approval ?? stored.approval,
    documentRequested: local.documentRequested || stored.documentRequested || false,
    requestOutcome: stored.requestOutcome ?? local.requestOutcome,
    closestDocuments: stored.closestDocuments,
    // Removed here since that copy was read.
    file: local.file?.state === "deleted" ? local.file : stored.file,
    answer:
      local.answer && stored.answer
        ? {
            ...local.answer,
            retrieval: { ...local.answer.retrieval, results: stored.answer.retrieval.results },
          }
        : local.answer,
  };
}

/** A running turn, as this page follows it. */
type FollowedTurn = RunningTurn & {
  /** Its reply is on its way to this page. Any other turn (a reload, a revisit, a lost reply) ends in the stored chat. */
  awaited: boolean;
  /** When to stop waiting for its end and ask Brain what became of it. */
  checkAt: number;
};

/** How long a question may take to reach Brain before a reopened chat calls it lost. */
const UNSTORED_MS = 30_000;
/** Brain still names a turn as running: when to ask again, after its last step and after no such step. */
const RECHECK_ENDED_MS = 2_000;
const RECHECK_MS = 60_000;

function followed(running: RunningTurn): FollowedTurn {
  const startedAt = clockStart(running.startedAt, Date.now());
  return { ...running, startedAt, awaited: false, checkAt: startedAt + RUNNING_TURN_MAX_AGE_MS };
}

/** The card a running or finished turn stands in for: its own, whose reply was lost, or the one it retries. */
function cardFor(turns: ChatTurnState[], { requestId, retryOf }: Pick<RunningTurn, "requestId" | "retryOf">) {
  return (
    turns.find((turn) => turn.requestId === requestId) ??
    turns.find(
      (turn) => retryOf && (turn.id === retryOf || messageIdOf(turn) === retryOf || turn.replaces?.includes(retryOf)),
    )
  );
}

/**
 * The chat with a turn's outcome in its card's place, or where the running turn stood when it has none (any more). A
 * card for the same request is an outcome that was wrong: when Brain said where the turn stands, that place counts.
 */
function place(turns: ChatTurnState[], turn: ChatTurnState, running: RunningTurn, failedId?: string): ChatTurnState[] {
  const card = cardFor(turns, running);
  const failed = card && (failedId ?? messageIdOf(card));
  const outcome = card ? { ...turn, replaces: [...(card.replaces ?? []), ...(failed ? [failed] : [])] } : turn;
  if (card && !(running.before && card.requestId === running.requestId)) {
    return turns.map((prior) => (prior === card ? outcome : prior));
  }
  const others = turns.filter((prior) => prior !== card);
  const at = runningIndex(others, running);
  return [...others.slice(0, at), outcome, ...others.slice(at)];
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
    // Retried here since this copy was read: the retry is the newer one. One this copy has too stands in its own place.
    const retry = known
      ? undefined
      : current.find((local) => local.replaces?.includes(turn.id) && !stored.some(({ id }) => id === messageIdOf(local)));
    placed.add(known ?? retry);
    if (!known) return retry ?? turn;
    // Brain doesn't store what was read before a turn failed: this view keeps it.
    const { id, shownEarly } = known;
    return { ...turn, id, ...(shownEarly ? { shownEarly } : {}), ...patched.get(id) };
  });
  // A retry refused as busy ran nothing: once Brain no longer lists what it retried, a newer attempt has its place.
  const outdated = (turn: ChatTurnState) => turn.errorCode === "RATE_LIMITED" && Boolean(turn.replaces?.length);
  return [
    ...settled,
    ...current.filter((turn) => turn.id.startsWith("turn_") && !placed.has(turn) && !outdated(turn)),
  ];
}

/**
 * What became of a request whose reply was lost, in the chat Brain stored it in, or null when Brain never got it. Throws
 * when that can't be read.
 */
async function readLost(requestId: string, replaces: string[] | undefined, load: LoadConversationAction) {
  const found = await findTurn(requestId);
  if (!found) return null;
  const loaded = await load(found.conversationId);
  if (!loaded.ok) throw new Error(loaded.error.message);
  const chat = loaded.data;
  // Itself, or the failure it retried when it ran nothing.
  const stored =
    chat.turns.find((turn) => turn.requestId === requestId) ?? chat.turns.find((turn) => replaces?.includes(turn.id));
  const running = chat.running;
  return {
    chat,
    /** Its failure, to retry. */
    failedId: stored && !stored.answer ? stored.id : null,
    /** Running, answered, or in the hands of a newer attempt at the same question: the chat shows it. */
    shown:
      (running && (running.requestId === requestId || (stored && running.retryOf === stored.id))) ||
      (stored ? Boolean(stored.answer) : isOver(found)),
  };
}

/** Brain says this request ended. When its chat doesn't list it either, a newer attempt replaced it. */
const isOver = (found: Awaited<ReturnType<typeof findTurn>>) => found?.stage === "done" || found?.stage === "failed";

/**
 * One chat session: submit, retry, stop, the turn's live steps, cancel and
 * the abandoned-conversation guard. The awaited ask action is the only source
 * of a fresh answer; live steps only move the status line. A turn with no ask
 * to await (after a reload, a revisit or a lost reply), and one that says
 * nothing for too long, ends in `conclude`, which reads the stored chat.
 */
export function useChatTurn({
  askAction,
  cancelAction,
  loadConversation,
  initialTurns = [],
  initialConversationId = null,
  scopeDocumentId = null,
  assumePrincipalId = null,
  initialRunning = null,
  onConversationChange,
  onConversationStarted,
  onOtherChat,
  onLeftEnded,
  onNavigate,
  follow = followTurn,
  poll = pollTurn,
}: UseChatTurnOptions) {
  const [turns, setTurns] = useState<ChatTurnState[]>(() => withMessageIds(initialTurns));
  const [conversationId, setConversationId] = useState<string | null>(
    initialConversationId,
  );
  /** The question being answered: a turn the page reattached to shows from the first frame. The ref is never a render behind. */
  const [running, setRunning] = useState<FollowedTurn | null>(() =>
    initialRunning && initialConversationId ? followed(initialRunning) : null,
  );
  const runningRef = useRef(running);
  const follows = useCallback((next: FollowedTurn | null) => {
    runningRef.current = next;
    setRunning(next);
  }, []);
  const pendingRequestId = running?.requestId ?? null;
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
  /** The paragraphs the running turn has shown: its turn keeps them, however it ends. */
  const shownRef = useRef<{ requestId: string; paragraphs: LiveParagraph[] } | null>(null);
  const shownBy = useCallback((requestId: string): Pick<ChatTurnState, "shownEarly"> => {
    const shown = shownRef.current;
    return shown?.requestId === requestId && shown.paragraphs.length > 0 ? { shownEarly: shown.paragraphs } : {};
  }, []);
  /** The running turn's chat in the rail's answering set, while this session follows it. */
  const answeringRef = useRef<{ conversationId: string; requestId: string } | null>(null);
  const latest = useRef({ turns, conversationId, onConversationChange, onConversationStarted, onOtherChat, onLeftEnded, onNavigate, loadConversation });
  useEffect(() => {
    latest.current = { turns, conversationId, onConversationChange, onConversationStarted, onOtherChat, onLeftEnded, onNavigate, loadConversation };
  });

  const markTurnAnswering = useCallback((id: string, requestId: string) => {
    answeringRef.current = { conversationId: id, requestId };
    markAnswering(id, requestId);
  }, []);

  /** `lost`: its reply never came, so the turn may still run. */
  const endTurnAnswering = useCallback((requestId: string | null, lost = false) => {
    const current = answeringRef.current;
    if (current && (requestId === null || current.requestId === requestId)) {
      answeringRef.current = null;
      endAnswering(current.conversationId, current.requestId, lost);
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
    if (initialRunning && initialConversationId) {
      markTurnAnswering(initialConversationId, initialRunning.requestId);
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

  /** A turn that ended here. */
  const cardOf = useCallback(
    ({ requestId, question, repeatOf, chatFileId, scopeDocumentId, scopeHidden }: RunningTurn, outcome: Partial<ChatTurnState>): ChatTurnState => {
      turnSeq.current += 1;
      return {
        id: `turn_${turnSeq.current}`,
        requestId,
        question,
        answer: null,
        error: null,
        repeatOf,
        chatFileId,
        scopeDocumentId,
        scopeHidden,
        ...shownBy(requestId),
        ...outcome,
      };
    },
    [shownBy],
  );

  /** The chat as Brain has it now, or null when it can't be read. */
  const readStored = useCallback(async (id: string | null | undefined): Promise<ConversationView | null> => {
    const load = latest.current.loadConversation;
    if (!id || !load) return null;
    try {
      const loaded = await load(id);
      return loaded.ok ? loaded.data : null;
    } catch {
      return null;
    }
  }, []);

  /** Follows the turn Brain says is running in the chat, or none. */
  const takeOver = useCallback(
    ({ id, running: next }: Pick<ConversationView, "id" | "running">) => {
      endTurnAnswering(null);
      follows(next ? followed(next) : null);
      if (next) markTurnAnswering(id, next.requestId);
    },
    [endTurnAnswering, follows, markTurnAnswering],
  );

  /**
   * Settles the chat on what Brain has stored, keeping turns only this view knows. `follow` also takes over Brain's word
   * on the running turn; it's false once the person asked something here, whose turn is newer.
   */
  const settle = useCallback(
    (stored: ConversationView, follow: boolean) => {
      const patched = new Map(patches.current);
      setTurns((current) => mergeStored(current, stored, patched));
      const turn = runningRef.current;
      if (turn && stored.running?.requestId === turn.requestId) {
        // Another tab may have asked something since: this one stands above it.
        follows({ ...turn, before: stored.running.before });
        return;
      }
      if (!follow || (!stored.running && !turn)) return;
      if (turn && !stored.turns.some(({ requestId }) => requestId === turn.requestId)) {
        // Sent just before this read: Brain may not have it yet.
        follows({ ...turn, checkAt: Math.min(turn.checkAt, Date.now() + UNSTORED_MS) });
        return;
      }
      takeOver(stored);
    },
    [follows, takeOver],
  );

  /**
   * The one end of a turn whose reply doesn't come: the stored chat says what became of it. `end` is how its live steps
   * said it ended, or null when they never did. A turn Brain doesn't have, or can't be asked about, becomes a card whose
   * Retry looks for it first. One a newer attempt replaced, in another tab, leaves none: the chat shows that attempt.
   */
  const conclude = useCallback(
    async (requestId: string, end: LiveTurn["end"]) => {
      const guardToken = guard.current;
      const id = latest.current.conversationId;
      const view = await readStored(id);
      const isIt = (candidate: { requestId?: string }) => candidate.requestId === requestId;
      const stored = view?.turns.find(isIt);
      const runs = view?.running?.requestId === requestId;
      const replaced = view && !stored && !runs ? isOver(await findTurn(requestId).catch(() => null)) : false;
      const turn = runningRef.current;
      if (guard.current !== guardToken || turn?.requestId !== requestId) return;
      if (runs) {
        follows({ ...turn, before: view?.running?.before, checkAt: Date.now() + (end ? RECHECK_ENDED_MS : RECHECK_MS) });
        return;
      }
      // A reply that still comes is about a turn that's over here.
      if (turn.awaited) guard.current += 1;
      const patched = new Map(patches.current);
      const card =
        stored || replaced
          ? null
          : cardOf(
              turn,
              end === "done" && !view
                ? { error: "The answer finished, but it couldn't be loaded. Reload the page to see it.", errorRetryable: false }
                : { error: "Could not generate an answer." },
            );
      setTurns((current) => {
        const settle = (cards: ChatTurnState[]) => (view ? mergeStored(cards, view, patched) : cards);
        if (card) return place(settle(current), card, turn);
        // The card it stood in for goes, unless it's the stored turn's own.
        const stoodFor = cardFor(current, turn);
        return settle(current.filter((shown) => shown !== stoodFor || (stored && isIt(shown)))).map((shown) =>
          isIt(shown) ? { ...shown, ...shownBy(requestId) } : shown,
        );
      });
      // A Retry that found this turn running hid its failed card, which is now the answer.
      if (end === "done" && stored) setFreshTurnId((latest.current.turns.find(isIt) ?? stored).id);
      takeOver({ id: view?.id ?? "", running: view?.running });
    },
    [cardOf, follows, readStored, shownBy, takeOver],
  );

  // The end of a turn whose worker died never comes.
  useEffect(() => {
    if (!running) return;
    const timer = setTimeout(() => void conclude(running.requestId, null), running.checkAt - Date.now());
    return () => clearTimeout(timer);
  }, [conclude, running]);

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
      heardFrom(requestId);
      shownRef.current = { requestId, paragraphs: view.paragraphs };
      setLive({ requestId, view });
      if (next.end && !ended) {
        ended = true;
        if (runningRef.current?.requestId === requestId && !runningRef.current.awaited) {
          void conclude(requestId, next.end);
        }
      }
    };
    const startedIn = (id: string) => {
      // The answer can win the race with its first step: its turn is over then, and nothing would clear the dot.
      const turn = runningRef.current;
      if (turn?.requestId !== requestId || answeringRef.current) return;
      markTurnAnswering(id, requestId);
      if (turn.awaited) learnChat(id, turn.question);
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
  }, [conclude, endTurnAnswering, follow, learnChat, markTurnAnswering, pendingRequestId, poll, pollable]);

  const patchTurn = useCallback((turnId: string, patch: Partial<ChatTurnState>) => {
    patches.current.set(turnId, { ...patches.current.get(turnId), ...patch });
    setTurns((current) =>
      current.map((turn) => (turn.id === turnId ? { ...turn, ...patch } : turn)),
    );
  }, []);

  /** Best effort: stored latency, passage count and catalog titles for a finished turn. */
  const enrich = useCallback(
    async (turnId: string, assistantMessageId: string, backendConversationId: string, guardToken: number) => {
      const view = await readStored(backendConversationId);
      const stored = view?.turns.find((turn) => turn.id === assistantMessageId);
      if (!stored || guard.current !== guardToken) return;
      setTurns((current) =>
        current.map((turn) =>
          turn.id === turnId ? mergeStoredTurn(turn, stored as ChatTurnState) : turn,
        ),
      );
    },
    [readStored],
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
        /** The chat's own file. A saved question, retried or asked again, keeps the one it had. */
        chatFileId?: string;
        /** Null asks every document, also in a new chat scoped to one. */
        scopeDocumentId?: string | null;
        /** The saved question asked again is about a document the page isn't told: Brain says what became of it. */
        scopeHidden?: ChatTurnState["scopeHidden"];
        /** The chat it's in, when this view has only just learned it. */
        chat?: string;
      } = {},
    ) => {
      const question = rawValue.trim();
      if (!question || runningRef.current) {
        return;
      }
      const guardToken = guard.current;
      const chat = options.chat ?? conversationId;
      const requestId = createId();
      const now = Date.now();
      const turn: FollowedTurn = {
        requestId,
        question,
        startedAt: now,
        retryOf: options.replaceTurnId,
        repeatOf: options.repeatOf,
        chatFileId: options.retryOfMessageId || options.repeatOf ? undefined : options.chatFileId,
        scopeDocumentId:
          (options.scopeDocumentId === undefined && chat === null ? scopeDocumentId : options.scopeDocumentId) ?? undefined,
        scopeHidden: options.scopeHidden,
        awaited: true,
        checkAt: now + RUNNING_TURN_MAX_AGE_MS,
      };

      lastAsked.current = requestId;
      setStopError(null);
      follows(turn);
      if (chat) {
        markTurnAnswering(chat, requestId);
      }
      const result = await askAction({
        question,
        conversationId: chat,
        requestId,
        ...(assumePrincipalId ? { assumePrincipalId } : {}),
        ...(options.retryOfMessageId ? { retryOfMessageId: options.retryOfMessageId } : {}),
        repeatOfMessageId: options.repeatOf,
        ...(turn.chatFileId ? { chatFileId: turn.chatFileId } : {}),
        ...(turn.scopeDocumentId ? { scopeDocumentId: turn.scopeDocumentId } : {}),
      }).catch((): Awaited<ReturnType<AskAction>> => ({
        ok: false,
        error: { code: "INTERNAL_ERROR", message: "Could not generate an answer.", retryable: true },
      }));
      const lost = !result.ok && result.error.code === "INTERNAL_ERROR" && !result.error.turn;
      if (guard.current !== guardToken) {
        // The person left before the first step named the new chat: the rail lists it now.
        const id = result.ok ? result.data.conversationId : result.error.turn?.conversationId;
        if (left.current && latest.current.conversationId === null) {
          if (id) latest.current.onConversationChange?.(id, [{ id: requestId, question, answer: null, error: null }]);
          latest.current.onLeftEnded?.(requestId, id ?? null);
        }
        if (chat) endAnswering(chat, requestId, lost);
        return;
      }
      endTurnAnswering(requestId, lost);
      // A reread may have said what was asked since. (The check above left the ref's type at null.)
      const { before } = (runningRef.current as FollowedTurn | null) ?? turn;
      // Among the turns as they are by then: a vote made meanwhile stays, and a card a reread dropped has no place left.
      const placed = (ended: ChatTurnState) => (current: ChatTurnState[]) =>
        place(current, ended, { ...turn, before }, options.retryOfMessageId);
      follows(null);

      if (!result.ok) {
        const { code, message, retryable, turn: storedTurn, limit } = result.error;
        const cancelled = code === "CANCELLED";
        // Brain stored the failed turn (in a conversation it may have just
        // created): keep both ids so Retry and the next question stay in it.
        const placeFailed = placed(
          cardOf(turn, {
            error: cancelled ? null : message,
            errorRetryable: retryable,
            ...(cancelled ? {} : { errorCode: code }),
            ...(limit ? { limit } : {}),
            ...(storedTurn ? { messageId: storedTurn.assistantMessageId } : {}),
            cancelled,
          }),
        );
        setTurns(placeFailed);
        if (storedTurn && chat === null) {
          // List the new conversation in the sidebar; a failure never navigates.
          setConversationId(storedTurn.conversationId);
          latest.current.onConversationChange?.(storedTurn.conversationId, placeFailed(latest.current.turns));
        }
        if (code === "RATE_LIMITED") {
          // Another question is still being answered in this chat, and this view didn't show it.
          const view = await readStored(chat);
          if (view && guard.current === guardToken && lastAsked.current === requestId) settle(view, true);
        }
        return;
      }

      const data = result.data as GroundedAnswerResponse &
        Pick<ChatTurnState, "approval" | "closestDocuments" | "file" | "assumedPerson" | "adminDiagnostic">;
      const newTurn = cardOf(turn, {
        answer: result.data,
        ...(data.approval ? { approval: data.approval } : {}),
        ...(data.closestDocuments ? { closestDocuments: data.closestDocuments } : {}),
        ...(data.file ? { file: data.file } : {}),
        ...(data.assumedPerson ? { assumedPerson: data.assumedPerson } : {}),
        ...(data.adminDiagnostic ? { adminDiagnostic: data.adminDiagnostic } : {}),
      });
      setTurns(placed(newTurn));
      setFreshTurnId(newTurn.id);
      const backendConversationId = result.data.conversationId ?? chat;
      if (backendConversationId) {
        setConversationId(backendConversationId);
        latest.current.onConversationChange?.(backendConversationId, placed(newTurn)(latest.current.turns));
        latest.current.onNavigate?.(backendConversationId);
        if (result.data.assistantMessageId) {
          void enrich(newTurn.id, result.data.assistantMessageId, backendConversationId, guardToken);
        }
      }
    },
    [
      askAction,
      assumePrincipalId,
      cardOf,
      conversationId,
      endTurnAnswering,
      enrich,
      follows,
      markTurnAnswering,
      readStored,
      scopeDocumentId,
      settle,
    ],
  );

  const stop = useCallback(async () => {
    const turn = runningRef.current;
    if (!cancelAction || !turn || isStopping) {
      return;
    }
    setStopError(null);
    setIsStopping(true);
    const guardToken = guard.current;
    const asked = lastAsked.current;
    let result: Awaited<ReturnType<CancelAction>> | null = null;
    try {
      result = await cancelAction(turn.requestId);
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
    endTurnAnswering(turn.requestId);
    const { conversationId: chat, runId } = result.data;
    const stopped = cardOf(turn, { cancelled: true, messageId: runId });
    const withStopped = (current: ChatTurnState[]) => place(current, stopped, turn);
    latest.current.onConversationChange?.(chat, withStopped(latest.current.turns));
    if (left) return;
    guard.current += 1;
    setTurns(withStopped);
    if (runningRef.current?.requestId === turn.requestId) follows(null);
    setConversationId(chat);
    latest.current.onNavigate?.(chat);
  }, [cancelAction, cardOf, endTurnAnswering, follows, isStopping]);

  /**
   * Retry. A failed or stopped turn re-runs its saved question through
   * retryOfMessageId and takes the failed turn's place. One whose connection
   * was lost may still be running or have finished in Brain, itself or in a
   * newer attempt: that shows instead, and nothing is asked twice. An answered
   * turn is asked again as a new turn, which Brain reads where the answered one
   * stands.
   */
  const retryTurn = useCallback(
    async (turnId: string) => {
      const turn = turns.find((candidate) => candidate.id === turnId);
      if (!turn || runningRef.current) {
        return;
      }
      const { scopeDocumentId, scopeHidden, requestId } = turn;
      if (turn.answer) {
        await submit(turn.question, { repeatOf: messageIdOf(turn) ?? undefined, scopeDocumentId, scopeHidden });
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
          lost = await readLost(requestId, turn.replaces, loadConversation);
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
          if (conversationId !== null && conversationId !== lost.chat.id) {
            // The next question opened a chat of its own before this one's was known.
            latest.current.onOtherChat?.(lost.chat.id, turn.question);
            return;
          }
          chat = lost.chat.id;
          if (conversationId === null) learnChat(chat, turn.question);
          if (lost.shown) {
            const listed = [...lost.chat.turns, lost.chat.running].some((stored) => stored?.requestId === requestId);
            // A newer attempt has this card's place.
            if (!listed) setTurns((current) => current.filter((local) => local.id !== turn.id));
            settle(lost.chat, true);
            if (lost.chat.running?.requestId !== requestId) setFreshTurnId(turn.id);
            return;
          }
          failedId = lost.failedId;
        }
        // This attempt left no failure in Brain: the one it retried still stands.
        failedId ??= turn.replaces?.at(-1) ?? null;
      }
      await submit(turn.question, {
        ...(failedId ? { retryOfMessageId: failedId } : { repeatOf: turn.repeatOf }),
        replaceTurnId: turn.id,
        chatFileId: turn.chatFileId,
        scopeDocumentId,
        scopeHidden,
        chat,
      });
    },
    [assumePrincipalId, conversationId, learnChat, loadConversation, settle, submit, turns],
  );

  /**
   * Asks a failed question again as a new one, in its place, about this document or every one (null), with this file or none. Not as a retry: Brain would use the
   * document and the file its saved question had, and one of those is what's gone.
   */
  const askAnew = useCallback(
    async (turnId: string, { scopeDocumentId, chatFileId }: { scopeDocumentId: string | null; chatFileId?: string }) => {
      const turn = turns.find((candidate) => candidate.id === turnId);
      if (!turn) return;
      await submit(turn.question, { replaceTurnId: turn.id, scopeDocumentId, chatFileId });
    },
    [submit, turns],
  );

  /** New chat: drop the transcript and any in-flight answer. */
  const reset = useCallback(() => {
    guard.current += 1;
    handOffAnswering();
    follows(null);
    setTurns([]);
    setConversationId(null);
    setStopError(null);
    setIsStopping(false);
  }, [follows, handOffAnswering]);

  const shownLive: LiveTurn | null = pendingRequestId
    ? live?.requestId === pendingRequestId
      ? live.view
      : EMPTY_LIVE_TURN
    : null;

  return {
    turns,
    conversationId,
    /** The question being answered, for the next visit to this chat, or null. */
    running,
    pendingQuestion: running?.question ?? null,
    pendingRequestId,
    /** The card the running turn stands in for: the one it retries, or its own, whose reply was lost. */
    retryingTurnId: running ? (cardFor(turns, running)?.id ?? null) : null,
    /** The running turn's live steps (empty until the server takes the send), or null when none runs. */
    live: shownLive,
    /** When the running turn's clock started, or null. */
    startedAt: running?.startedAt ?? null,
    freshTurnId,
    isStopping,
    stopError,
    submit,
    askAnew,
    retryTurn,
    patchTurn,
    stop,
    settle,
    reset,
  };
}
