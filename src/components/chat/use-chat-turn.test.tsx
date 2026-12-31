import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ConversationView } from "@/lib/contracts/chat";
import type { GroundedAnswerResponse } from "@/lib/rag/grounded-answer";
import { actionSuccess, type ActionResult } from "@/lib/rag/app-errors";

import { RUNNING_TURN_MAX_AGE_MS, type TurnEvent, type TurnEventStep } from "@/lib/cf/turn-events";

import { answeringChats, resetAnswering, seedAnswering } from "./answering-store";
import { EMPTY_LIVE_TURN } from "./live-turn";
import type { FollowTurnOptions, PollTurnOptions } from "./turn-feed";
import { runningIndex, type ChatTurnState } from "./turn-model";
import { useChatTurn, type AskAction, type CancelAction, type LoadConversationAction, type StoppedTurn } from "./use-chat-turn";

const answer: GroundedAnswerResponse = {
  question: "Can customers return opened products?",
  answer: "Opened products may be returned within 30 days. [1]",
  answerModel: "model",
  structuredAnswer: {
    answerType: "grounded",
    paragraphs: [
      { text: "Opened products may be returned within 30 days.", citations: ["[1]"] },
    ],
  },
  retrieval: {
    embeddingModel: "embed",
    embeddingDimensions: 1024,
    results: [],
  },
  conversationId: "conversation-1",
};

/** What GET /api/turns/:id says about the request a Retry asks after: the chat it's in, or null (never got it). */
function brainFinds(conversationId: string | null, stage = "done") {
  const fetcher = vi.fn<(url: string) => Promise<Response>>(async () =>
    conversationId ? Response.json({ stage, conversationId }) : new Response("not found", { status: 404 }),
  );
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}

const never = () => new Promise<ActionResult<GroundedAnswerResponse>>(() => undefined);

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("useChatTurn failures first", () => {
  it("ignores an empty question and never calls the action", async () => {
    const askAction = vi.fn(never);
    const { result } = renderHook(() => useChatTurn({ askAction }));
    await act(async () => {
      await result.current.submit("   ");
    });
    expect(askAction).not.toHaveBeenCalled();
    expect(result.current.pendingQuestion).toBeNull();
  });

  it("blocks a second submit while a turn is pending", async () => {
    const askAction = vi.fn(never);
    const { result } = renderHook(() => useChatTurn({ askAction }));
    act(() => {
      void result.current.submit("first");
    });
    await act(async () => {
      await result.current.submit("second");
    });
    expect(askAction).toHaveBeenCalledTimes(1);
  });

  it("turns a rejected action into an error turn that can be retried", async () => {
    const askAction = vi
      .fn()
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce(actionSuccess(answer));
    const { result } = renderHook(() => useChatTurn({ askAction }));
    await act(async () => {
      await result.current.submit("question");
    });
    expect(result.current.turns).toHaveLength(1);
    expect(result.current.turns[0].error).toBe("Could not generate an answer.");
    expect(result.current.pendingQuestion).toBeNull();

    await act(async () => {
      await result.current.submit("question");
    });
    expect(result.current.turns).toHaveLength(2);
    expect(result.current.turns[1].answer).not.toBeNull();
  });

  it("keeps a retryable failure flag and maps CANCELLED to a cancelled turn", async () => {
    const askAction = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        error: { code: "PROVIDER_TEMPORARY", message: "Try again.", retryable: true },
      })
      .mockResolvedValueOnce({
        ok: false,
        error: { code: "CANCELLED", message: "Stopped.", retryable: false },
      });
    const { result } = renderHook(() => useChatTurn({ askAction }));
    await act(async () => {
      await result.current.submit("one");
    });
    expect(result.current.turns[0]).toMatchObject({
      error: "Try again.",
      errorRetryable: true,
    });
    await act(async () => {
      await result.current.submit("two");
    });
    expect(result.current.turns[1]).toMatchObject({ cancelled: true, error: null });
  });

  it("keeps a question a daily limit refused, and asks it as new once it can be", async () => {
    brainFinds(null);
    const limit = { scope: "person" as const, opensAt: 1_798_761_600_000 };
    const askAction = vi.fn<AskAction>()
      .mockResolvedValueOnce({ ok: false, error: { code: "DAILY_LIMIT", message: "Used up.", retryable: false, limit } })
      .mockResolvedValueOnce({ ok: true, data: answer });
    const { result } = renderHook(() => useChatTurn({ askAction, loadConversation: vi.fn() }));
    await act(async () => {
      await result.current.submit("How do returns work?");
    });
    expect(result.current.turns).toMatchObject([{ question: "How do returns work?", errorCode: "DAILY_LIMIT", limit }]);
    await act(async () => {
      await result.current.retryTurn(result.current.turns[0].id);
    });
    expect(askAction.mock.calls[1][0]).toMatchObject({ question: "How do returns work?" });
    expect(askAction.mock.calls[1][0].retryOfMessageId).toBeUndefined();
    expect(result.current.turns).toMatchObject([{ answer: { conversationId: "conversation-1" } }]);
    expect(result.current.turns[0].limit).toBeUndefined();
  });

  it("retries a failed first turn inside the conversation Brain already created", async () => {
    const askAction = vi
      .fn<AskAction>()
      .mockResolvedValueOnce({
        ok: false,
        error: {
          code: "PROVIDER_TEMPORARY",
          message: "The knowledge base is unavailable. Try the question again in a new turn.",
          retryable: true,
          turn: { conversationId: "conversation-1", assistantMessageId: "msg-failed" },
        },
      })
      .mockResolvedValue(actionSuccess(answer));
    const onConversationChange = vi.fn();
    const onNavigate = vi.fn();
    const { result } = renderHook(() => useChatTurn({ askAction, onConversationChange, onNavigate }));
    await act(async () => {
      await result.current.submit("first");
    });
    expect(result.current.conversationId).toBe("conversation-1");
    expect(result.current.turns[0]).toMatchObject({ messageId: "msg-failed", errorCode: "PROVIDER_TEMPORARY" });
    // The sidebar lists the conversation Brain created; a failure never navigates.
    expect(onConversationChange).toHaveBeenCalledWith(
      "conversation-1",
      [expect.objectContaining({ question: "first", answer: null })],
    );
    expect(onNavigate).not.toHaveBeenCalled();

    await act(async () => {
      await result.current.retryTurn(result.current.turns[0].id);
    });
    expect(askAction).toHaveBeenLastCalledWith(
      expect.objectContaining({ retryOfMessageId: "msg-failed", conversationId: "conversation-1" }),
    );
    expect(result.current.turns).toHaveLength(1);

    await act(async () => {
      await result.current.submit("second");
    });
    expect(askAction).toHaveBeenLastCalledWith(
      expect.objectContaining({ question: "second", conversationId: "conversation-1" }),
    );
  });

  it("drops an answer that lands after the chat was reset", async () => {
    let resolveAsk: (value: ActionResult<GroundedAnswerResponse>) => void = () => {};
    const askAction = vi.fn(
      () =>
        new Promise<ActionResult<GroundedAnswerResponse>>((resolve) => {
          resolveAsk = resolve;
        }),
    );
    const onNavigate = vi.fn();
    const onConversationChange = vi.fn();
    const { result } = renderHook(() =>
      useChatTurn({ askAction, onNavigate, onConversationChange }),
    );
    act(() => {
      void result.current.submit("question");
    });
    act(() => result.current.reset());
    await act(async () => {
      resolveAsk(actionSuccess(answer));
    });
    expect(result.current.turns).toEqual([]);
    expect(result.current.pendingQuestion).toBeNull();
    expect(onNavigate).not.toHaveBeenCalled();
    expect(onConversationChange).not.toHaveBeenCalled();
  });

  it("drops an answer that lands after the hook unmounted", async () => {
    let resolveAsk: (value: ActionResult<GroundedAnswerResponse>) => void = () => {};
    const askAction = vi.fn(
      () =>
        new Promise<ActionResult<GroundedAnswerResponse>>((resolve) => {
          resolveAsk = resolve;
        }),
    );
    const onNavigate = vi.fn();
    const { result, unmount } = renderHook(() => useChatTurn({ askAction, onNavigate }));
    act(() => {
      void result.current.submit("question");
    });
    unmount();
    await act(async () => {
      resolveAsk(actionSuccess(answer));
    });
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it("reports a stop failure without cancelling the turn", async () => {
    const cancelAction = vi.fn(async () => ({
      ok: false as const,
      error: { code: "INTERNAL_ERROR" as const, message: "Could not stop.", retryable: true },
    }));
    const { result } = renderHook(() =>
      useChatTurn({ askAction: vi.fn(never), cancelAction }),
    );
    act(() => {
      void result.current.submit("question");
    });
    await act(async () => {
      await result.current.stop();
    });
    expect(result.current.stopError).toBe("Could not stop.");
    expect(result.current.pendingQuestion).toBe("question");
    expect(result.current.isStopping).toBe(false);
  });
});

const answeringNow = () => [...answeringChats()];

/** Stand-ins for the event feed and the polled fallback: the test plays the server's side. */
function liveSeams() {
  const feeds: Array<{ requestId: string; options: FollowTurnOptions; stop: ReturnType<typeof vi.fn> }> = [];
  const polls: Array<{ requestId: string; options: PollTurnOptions; stop: ReturnType<typeof vi.fn> }> = [];
  const follow = vi.fn((requestId: string, options: FollowTurnOptions) => {
    const stop = vi.fn();
    feeds.push({ requestId, options, stop });
    return stop;
  });
  const poll = vi.fn((requestId: string, options: PollTurnOptions) => {
    const stop = vi.fn();
    polls.push({ requestId, options, stop });
    return stop;
  });
  let seq = 0;
  const emit = (step: TurnEventStep) =>
    act(() => {
      seq += 1;
      feeds[feeds.length - 1].options.onEvent({ ...step, seq, at: Date.now() } as TurnEvent);
    });
  return { follow, poll, feeds, polls, emit };
}

describe("useChatTurn live steps", () => {
  afterEach(() => resetAnswering());

  it("follows the turn's events by its request id and shows the newest step", async () => {
    const seams = liveSeams();
    const askAction = vi.fn<AskAction>(never);
    const onConversationStarted = vi.fn();
    const { result } = renderHook(() =>
      useChatTurn({ askAction, follow: seams.follow, poll: seams.poll, onConversationStarted }),
    );
    act(() => {
      void result.current.submit("How does leave work?");
    });
    expect(result.current.live).toEqual(EMPTY_LIVE_TURN);
    expect(result.current.startedAt).not.toBeNull();
    const requestId = askAction.mock.calls[0][0].requestId;
    expect(seams.feeds.map((feed) => feed.requestId)).toEqual([requestId]);

    seams.emit({ kind: "started", conversationId: "c-new" });
    expect(onConversationStarted).toHaveBeenCalledWith("c-new", "How does leave work?");
    seams.emit({ kind: "searching", documents: 42 });
    seams.emit({ kind: "sources", count: 2, titles: ["Leave Policy", "Payroll Calendar"] });
    expect(result.current.live).toMatchObject({
      step: "sources",
      documents: 42,
      sources: { count: 2, titles: ["Leave Policy", "Payroll Calendar"] },
    });
  });

  it("a first step that arrives just after the answer leaves no answering dot behind", async () => {
    const seams = liveSeams();
    const onConversationStarted = vi.fn();
    const askAction = async () => actionSuccess(answer);
    const { result } = renderHook(() =>
      useChatTurn({ askAction, follow: seams.follow, poll: seams.poll, onConversationStarted }),
    );
    let sent: Promise<void> = Promise.resolve();
    act(() => void (sent = result.current.submit("q")));
    await act(async () => {
      await sent;
      // React hasn't rendered the end yet, so the turn is still followed.
      seams.feeds[0].options.onEvent({ kind: "started", conversationId: "conversation-1", seq: 1, at: 1 });
    });
    expect(result.current.turns).toHaveLength(1);
    expect(answeringChats().size).toBe(0);
    expect(onConversationStarted).not.toHaveBeenCalled();
  });

  it("opens one feed per turn and never polls while the stream is healthy", () => {
    const seams = liveSeams();
    const { result } = renderHook(() =>
      useChatTurn({ askAction: vi.fn(never), follow: seams.follow, poll: seams.poll }),
    );
    act(() => {
      void result.current.submit("q");
    });
    seams.emit({ kind: "started" });
    seams.emit({ kind: "searching", documents: 3 });
    seams.emit({ kind: "reading", passages: 4 });
    seams.emit({ kind: "writing" });
    expect(seams.follow).toHaveBeenCalledTimes(1);
    expect(seams.poll).not.toHaveBeenCalled();
  });

  it("falls back to the poll when the stream can't be read, and the poll only moves forward", () => {
    const seams = liveSeams();
    const { result } = renderHook(() =>
      useChatTurn({ askAction: vi.fn(never), follow: seams.follow, poll: seams.poll }),
    );
    act(() => {
      void result.current.submit("q");
    });
    seams.emit({ kind: "reading", passages: 8 });
    act(() => seams.feeds[0].options.onFallback());
    expect(seams.polls).toHaveLength(1);
    act(() => void seams.polls[0].options.onBody({ stage: "searching", readableDocuments: 30 }));
    expect(result.current.live?.step).toBe("reading");
    let ended = false;
    act(() => {
      ended = seams.polls[0].options.onBody({ stage: "writing" });
    });
    expect(ended).toBe(false);
    expect(result.current.live?.step).toBe("writing");
  });

  it("never lets a terminal step complete the answer: only the ask's own result does", () => {
    const seams = liveSeams();
    const { result } = renderHook(() =>
      useChatTurn({ askAction: vi.fn(never), follow: seams.follow, poll: seams.poll }),
    );
    act(() => {
      void result.current.submit("q");
    });
    seams.emit({ kind: "done" });
    expect(result.current.pendingQuestion).toBe("q");
    expect(result.current.turns).toEqual([]);
  });

  it("gives View as live steps but never polls, and sends the person's id", async () => {
    const seams = liveSeams();
    const askAction = vi.fn<AskAction>(never);
    const { result } = renderHook(() =>
      useChatTurn({ askAction, assumePrincipalId: "priya", follow: seams.follow, poll: seams.poll }),
    );
    act(() => {
      void result.current.submit("question");
    });
    seams.emit({ kind: "searching", documents: 12 });
    expect(result.current.live?.step).toBe("searching");
    act(() => seams.feeds[0].options.onFallback());
    expect(seams.poll).not.toHaveBeenCalled();
    expect(askAction).toHaveBeenCalledWith(expect.objectContaining({ assumePrincipalId: "priya" }));
  });

  it("stops following when the answer lands or the hook unmounts", async () => {
    const seams = liveSeams();
    let land: (value: ActionResult<GroundedAnswerResponse>) => void = () => {};
    const askAction = vi.fn<AskAction>(() => new Promise((resolve) => (land = resolve)));
    const { result, unmount } = renderHook(() =>
      useChatTurn({ askAction, follow: seams.follow, poll: seams.poll }),
    );
    act(() => {
      void result.current.submit("q");
    });
    expect(seams.feeds).toHaveLength(1);
    await act(async () => land(actionSuccess(answer)));
    expect(seams.feeds[0].stop).toHaveBeenCalled();
    expect(result.current.live).toBeNull();
    expect(result.current.freshTurnId).toBe(result.current.turns[0].id);

    act(() => {
      void result.current.submit("again");
    });
    unmount();
    expect(seams.feeds.length).toBeGreaterThanOrEqual(2);
    expect(seams.feeds[seams.feeds.length - 1].stop).toHaveBeenCalled();
  });

  it("reattaches to a turn still running after a reload and shows the stored answer when it ends", async () => {
    const seams = liveSeams();
    const stored = [
      { id: "m-2", requestId: "r-1", question: "Q", answer, error: null, answerType: "grounded", latencyMs: 900 },
    ];
    const loadConversation = vi.fn(async () =>
      actionSuccess({ id: "c-1", title: "Q", turns: stored } as never),
    );
    const onConversationStarted = vi.fn();
    const startedAt = Date.now() - 5000;
    const { result } = renderHook(() =>
      useChatTurn({
        askAction: vi.fn(never),
        initialConversationId: "c-1",
        initialRunning: { requestId: "r-1", question: "Q", startedAt },
        loadConversation,
        onConversationStarted,
        follow: seams.follow,
        poll: seams.poll,
      }),
    );
    expect(result.current.pendingQuestion).toBe("Q");
    expect(result.current.startedAt).toBe(startedAt);
    expect(seams.feeds.map((feed) => feed.requestId)).toEqual(["r-1"]);
    expect(answeringNow()).toContain("c-1");

    seams.emit({ kind: "started", conversationId: "c-1" });
    expect(onConversationStarted).not.toHaveBeenCalled();
    await act(async () => {
      seams.emit({ kind: "done" });
    });
    expect(loadConversation).toHaveBeenCalledWith("c-1");
    expect(result.current.pendingQuestion).toBeNull();
    expect(result.current.turns.map((turn) => turn.id)).toEqual(["m-2"]);
    expect(result.current.freshTurnId).toBe("m-2");
    expect(answeringNow()).not.toContain("c-1");
  });

  it("reveals a reattached retry's answer in its question's place, not the last answer", async () => {
    const seams = liveSeams();
    const paragraph = { text: "Opened products may be returned within 30 days.", citations: ["[1]"] };
    const last = { id: "m-2", question: "later", answer, error: null };
    const loadConversation = vi.fn(async () =>
      actionSuccess({ id: "c-1", title: "Q", turns: [{ id: "m-3", requestId: "r-1", question: "Q", answer, error: null }, last] } as never),
    );
    const { result } = renderHook(() =>
      useChatTurn({
        askAction: vi.fn(never),
        initialConversationId: "c-1",
        initialTurns: [{ id: "m-1", question: "Q", answer: null, error: "x" }, last],
        initialRunning: { requestId: "r-1", question: "Q", startedAt: Date.now() },
        loadConversation,
        follow: seams.follow,
        poll: seams.poll,
      }),
    );
    await act(async () => {
      seams.emit({ kind: "paragraph", index: 0, ...paragraph });
      seams.emit({ kind: "done" });
    });
    expect(result.current.freshTurnId).toBe("m-3");
    expect(result.current.turns[0]).toMatchObject({ id: "m-3", shownEarly: [paragraph] });
    expect(result.current.turns[1]).not.toHaveProperty("shownEarly");
  });

  it("says so when a reattached turn ends but its answer can't be loaded", async () => {
    const seams = liveSeams();
    const loadConversation = vi.fn(async () => {
      throw new Error("offline");
    });
    const { result } = renderHook(() =>
      useChatTurn({
        askAction: vi.fn(never),
        initialConversationId: "c-1",
        initialRunning: { requestId: "r-1", question: "Q", startedAt: Date.now() },
        loadConversation,
        follow: seams.follow,
        poll: seams.poll,
      }),
    );
    await act(async () => {
      seams.emit({ kind: "done" });
    });
    expect(result.current.turns[0]).toMatchObject({
      question: "Q",
      answer: null,
      error: "The answer finished, but it couldn't be loaded. Reload the page to see it.",
    });
  });

  it("marks the chat answering while its turn runs and keeps the mark when the chat is left", async () => {
    vi.stubGlobal("fetch", vi.fn(never));
    const seams = liveSeams();
    const { result, unmount } = renderHook(() =>
      useChatTurn({
        askAction: vi.fn(never),
        initialConversationId: "c-1",
        follow: seams.follow,
        poll: seams.poll,
      }),
    );
    act(() => {
      void result.current.submit("follow-up");
    });
    expect(answeringNow()).toContain("c-1");
    unmount();
    // The chat was left mid-answer: the rail keeps its dot until the turn ends.
    expect(answeringNow()).toContain("c-1");
  });

  describe("when the reply is lost", () => {
    afterEach(() => resetAnswering());
    const failure = (turn?: { conversationId: string; assistantMessageId: string }) => async () =>
      ({ ok: false as const, error: { code: "INTERNAL_ERROR" as const, message: "x", retryable: true, turn } });
    const refused = async () => ({ ok: false as const, error: { code: "RATE_LIMITED" as const, message: "x", retryable: true } });
    const thrown = async () => {
      throw new Error("offline");
    };
    // "listed": the shell's list, loaded later, says the turn still runs.
    it.each([
      ["stays when a live step had arrived", failure(), true, ["c-1"], ["c-1"]],
      ["stays when a live step had arrived and the ask threw", thrown, true, ["c-1"], ["c-1"]],
      ["goes when Brain may never have got the question, until the list says it runs", failure(), false, [], ["c-1"]],
      ["goes for good when Brain stored the failure", failure({ conversationId: "c-1", assistantMessageId: "m-1" }), true, [], []],
      ["goes for good when Brain refused the question", refused, false, [], []],
    ] as const)("the chat's dot %s", async (_name, end, stepped, now, listed) => {
      vi.stubGlobal("fetch", vi.fn(never));
      const seams = liveSeams();
      const lose = Promise.withResolvers<void>();
      const askAction = vi.fn<AskAction>(() => lose.promise.then<Awaited<ReturnType<AskAction>>>(end));
      const { result } = renderHook(() =>
        useChatTurn({ askAction, initialConversationId: "c-1", follow: seams.follow, poll: seams.poll }),
      );
      act(() => void result.current.submit("Q"));
      if (stepped) seams.emit({ kind: "started", conversationId: "c-1" });
      await act(async () => lose.resolve());
      expect(result.current.pendingQuestion).toBeNull();
      expect(answeringNow()).toEqual(now);
      const { requestId } = askAction.mock.calls[0][0];
      act(() => seedAnswering([{ id: "c-1", title: "Q", createdAt: 1, updatedAt: 1, runningRequestId: requestId }]));
      expect(answeringNow()).toEqual(listed);
    });
  });
});

describe("useChatTurn when an answer never says it ended", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => resetAnswering());
  const LIMIT = RUNNING_TURN_MAX_AGE_MS;
  const died = { id: "m-died", requestId: "r-1", question: "Q", answer: null, error: "x", errorRetryable: true };

  /** An open chat that only hears its running turn's first step. */
  function silent(options: Partial<Parameters<typeof useChatTurn>[0]> = {}) {
    const seams = liveSeams();
    const askAction = vi.fn<AskAction>(never);
    brainFinds(null);
    let chat: Record<string, unknown> = { turns: [] };
    const loadConversation = vi.fn(async () => actionSuccess({ id: "c-1", title: "Q", turns: [], ...chat } as unknown as ConversationView));
    const { result, unmount } = renderHook(() =>
      useChatTurn({ askAction, loadConversation, initialConversationId: "c-1", follow: seams.follow, poll: seams.poll, ...options }),
    );
    return {
      result, unmount, seams, askAction, loadConversation,
      brainHas: (next: Record<string, unknown>) => void (chat = next),
      pass: (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms))),
    };
  }
  const running = (startedAt = Date.now()) => ({ requestId: "r-1", question: "Q", startedAt });

  it("stops saying so after the running turn's age limit, reads the chat once more and offers Retry", async () => {
    const chat = silent({ initialRunning: running() });
    chat.brainHas({ turns: [died] });
    await chat.pass(LIMIT - 1);
    expect(chat.result.current.pendingQuestion).toBe("Q");
    expect(answeringNow()).toEqual(["c-1"]);
    expect(chat.loadConversation).not.toHaveBeenCalled();
    await chat.pass(1);
    expect(chat.loadConversation).toHaveBeenCalledOnce();
    expect(chat.result.current).toMatchObject({ pendingQuestion: null, turns: [{ id: "m-died", errorRetryable: true }] });
    expect(answeringNow()).toEqual([]);
    await act(async () => void chat.result.current.retryTurn("m-died"));
    expect(chat.askAction).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ retryOfMessageId: "m-died" }));
  });

  it("does the same for one asked here whose reply never comes, and drops a reply that comes after that", async () => {
    const reply = Promise.withResolvers<ActionResult<GroundedAnswerResponse>>();
    const askAction = vi.fn<AskAction>(() => reply.promise);
    const chat = silent({ askAction });
    act(() => void chat.result.current.submit("Q"));
    const { requestId } = askAction.mock.calls[0][0];
    chat.brainHas({ turns: [{ ...died, requestId }] });
    await chat.pass(LIMIT);
    expect(chat.result.current).toMatchObject({ pendingQuestion: null, turns: [{ requestId, answer: null }] });
    await act(async () => reply.resolve(actionSuccess(answer)));
    expect(chat.result.current.turns).toHaveLength(1);
    expect(chat.result.current.turns[0].answer).toBeNull();
  });

  it.each([
    ["followed here", undefined, ["m-newer", "turn_9"]],
    ["itself a retry", "m-0", ["m-newer"]],
  ])("adds no failed card when another tab retried a dead answer %s", async (_name, retryOf, shown) => {
    const chat = silent({ initialRunning: { ...running(), retryOf }, initialTurns: [{ id: "turn_9", messageId: "m-0", question: "Other", answer: null, error: "x" }] });
    chat.brainHas({ turns: [{ ...died, id: "m-newer", requestId: "r-newer", answer, error: null }] });
    brainFinds("c-1", "failed");
    await chat.pass(LIMIT);
    expect(chat.result.current.pendingQuestion).toBeNull();
    // A card only this tab knows stays, unless it's the one the dead answer retried.
    expect(chat.result.current.turns.map((turn) => turn.id)).toEqual(shown);
  });

  it("keeps following while Brain says it still runs, whatever this computer's clock says", async () => {
    const chat = silent({ initialRunning: running(Date.now() - LIMIT) });
    chat.brainHas({ running: running() });
    await chat.pass(0);
    expect(chat.loadConversation).toHaveBeenCalledOnce();
    expect(chat.result.current.pendingQuestion).toBe("Q");
    chat.brainHas({ turns: [{ ...died, answer, error: null }] });
    await act(async () => chat.seams.emit({ kind: "done" }));
    expect(chat.result.current).toMatchObject({ pendingQuestion: null, freshTurnId: "m-died" });
  });

  it("waits for the failure to be stored when its last step comes first", async () => {
    const chat = silent({ initialRunning: running() });
    chat.brainHas({ running: running() });
    await act(async () => chat.seams.emit({ kind: "failed" }));
    expect(chat.result.current.pendingQuestion).toBe("Q");
    chat.brainHas({ turns: [{ ...died, errorCode: "PROVIDER_TEMPORARY" }] });
    await chat.pass(2_000);
    expect(chat.result.current).toMatchObject({ pendingQuestion: null, turns: [{ id: "m-died", errorCode: "PROVIDER_TEMPORARY" }] });
  });

  it("a question reopened before Brain stored it keeps waiting, and is followed to its answer", async () => {
    const chat = silent({ initialRunning: running() });
    const before = { id: "c-1", title: "Q", turns: [], running: null } as unknown as ConversationView;
    act(() => chat.result.current.settle(before, true));
    expect(chat.result.current.pendingQuestion).toBe("Q");
    expect(answeringNow()).toEqual(["c-1"]);
    chat.brainHas({ turns: [{ ...died, answer, error: null }] });
    await act(async () => chat.seams.emit({ kind: "done" }));
    expect(chat.result.current.turns).toMatchObject([{ id: "m-died", answer }]);
  });

  it("a reopened question Brain never got becomes a card on its document, whose Retry asks it", async () => {
    const chat = silent({ initialRunning: { ...running(), scopeDocumentId: "doc-1" } });
    act(() => chat.result.current.settle({ id: "c-1", title: "Q", turns: [], running: null } as unknown as ConversationView, true));
    await chat.pass(30_000);
    expect(chat.result.current).toMatchObject({ pendingQuestion: null, turns: [{ question: "Q", answer: null }] });
    expect(answeringNow()).toEqual([]);
    brainFinds(null);
    await act(async () => void chat.result.current.retryTurn(chat.result.current.turns[0].id));
    expect(chat.askAction).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ question: "Q", scopeDocumentId: "doc-1" }));
  });

  it.each([
    ["goes at once when the send failed before Brain got it", false, []],
    ["stays when a step had shown Brain has it", true, ["c-1"]],
  ])("the dot of a question whose chat was left %s", async (_name, stepped, dots) => {
    vi.stubGlobal("fetch", vi.fn(never));
    const send = Promise.withResolvers<ActionResult<GroundedAnswerResponse>>();
    const chat = silent({ askAction: () => send.promise });
    act(() => void chat.result.current.submit("Q"));
    if (stepped) chat.seams.emit({ kind: "started", conversationId: "c-1" });
    chat.unmount();
    expect(answeringNow()).toEqual(["c-1"]);
    await act(async () => send.reject(new Error("offline")));
    expect(answeringNow()).toEqual(dots);
  });
});

describe("useChatTurn turns, stop and first-answer path", () => {
  it("sends only the server-owned conversation id on follow-ups and reports the first answer", async () => {
    const askAction = vi.fn<AskAction>(async () => actionSuccess(answer));
    const onNavigate = vi.fn();
    const onConversationChange = vi.fn();
    const { result } = renderHook(() =>
      useChatTurn({ askAction, onNavigate, onConversationChange }),
    );
    await act(async () => {
      await result.current.submit("first");
    });
    expect(onNavigate).toHaveBeenCalledWith("conversation-1");
    expect(onConversationChange).toHaveBeenCalledWith(
      "conversation-1",
      expect.arrayContaining([expect.objectContaining({ question: "first" })]),
    );
    expect(result.current.conversationId).toBe("conversation-1");

    await act(async () => {
      await result.current.submit("second");
    });
    const second = askAction.mock.calls[1] as unknown as [
      { conversationId: string | null; requestId: string },
    ];
    expect(second[0].conversationId).toBe("conversation-1");
    expect(second[0].requestId).toEqual(expect.any(String));
    expect(second[0]).not.toHaveProperty("history");
    expect(result.current.turns).toHaveLength(2);
  });

  it("stops an in-flight answer by its request id and keeps a cancelled turn", async () => {
    const askAction = vi.fn(never);
    const cancelAction = vi.fn(async () =>
      actionSuccess({ conversationId: "conversation-cancelled", runId: "m-stopped" }),
    );
    const onConversationChange = vi.fn();
    const { result } = renderHook(() =>
      useChatTurn({ askAction, cancelAction, onConversationChange }),
    );
    act(() => {
      void result.current.submit("question");
    });
    await act(async () => {
      await result.current.stop();
    });
    expect(cancelAction).toHaveBeenCalledWith(expect.any(String));
    expect(result.current.turns).toEqual([
      expect.objectContaining({ question: "question", cancelled: true, answer: null }),
    ]);
    expect(result.current.pendingQuestion).toBeNull();
    expect(result.current.conversationId).toBe("conversation-cancelled");
    expect(onConversationChange).toHaveBeenCalledWith(
      "conversation-cancelled",
      expect.any(Array),
    );
  });

  it("routes to the stopped conversation as soon as the stop is confirmed", async () => {
    let resolveAsk: (value: ActionResult<GroundedAnswerResponse>) => void = () => {};
    const askAction = vi.fn<AskAction>(() => new Promise((resolve) => (resolveAsk = resolve)));
    const cancelAction = vi.fn(async () =>
      actionSuccess({ conversationId: "conversation-cancelled", runId: "m-stopped" }),
    );
    const onNavigate = vi.fn();
    const { result } = renderHook(() =>
      useChatTurn({ askAction, cancelAction, onNavigate }),
    );
    act(() => {
      void result.current.submit("question");
    });
    await act(async () => {
      await result.current.stop();
    });
    expect(onNavigate).toHaveBeenCalledWith("conversation-cancelled");
    await act(async () => {
      resolveAsk({
        ok: false,
        error: { code: "CANCELLED", message: "Stopped.", retryable: true },
      });
    });
    // The late result must not add a second turn to the stopped conversation, or move the address again.
    expect(result.current.turns).toHaveLength(1);
    expect(onNavigate).toHaveBeenCalledTimes(1);
  });

  it("a stop confirmed after the chat was left lists it in the rail but leaves the address alone", async () => {
    let confirm: (value: ActionResult<StoppedTurn>) => void = () => {};
    const cancelAction = vi.fn<CancelAction>(() => new Promise((resolve) => (confirm = resolve)));
    const onNavigate = vi.fn();
    const onConversationChange = vi.fn();
    const { result, unmount } = renderHook(() =>
      useChatTurn({ askAction: vi.fn(never), cancelAction, onNavigate, onConversationChange }),
    );
    act(() => void result.current.submit("question"));
    act(() => void result.current.stop());
    unmount();
    await act(async () => confirm(actionSuccess({ conversationId: "c-1", runId: "m-stopped" })));
    expect(onConversationChange).toHaveBeenCalledWith("c-1", [expect.objectContaining({ question: "question" })]);
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it("a vote made between Stop and its reply stays", async () => {
    const confirm = Promise.withResolvers<ActionResult<StoppedTurn>>();
    const { result } = renderHook(() =>
      useChatTurn({
        askAction: vi.fn(never),
        cancelAction: () => confirm.promise,
        initialTurns: [{ id: "m-1", question: "first", answer, error: null }],
        initialConversationId: "c-1",
      }),
    );
    act(() => void result.current.submit("question"));
    act(() => void result.current.stop());
    act(() => result.current.patchTurn("m-1", { feedback: "up" }));
    await act(async () => confirm.resolve(actionSuccess({ conversationId: "c-1", runId: "m-2" })));
    expect(result.current.turns).toMatchObject([{ id: "m-1", feedback: "up" }, { question: "question", cancelled: true }]);
  });

  it.each([
    ["confirmed", actionSuccess({ conversationId: "conversation-1", runId: "m-stopped" })],
    ["refused", { ok: false as const, error: { code: "INTERNAL_ERROR" as const, message: "Could not stop.", retryable: true } }],
  ])("a stop %s after the next question was asked leaves that question alone", async (_, outcome) => {
    let confirm: (value: ActionResult<StoppedTurn>) => void = () => {};
    const cancelAction = vi.fn<CancelAction>(() => new Promise((resolve) => (confirm = resolve)));
    const answers: Array<(value: ActionResult<GroundedAnswerResponse>) => void> = [];
    const askAction = vi.fn<AskAction>(() => new Promise((resolve) => answers.push(resolve)));
    const { result } = renderHook(() => useChatTurn({ askAction, cancelAction }));
    act(() => void result.current.submit("first"));
    act(() => void result.current.stop());
    await act(async () => answers[0]({ ok: false, error: { code: "CANCELLED", message: "Stopped.", retryable: true } }));
    act(() => void result.current.submit("second"));
    await act(async () => confirm(outcome));
    expect(result.current).toMatchObject({ pendingQuestion: "second", stopError: null, isStopping: false });
    await act(async () => answers[1](actionSuccess(answer)));
    expect(result.current.turns.map((turn) => [turn.question, turn.answer !== null])).toEqual([["first", false], ["second", true]]);
  });

  it("starts from server-loaded turns and conversation id", async () => {
    const askAction = vi.fn(async () => actionSuccess({ ...answer, conversationId: undefined }));
    const { result } = renderHook(() =>
      useChatTurn({
        askAction,
        initialConversationId: "loaded",
        initialTurns: [{ id: "turn_0", question: "earlier", answer: null, error: null }],
      }),
    );
    expect(result.current.turns).toHaveLength(1);
    await act(async () => {
      await result.current.submit("next");
    });
    expect(askAction).toHaveBeenCalledWith(
      expect.objectContaining({ conversationId: "loaded" }),
    );
    expect(result.current.conversationId).toBe("loaded");
  });

  it("reset clears the transcript and starts a fresh conversation", async () => {
    const askAction = vi.fn<AskAction>(async () => actionSuccess(answer));
    const { result } = renderHook(() => useChatTurn({ askAction }));
    await act(async () => {
      await result.current.submit("question");
    });
    act(() => result.current.reset());
    expect(result.current.turns).toEqual([]);
    expect(result.current.conversationId).toBeNull();
    await act(async () => {
      await result.current.submit("again");
    });
    expect(askAction).toHaveBeenLastCalledWith(
      expect.objectContaining({ conversationId: null }),
    );
  });
});

describe("useChatTurn document scope", () => {
  it("sends scopeDocumentId on the first turn only", async () => {
    const askAction = vi.fn<AskAction>(async () => actionSuccess(answer));
    const { result } = renderHook(() =>
      useChatTurn({ askAction, scopeDocumentId: "doc-9" }),
    );
    await act(async () => {
      await result.current.submit("first");
    });
    expect(askAction.mock.calls[0][0]).toMatchObject({ conversationId: null, scopeDocumentId: "doc-9" });
    await act(async () => {
      await result.current.submit("second");
    });
    expect(askAction.mock.calls[1][0]).toMatchObject({ conversationId: "conversation-1" });
    expect(askAction.mock.calls[1][0]).not.toHaveProperty("scopeDocumentId");
  });
});

describe("useChatTurn retry", () => {
  const failed = { id: "m-failed", question: "Q", answer: null, error: "x", errorRetryable: true };

  it("re-runs a stored failed turn through retryOfMessageId and takes its place", async () => {
    const askAction = vi.fn<AskAction>(async () => actionSuccess(answer));
    const { result } = renderHook(() =>
      useChatTurn({
        askAction,
        initialTurns: [{ id: "m-ok", question: "first", answer, error: null }, failed],
        initialConversationId: "c1",
      }),
    );
    await act(async () => {
      await result.current.retryTurn("m-failed");
    });
    expect(askAction).toHaveBeenCalledWith(
      expect.objectContaining({ retryOfMessageId: "m-failed", conversationId: "c1" }),
    );
    expect(result.current.turns.map((turn) => turn.question)).toEqual(["first", "Q"]);
    expect(result.current.turns[1].answer).not.toBeNull();
  });

  it("finds the failed message of a live failure by reading the conversation back", async () => {
    brainFinds("conversation-1");
    const askAction = vi
      .fn()
      .mockResolvedValueOnce(actionSuccess(answer))
      .mockResolvedValueOnce({ ok: false, error: { code: "INTERNAL_ERROR", message: "x", retryable: true } })
      .mockResolvedValueOnce(actionSuccess(answer));
    const loadConversation = vi.fn(async () =>
      actionSuccess({
        id: "conversation-1",
        title: "t",
        createdAt: 0,
        updatedAt: 0,
        turns: [
          { id: "m-failed-live", requestId: askAction.mock.calls[1][0].requestId, question: "second", answer: null, error: "x", answerType: null, latencyMs: null, passagesRetrieved: null, feedback: null, documentRequested: false },
        ],
      }),
    );
    const { result } = renderHook(() => useChatTurn({ askAction, loadConversation }));
    await act(async () => {
      await result.current.submit("first");
    });
    await act(async () => {
      await result.current.submit("second");
    });
    const failedTurn = result.current.turns[1];
    expect(failedTurn.answer).toBeNull();
    await act(async () => {
      await result.current.retryTurn(failedTurn.id);
    });
    expect(askAction).toHaveBeenLastCalledWith(
      expect.objectContaining({ retryOfMessageId: "m-failed-live" }),
    );
    expect(result.current.turns).toHaveLength(2);
    expect(result.current.turns[1].answer).not.toBeNull();
  });

  it("asks the saved question again when Brain never stored the failure", async () => {
    brainFinds(null);
    const askAction = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, error: { code: "INTERNAL_ERROR", message: "x", retryable: true } })
      .mockResolvedValueOnce(actionSuccess(answer));
    const { result } = renderHook(() => useChatTurn({ askAction }));
    await act(async () => {
      await result.current.submit("question");
    });
    await act(async () => {
      await result.current.retryTurn(result.current.turns[0].id);
    });
    const second = askAction.mock.calls[1][0] as Record<string, unknown>;
    expect(second).not.toHaveProperty("retryOfMessageId");
    expect(second.question).toBe("question");
    expect(result.current.turns).toHaveLength(1);
  });

  it("asks an answered turn again as a new turn that names it, never through retryOfMessageId", async () => {
    const askAction = vi.fn<AskAction>(async () => actionSuccess(answer));
    const stored = { ...answer, assistantMessageId: "m-old" };
    const { result } = renderHook(() =>
      useChatTurn({
        askAction,
        initialTurns: [
          { id: "m-old", question: "And for part-timers?", answer: stored, error: null },
          { id: "m-travel", question: "travel", answer: { ...answer, assistantMessageId: "m-travel" }, error: null },
        ],
        initialConversationId: "conversation-1",
      }),
    );
    await act(async () => {
      await result.current.retryTurn("m-old");
    });
    expect(askAction.mock.calls[0][0]).toMatchObject({ repeatOfMessageId: "m-old", conversationId: "conversation-1" });
    expect(askAction.mock.calls[0][0]).not.toHaveProperty("retryOfMessageId");
    expect(result.current.turns.map((turn) => turn.question)).toEqual(["And for part-timers?", "travel", "And for part-timers?"]);

    await act(async () => {
      await result.current.submit("a new question");
    });
    expect(askAction.mock.calls[1][0].repeatOfMessageId).toBeUndefined();
  });

  it.each([
    ["an error", async () => ({ ok: false as const, error: { code: "INTERNAL_ERROR" as const, message: "x", retryable: true } })],
    ["a lost request", async () => { throw new Error("offline"); }],
  ])("still names the answered turn when asking it again ended in %s before Brain stored it", async (_name, fail) => {
    brainFinds(null);
    const askAction = vi.fn<AskAction>(async () => actionSuccess(answer)).mockImplementationOnce(fail);
    const { result } = renderHook(() =>
      useChatTurn({
        askAction,
        initialTurns: [{ id: "m-old", question: "Q", answer: { ...answer, assistantMessageId: "m-old" }, error: null }],
        initialConversationId: "conversation-1",
      }),
    );
    await act(async () => {
      await result.current.retryTurn("m-old");
    });
    await act(async () => {
      await result.current.retryTurn(result.current.turns[1].id);
    });
    expect(askAction.mock.calls[1][0]).toMatchObject({ repeatOfMessageId: "m-old" });
    expect(result.current.turns).toHaveLength(2);
  });

  it("hides the failed turn while its retry runs", async () => {
    let resolve: ((value: ActionResult<GroundedAnswerResponse>) => void) | undefined;
    const askAction = vi.fn(
      () => new Promise<ActionResult<GroundedAnswerResponse>>((r) => { resolve = r; }),
    );
    const { result } = renderHook(() =>
      useChatTurn({ askAction, initialTurns: [failed], initialConversationId: "c1" }),
    );
    act(() => {
      void result.current.retryTurn("m-failed");
    });
    await act(async () => {});
    expect(result.current.retryingTurnId).toBe("m-failed");
    await act(async () => {
      resolve?.(actionSuccess(answer));
    });
    expect(result.current.retryingTurnId).toBeNull();
  });
});

describe("useChatTurn stored extras", () => {
  it("merges stored latency, passages and catalog titles into a finished turn", async () => {
    const withMessage = { ...answer, assistantMessageId: "m1" };
    const askAction = vi.fn<AskAction>(async () => actionSuccess(withMessage));
    const loadConversation = vi.fn(async () =>
      actionSuccess({
        id: "conversation-1",
        title: "t",
        createdAt: 0,
        updatedAt: 0,
        turns: [
          {
            id: "m1",
            question: "q",
            error: null,
            answerType: "grounded" as const,
            latencyMs: 2100,
            passagesRetrieved: 8,
            feedback: null,
            documentRequested: false,
            answer: {
              ...withMessage,
              retrieval: {
                ...withMessage.retrieval,
                results: [{ rank: 1, score: 1, chunkId: "c", source: "s", section: "x", text: "t", tokenEstimate: 1, citationLabel: "[1]", documentTitle: "Parental Leave Policy" }],
              },
            },
          },
        ],
      }),
    );
    const { result } = renderHook(() => useChatTurn({ askAction, loadConversation }));
    await act(async () => {
      await result.current.submit("q");
    });
    await act(async () => {});
    expect(loadConversation).toHaveBeenCalledWith("conversation-1");
    expect(result.current.turns[0].latencyMs).toBe(2100);
    expect(result.current.turns[0].passagesRetrieved).toBe(8);
    expect(JSON.stringify(result.current.turns[0].answer?.retrieval.results)).toContain("Parental Leave Policy");
  });

  it("a file removed while the stored copy was read stays removed", async () => {
    const file = { state: "quoted" as const, name: "contract.pdf", quotes: ["A hamper worth $240."] };
    const askAction = vi.fn<AskAction>(async () => actionSuccess({ ...answer, assistantMessageId: "m1", file }));
    let read!: () => void;
    const turn = { id: "m1", question: "q", error: null, answerType: "grounded" as const, latencyMs: 1, passagesRetrieved: 1, feedback: null, documentRequested: false, answer, file };
    const loadConversation = vi.fn<LoadConversationAction>(
      () => new Promise((resolve) => (read = () => resolve(actionSuccess({ id: "conversation-1", title: "t", createdAt: 0, updatedAt: 0, turns: [turn] })))),
    );
    const { result } = renderHook(() => useChatTurn({ askAction, loadConversation }));
    await act(async () => void (await result.current.submit("q")));
    expect(result.current.turns[0].file).toEqual(file);
    act(() => result.current.patchTurn(result.current.turns[0].id, { file: { state: "deleted" } }));
    await act(async () => read());
    expect(result.current.turns[0]).toMatchObject({ latencyMs: 1, file: { state: "deleted" } });
  });

  it("keeps the live answer when the stored read fails", async () => {
    const askAction = vi.fn<AskAction>(async () =>
      actionSuccess({ ...answer, assistantMessageId: "m1" }),
    );
    const loadConversation = vi.fn(async () => {
      throw new Error("offline");
    });
    const { result } = renderHook(() => useChatTurn({ askAction, loadConversation }));
    await act(async () => {
      await result.current.submit("q");
    });
    await act(async () => {});
    expect(result.current.turns[0].answer).not.toBeNull();
    expect(result.current.turns[0].latencyMs).toBeUndefined();
  });
});

describe("useChatTurn when a new chat's first answer is lost after it started", () => {
  afterEach(() => resetAnswering());

  const lost = { id: "m-lost", question: "Q", answer: null, error: "Stopped", errorCode: "PROVIDER_TEMPORARY" };
  it.each([
    ["retries the failed turn Brain stored", "c-new", { retryOfMessageId: "m-lost" }],
    ["asks again when Brain stored no failure", null, {}],
  ])("Retry stays in that chat and on its document, and %s", async (_name, found, expected) => {
    brainFinds(found);
    const seams = liveSeams();
    let lose!: (error: Error) => void;
    const askAction = vi
      .fn<AskAction>(async () => actionSuccess(answer))
      .mockImplementationOnce(() => new Promise((_resolve, reject) => (lose = reject)));
    const loadConversation = vi.fn(async () => actionSuccess({ id: "c-new", title: "Q", turns: [{ ...lost, requestId: askAction.mock.calls[0][0].requestId }] } as unknown as ConversationView));
    const { result, rerender } = renderHook(
      ({ scopeDocumentId }: { scopeDocumentId: string | null }) =>
        useChatTurn({ askAction, loadConversation, scopeDocumentId, follow: seams.follow, poll: seams.poll }),
      { initialProps: { scopeDocumentId: "doc-1" as string | null } },
    );
    act(() => void result.current.submit("Q"));
    seams.emit({ kind: "started", conversationId: "c-new" });
    // The address moved to the new chat, which drops the document from it.
    rerender({ scopeDocumentId: null });
    await act(async () => lose(new Error("offline")));
    await act(async () => {
      await result.current.retryTurn(result.current.turns[0].id);
    });
    const { requestId, question, conversationId, scopeDocumentId, retryOfMessageId } = askAction.mock.calls[1][0];
    expect(requestId).not.toBe(askAction.mock.calls[0][0].requestId);
    expect({ question, conversationId, scopeDocumentId, retryOfMessageId }).toEqual({
      question: "Q",
      conversationId: "c-new",
      scopeDocumentId: "doc-1",
      retryOfMessageId: undefined,
      ...expected,
    });

    // The document was that question's alone.
    await act(async () => {
      await result.current.submit("Another");
    });
    expect(askAction.mock.calls[2][0].scopeDocumentId).toBeUndefined();
  });
});

describe("useChatTurn early paragraphs", () => {
  afterEach(() => resetAnswering());

  const first = { text: "Opened products may be returned within 30 days.", citations: ["[1]"] };

  function asking(askAction: AskAction, extra: Partial<Parameters<typeof useChatTurn>[0]> = {}) {
    const seams = liveSeams();
    const hook = renderHook(() => useChatTurn({ askAction, follow: seams.follow, poll: seams.poll, ...extra }));
    return { seams, result: hook.result };
  }

  it("shows each paragraph as it arrives, and the answer remembers what was read", async () => {
    let finish!: (value: ActionResult<GroundedAnswerResponse>) => void;
    const { seams, result } = asking(() => new Promise((resolve) => (finish = resolve)));
    act(() => void result.current.submit("question"));
    seams.emit({ kind: "writing" });
    seams.emit({ kind: "paragraph", index: 0, ...first });
    expect(result.current.live).toMatchObject({ step: "writing", paragraphs: [first] });
    await act(async () => finish(actionSuccess(answer)));
    expect(result.current.live).toBeNull();
    expect(result.current.turns[0]).toMatchObject({ answer, shownEarly: [first] });
  });

  it("keeps what was read when the turn fails", async () => {
    let fail!: (error: Error) => void;
    const { seams, result } = asking(() => new Promise((_resolve, reject) => (fail = reject)));
    act(() => void result.current.submit("question"));
    seams.emit({ kind: "paragraph", index: 0, ...first });
    await act(async () => fail(new Error("gone")));
    expect(result.current.turns[0]).toMatchObject({ answer: null, shownEarly: [first] });
  });

  it("keeps what was read on Stop, and shows nothing that lands after it", async () => {
    const cancelAction = vi.fn(async () => actionSuccess({ conversationId: "c-1", runId: "m-stopped" }));
    const { seams, result } = asking(vi.fn(never), { cancelAction });
    act(() => void result.current.submit("question"));
    seams.emit({ kind: "paragraph", index: 0, ...first });
    await act(async () => result.current.stop());
    expect(result.current.live).toBeNull();
    expect(result.current.turns[0]).toMatchObject({ cancelled: true, shownEarly: [first] });
  });

  it("carries nothing over to the next turn", async () => {
    let finish!: (value: ActionResult<GroundedAnswerResponse>) => void;
    const { seams, result } = asking(() => new Promise((resolve) => (finish = resolve)));
    act(() => void result.current.submit("one"));
    seams.emit({ kind: "paragraph", index: 0, ...first });
    await act(async () => finish(actionSuccess(answer)));
    act(() => void result.current.submit("two"));
    expect(result.current.live?.paragraphs).toEqual([]);
    await act(async () => finish(actionSuccess(answer)));
    expect(result.current.turns[0]).toMatchObject({ shownEarly: [first] });
    expect(result.current.turns[1]).not.toHaveProperty("shownEarly");
  });
});

describe("useChatTurn Retry after a lost connection", () => {
  afterEach(() => resetAnswering());

  const done = (id: string, requestId = `r-${id}`, question = "Q") => ({ id, requestId, question, answer: { ...answer, assistantMessageId: id }, error: null });

  /** Brain's ids of the answers on screen, or "card" for a failed one. */
  const ids = (result: { current: ReturnType<typeof useChatTurn> }) =>
    result.current.turns.map((turn) => turn.answer?.assistantMessageId ?? "card");

  /** Asks "Q" and loses the connection, with `stored` as the chat Brain has by then. */
  async function loseAnswer(
    stored: () => Record<string, unknown>,
    { first = null, ...options }: Partial<Parameters<typeof useChatTurn>[0]> & { first?: string | null } = {},
  ) {
    const seams = liveSeams();
    const askAction = vi
      .fn<AskAction>(async () => actionSuccess(answer))
      .mockImplementationOnce(async () => {
        throw new Error("offline");
      });
    const loadConversation = vi.fn(async () => actionSuccess({ id: "c-1", title: "Q", turns: [], ...stored() } as unknown as ConversationView));
    const onConversationStarted = vi.fn();
    const onOtherChat = vi.fn();
    const { result } = renderHook(() =>
      useChatTurn({ askAction, loadConversation, onConversationStarted, onOtherChat, follow: seams.follow, poll: seams.poll, ...options }),
    );
    await act(async () => {
      if (first) await result.current.retryTurn(first);
      else await result.current.submit("Q");
    });
    expect(result.current.turns.at(-1)?.error).toBe("Could not generate an answer.");
    const { requestId } = askAction.mock.calls[0][0];
    const retry = (at = -1) => act(async () => void (await result.current.retryTurn(result.current.turns.at(at)!.id)));
    return { result, seams, askAction, loadConversation, onConversationStarted, onOtherChat, requestId, retry };
  }

  it("follows the answer still being written, in the chat this tab never heard of, and asks nothing", async () => {
    let stored: Record<string, unknown> = {};
    const chat = await loseAnswer(() => stored);
    const fetcher = brainFinds("c-1");
    stored = { turns: [], running: { requestId: chat.requestId, question: "Q", startedAt: Date.now() } };
    await chat.retry();
    expect(fetcher.mock.calls[0][0]).toBe(`/api/turns/${chat.requestId}`);
    expect(chat.result.current).toMatchObject({ pendingQuestion: "Q", pendingRequestId: chat.requestId, conversationId: "c-1" });
    // The page leaves this card out while the question runs.
    expect(chat.result.current.turns.map((turn) => turn.id)).toEqual([chat.result.current.retryingTurnId]);
    expect(chat.onConversationStarted).toHaveBeenCalledWith("c-1", "Q");
    expect(chat.seams.feeds.at(-1)?.requestId).toBe(chat.requestId);

    stored = { turns: [done("m-2", chat.requestId)] };
    await act(async () => chat.seams.emit({ kind: "done" }));
    expect(chat.loadConversation).toHaveBeenLastCalledWith("c-1");
    expect(ids(chat.result)).toEqual(["m-2"]);
    expect(chat.result.current).toMatchObject({ pendingQuestion: null, retryingTurnId: null });
    expect(chat.result.current.freshTurnId).toBe(chat.result.current.turns[0].id);
    expect(chat.askAction).toHaveBeenCalledTimes(1);
  });

  it("a lost retry still being written shows no failed card beside it, before or after it ends", async () => {
    const failed = { id: "m-1", question: "Q", answer: null, error: "x", errorRetryable: true };
    // Brain lists the first failure until the retry has ended.
    let stored: Record<string, unknown> = {};
    const chat = await loseAnswer(() => stored, { first: "m-1", initialTurns: [failed], initialConversationId: "c-1" });
    brainFinds("c-1");
    stored = { turns: [failed], running: { requestId: chat.requestId, question: "Q", startedAt: Date.now() } };
    await chat.retry();
    expect(chat.result.current.pendingRequestId).toBe(chat.requestId);
    expect(chat.result.current.turns.map((turn) => turn.id)).toEqual([chat.result.current.retryingTurnId]);
    stored = { turns: [done("m-2", chat.requestId)] };
    await act(async () => chat.seams.emit({ kind: "done" }));
    expect(ids(chat.result)).toEqual(["m-2"]);
    expect(chat.askAction).toHaveBeenCalledTimes(1);
  });

  it("shows the answer that finished meanwhile, in the failed card's place, without asking or paying again", async () => {
    let stored: Record<string, unknown> = {};
    const chat = await loseAnswer(() => stored, { initialTurns: [done("m-1")], initialConversationId: "c-1" });
    stored = { turns: [done("m-1"), done("m-2", chat.requestId)] };
    brainFinds("c-1");
    await chat.retry();
    expect(ids(chat.result)).toEqual(["m-1", "m-2"]);
    expect(chat.result.current.freshTurnId).toBe(chat.result.current.turns[1].id);
    expect(chat.askAction).toHaveBeenCalledTimes(1);
  });

  it("asks again when Brain never got the question, even with the same question answered earlier in the chat", async () => {
    const chat = await loseAnswer(() => ({ turns: [done("m-1")] }), {
      initialTurns: [done("m-1")],
      initialConversationId: "c-1",
    });
    brainFinds(null);
    await chat.retry();
    expect(chat.askAction).toHaveBeenCalledTimes(2);
    expect(chat.askAction.mock.calls[1][0]).toMatchObject({ question: "Q", conversationId: "c-1" });
    expect(chat.askAction.mock.calls[1][0]).not.toHaveProperty("retryOfMessageId");
    expect(chat.result.current.turns).toHaveLength(2);
  });

  it("a retry Brain never got retries the first failure again", async () => {
    const failed = { id: "m-1", question: "Q", answer: null, error: "x", errorRetryable: true };
    const chat = await loseAnswer(() => ({ turns: [failed] }), { first: "m-1", initialTurns: [failed], initialConversationId: "c-1" });
    brainFinds(null);
    await chat.retry();
    expect(chat.askAction.mock.calls[1][0]).toMatchObject({ retryOfMessageId: "m-1" });
  });

  it("keeps the card and asks nothing while Brain can't say, and the next Retry still finds the answer", async () => {
    let stored: Record<string, unknown> = {};
    const chat = await loseAnswer(() => stored);
    stored = { turns: [done("m-2", chat.requestId)] };
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 503 })));
    await chat.retry();
    expect(chat.result.current.turns).toMatchObject([{ answer: null, errorCode: "PROVIDER_TEMPORARY" }]);
    expect(chat.askAction).toHaveBeenCalledTimes(1);
    brainFinds("c-1");
    await chat.retry();
    expect(ids(chat.result)).toEqual(["m-2"]);
    expect(chat.askAction).toHaveBeenCalledTimes(1);
  });

  it.each(["running", "finished", "failed", "replaced by a newer attempt"])("a question lost before its chat was known, now %s, opens in that chat and leaves the open one alone", async (state) => {
    let stored: Record<string, unknown> = {};
    const chat = await loseAnswer(() => stored);
    chat.askAction.mockResolvedValueOnce(
      actionSuccess({ ...answer, conversationId: "c-2", assistantMessageId: "m-other" }),
    );
    await act(async () => void (await chat.result.current.submit("Another")));
    expect(ids(chat.result)).toEqual(["card", "m-other"]);
    const before = chat.result.current.turns;
    brainFinds("c-1");
    stored = {
      running: { turns: [], running: { requestId: chat.requestId, question: "Q", startedAt: Date.now() } },
      finished: { turns: [done("m-2", chat.requestId)] },
      failed: { turns: [{ id: "m-2", requestId: chat.requestId, question: "Q", answer: null, error: "x" }] },
      "replaced by a newer attempt": { turns: [done("m-3", "r-newer")] },
    }[state]!;
    await chat.retry(0);
    expect(chat.onOtherChat).toHaveBeenCalledExactlyOnceWith("c-1", "Q");
    expect(chat.result.current).toMatchObject({ conversationId: "c-2", pendingQuestion: null });
    expect(chat.result.current.turns).toBe(before);
    expect(chat.askAction).toHaveBeenCalledTimes(2);
  });

  it("shows a newer attempt's answer instead of asking again, when another tab retried the lost question", async () => {
    let stored: Record<string, unknown> = {};
    const chat = await loseAnswer(() => stored, { initialConversationId: "c-1" });
    stored = { turns: [done("m-3", "r-other-tab")] };
    brainFinds("c-1", "failed");
    await chat.retry();
    expect(ids(chat.result)).toEqual(["m-3"]);
    expect(chat.askAction).toHaveBeenCalledTimes(1);
  });

  it("asks nothing while another tab's Retry of the lost question runs, and shows that one", async () => {
    let stored: Record<string, unknown> = {};
    const chat = await loseAnswer(() => stored, { initialConversationId: "c-1" });
    const failed = { id: "m-1", requestId: chat.requestId, question: "Q", answer: null, error: "x", errorRetryable: true };
    stored = { turns: [failed], running: { requestId: "r-newer", question: "Q", startedAt: Date.now(), retryOf: "m-1" } };
    brainFinds("c-1", "failed");
    await chat.retry();
    expect(chat.askAction).toHaveBeenCalledTimes(1);
    expect(chat.result.current.pendingRequestId).toBe("r-newer");
    expect(chat.result.current.turns.map((turn) => turn.id)).toEqual([chat.result.current.retryingTurnId]);
  });

  it("a Retry refused behind another tab's Retry shows the question once, while that runs and after it", async () => {
    const failed = { id: "m-1", question: "Q", answer: null, error: "x", errorRetryable: true };
    const seams = liveSeams();
    let stored: Record<string, unknown> = { turns: [failed], running: { requestId: "r-newer", question: "Q", startedAt: Date.now(), retryOf: "m-1" } };
    const turn = { conversationId: "c-1", assistantMessageId: "m-refused" };
    const { result } = renderHook(() =>
      useChatTurn({
        askAction: async () => ({ ok: false, error: { code: "RATE_LIMITED", message: "x", retryable: true, turn } }),
        loadConversation: async () => actionSuccess({ id: "c-1", title: "Q", turns: [], ...stored } as unknown as ConversationView),
        initialTurns: [failed],
        initialConversationId: "c-1",
        follow: seams.follow,
        poll: seams.poll,
      }),
    );
    await act(async () => void (await result.current.retryTurn("m-1")));
    expect(result.current.pendingRequestId).toBe("r-newer");
    expect(result.current.turns.map(({ id }) => id)).toEqual([result.current.retryingTurnId]);
    stored = { turns: [done("m-2", "r-newer")] };
    await act(async () => seams.emit({ kind: "done" }));
    expect(ids(result)).toEqual(["m-2"]);
  });

  it("a stored failure retried, then asked of every document, shows its answer once when the chat is read again", async () => {
    const failed = { id: "m-1", question: "Q", answer: null, error: "x", errorRetryable: true, scopeDocumentId: "d1" };
    const busy = { id: "m-busy", question: "Another", answer: null, error: "x", errorCode: "RATE_LIMITED" };
    const seams = liveSeams();
    const askAction = vi
      .fn<AskAction>()
      .mockResolvedValueOnce({ ok: false, error: { code: "NOT_FOUND", message: "x", retryable: false } })
      .mockResolvedValueOnce(actionSuccess({ ...answer, assistantMessageId: "m-2" }))
      // A question refused as busy makes the page read the chat again.
      .mockResolvedValue({
        ok: false,
        error: { code: "RATE_LIMITED", message: "x", retryable: true, turn: { conversationId: "c-1", assistantMessageId: "m-busy" } },
      });
    const { result } = renderHook(() =>
      useChatTurn({
        askAction,
        loadConversation: async () =>
          actionSuccess({ id: "c-1", title: "Q", turns: [failed, done("m-2"), busy] } as unknown as ConversationView),
        initialTurns: [failed],
        initialConversationId: "c-1",
        follow: seams.follow,
        poll: seams.poll,
      }),
    );
    await act(async () => void (await result.current.retryTurn("m-1")));
    await act(async () => void (await result.current.askAnew(result.current.turns[0].id, { scopeDocumentId: null })));
    expect(ids(result)).toEqual(["m-2"]);
    await act(async () => void (await result.current.submit("Another")));
    // As a reload shows it: Brain keeps the first failure.
    expect(ids(result)).toEqual(["card", "m-2", "card"]);
  });

  it("a lost Retry that was refused as busy retries the first failure", async () => {
    const failed = { id: "m-1", question: "Q", answer: null, error: "x", errorRetryable: true };
    const chat = await loseAnswer(() => ({ turns: [failed] }), { first: "m-1", initialTurns: [failed], initialConversationId: "c-1" });
    // Brain has the refused attempt, and lists the failure it was about.
    brainFinds("c-1", "failed");
    await chat.retry();
    expect(chat.askAction.mock.calls[1][0]).toMatchObject({ retryOfMessageId: "m-1" });
  });

  it("a second question refused behind the lost one says so, and the lost one shows as still running, asked once", async () => {
    let stored: Record<string, unknown> = {};
    const chat = await loseAnswer(() => stored, { initialConversationId: "c-1" });
    const refusal = { conversationId: "c-1", assistantMessageId: "m-busy" };
    chat.askAction.mockResolvedValueOnce({ ok: false, error: { code: "RATE_LIMITED", message: "x", retryable: true, turn: refusal } });
    const busy = { id: "m-busy", question: "Another", answer: null, error: "x", errorCode: "RATE_LIMITED" };
    stored = { turns: [busy], running: { requestId: chat.requestId, question: "Q", startedAt: Date.now() } };
    await act(async () => void (await chat.result.current.submit("Another")));
    expect(chat.result.current).toMatchObject({ pendingQuestion: "Q", pendingRequestId: chat.requestId });
    expect(answeringNow()).toEqual(["c-1"]);
    const shown = chat.result.current.turns.filter((turn) => turn.id !== chat.result.current.retryingTurnId);
    expect(shown).toMatchObject([{ question: "Another", errorCode: "RATE_LIMITED" }]);
    // Nothing can be asked over the running one.
    await chat.retry(0);
    expect(chat.askAction).toHaveBeenCalledTimes(2);

    stored = { turns: [done("m-1", chat.requestId), busy] };
    await act(async () => chat.seams.emit({ kind: "done" }));
    expect(ids(chat.result)).toEqual(["m-1", "card"]);
    expect(answeringNow()).toEqual([]);
  });

  it("a Retry refused behind the Retry of an earlier question stands below that one, while it runs and after it", async () => {
    const failed = (id: string, question: string) => ({ id, question, answer: null, error: "x", errorRetryable: true });
    const [q0, q1] = [failed("m-0", "Q0"), failed("m-1", "Q1")];
    const seams = liveSeams();
    let stored: Record<string, unknown> = {
      turns: [q0, q1],
      running: { requestId: "r-0", question: "Q0", startedAt: Date.now(), retryOf: "m-0", before: "m-1" },
    };
    const turn = { conversationId: "c-1", assistantMessageId: "m-refused" };
    const { result } = renderHook(() =>
      useChatTurn({
        askAction: async () => ({ ok: false, error: { code: "RATE_LIMITED", message: "x", retryable: true, turn } }),
        loadConversation: async () => actionSuccess({ id: "c-1", title: "Q0", turns: [], ...stored } as unknown as ConversationView),
        initialTurns: [q0, q1],
        initialConversationId: "c-1",
        follow: seams.follow,
        poll: seams.poll,
      }),
    );
    await act(async () => void (await result.current.retryTurn("m-1")));
    const shown = result.current.turns.filter(({ id }) => id !== result.current.retryingTurnId);
    expect(shown.map(({ question }) => question)).toEqual(["Q1"]);
    expect(runningIndex(shown, result.current.running)).toBe(0);
    stored = { turns: [done("m-2", "r-0", "Q0"), q1] };
    await act(async () => seams.emit({ kind: "done" }));
    expect(result.current.turns.map(({ question }) => question)).toEqual(["Q0", "Q1"]);
  });

  it("a lost question that Retry found still running keeps its place above a refused one when it's stopped", async () => {
    const busy = { id: "m-busy", question: "Another", answer: null, error: "x", errorCode: "RATE_LIMITED" };
    let stored: Record<string, unknown> = {};
    const chat = await loseAnswer(() => stored, {
      initialConversationId: "c-1",
      initialTurns: [busy as ChatTurnState],
      cancelAction: async () => actionSuccess({ conversationId: "c-1", runId: "m-1" }),
    });
    brainFinds("c-1", "answering");
    stored = { turns: [busy], running: { requestId: chat.requestId, question: "Q", startedAt: Date.now(), before: "m-busy" } };
    await chat.retry();
    expect(chat.result.current.pendingRequestId).toBe(chat.requestId);
    await act(async () => void (await chat.result.current.stop()));
    expect(chat.result.current.turns).toMatchObject([{ question: "Q", cancelled: true }, { question: "Another" }]);
  });

  it("two lost questions Brain answered each show once after one Retry", async () => {
    let stored: Record<string, unknown> = {};
    const chat = await loseAnswer(() => stored, { initialConversationId: "c-1" });
    chat.askAction.mockRejectedValueOnce(new Error("offline"));
    await act(async () => void (await chat.result.current.submit("Another")));
    const second = chat.askAction.mock.calls[1][0].requestId;
    stored = { turns: [done("m-1", chat.requestId), done("m-2", second, "Another")] };
    brainFinds("c-1");
    await chat.retry();
    expect(ids(chat.result)).toEqual(["m-1", "m-2"]);
  });

  it("an answer keeps its id through a Retry, so a request or a vote that finishes after it still shows", async () => {
    let stored: Record<string, unknown> = {};
    const chat = await loseAnswer(() => stored, { initialConversationId: "c-1" });
    chat.askAction.mockResolvedValueOnce(actionSuccess({ ...answer, conversationId: "c-1", assistantMessageId: "m-2" }));
    await act(async () => void (await chat.result.current.submit("Another")));
    const { id } = chat.result.current.turns[1];
    stored = { turns: [done("m-1", chat.requestId), done("m-2", "r-2", "Another")] };
    brainFinds("c-1");
    await chat.retry(0);
    expect(ids(chat.result)).toEqual(["m-1", "m-2"]);
    act(() => chat.result.current.patchTurn(id, { documentRequested: true }));
    expect(chat.result.current.turns[1]).toMatchObject({ id, documentRequested: true });
  });

  it("a vote made while Retry checks stays once the question is asked again", async () => {
    const chat = await loseAnswer(() => ({ turns: [] }), { initialTurns: [done("m-1")], initialConversationId: "c-1" });
    const reply = Promise.withResolvers<Response>();
    vi.stubGlobal("fetch", () => reply.promise);
    let retrying!: Promise<void>;
    act(() => void (retrying = chat.result.current.retryTurn(chat.result.current.turns[1].id)));
    act(() => chat.result.current.patchTurn("m-1", { feedback: "up" }));
    await act(async () => {
      reply.resolve(new Response("not found", { status: 404 }));
      await retrying;
    });
    expect(chat.askAction).toHaveBeenCalledTimes(2);
    expect(chat.result.current.turns).toMatchObject([{ id: "m-1", feedback: "up" }, { question: "Q", error: null }]);
  });

  it("asks an answer that got stuck again in the new chat Brain made for it", async () => {
    // Brain has the request but no turn of it to show.
    const chat = await loseAnswer(() => ({ turns: [], running: null }));
    brainFinds("c-1", "searching");
    await chat.retry();
    expect(chat.askAction.mock.calls[1][0]).toMatchObject({ question: "Q", conversationId: "c-1" });
  });

  it("View as stores no chat, so its Retry asks again without looking for one", async () => {
    const chat = await loseAnswer(() => ({ turns: [] }), { assumePrincipalId: "priya" });
    const fetcher = brainFinds(null);
    await chat.retry();
    expect(fetcher).not.toHaveBeenCalled();
    expect(chat.askAction).toHaveBeenCalledTimes(2);
  });

  it("learns a new chat's id from the poll when the stream gave up before the first step", () => {
    const seams = liveSeams();
    const onConversationStarted = vi.fn();
    const { result } = renderHook(() =>
      useChatTurn({ askAction: vi.fn(never), onConversationStarted, follow: seams.follow, poll: seams.poll }),
    );
    act(() => void result.current.submit("Q"));
    act(() => seams.feeds[0].options.onFallback());
    const body = { stage: "searching", readableDocuments: 3, conversationId: "c-1" };
    act(() => void seams.polls[0].options.onBody(body));
    act(() => void seams.polls[0].options.onBody(body));
    expect(result.current.conversationId).toBe("c-1");
    expect(onConversationStarted).toHaveBeenCalledExactlyOnceWith("c-1", "Q");
    expect(answeringNow()).toEqual(["c-1"]);
  });
});
