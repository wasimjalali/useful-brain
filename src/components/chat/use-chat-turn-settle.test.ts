import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import type { ConversationView } from "@/lib/contracts/chat";

import type { ChatTurnState } from "./turn-model";
import { useChatTurn, type AskAction } from "./use-chat-turn";

it("a choice made on a turn while the stored chat was on its way isn't undone by the older copy", () => {
  const turn: ChatTurnState = { id: "m1", question: "q", answer: null, error: null, feedback: null, documentRequested: false };
  const { result } = renderHook(() => useChatTurn({ askAction: vi.fn(), initialTurns: [turn], initialConversationId: "c1" }));
  act(() => {
    result.current.patchTurn("m1", { feedback: "up" });
    result.current.patchTurn("m1", { documentRequested: true });
  });
  act(() => result.current.settle({ id: "c1", title: "Chat", turns: [{ ...turn, latencyMs: 900 }] } as unknown as ConversationView, true));
  expect(result.current.turns).toMatchObject([{ id: "m1", feedback: "up", documentRequested: true, latencyMs: 900 }]);
});

it("an answer awaited here lands above a question another tab asked meanwhile", async () => {
  const first: ChatTurnState = { id: "m1", question: "first", answer: null, error: "x" };
  const refused: ChatTurnState = { id: "m3", question: "second tab", answer: null, error: "x", errorCode: "RATE_LIMITED" };
  const reply = Promise.withResolvers<Awaited<ReturnType<AskAction>>>();
  const askAction = vi.fn<AskAction>(() => reply.promise);
  const { result } = renderHook(() =>
    useChatTurn({ askAction, initialTurns: [first], initialConversationId: "c1", follow: () => () => {} }),
  );
  act(() => void result.current.submit("first tab"));
  const { requestId } = askAction.mock.calls[0][0];
  const running = { requestId, question: "first tab", startedAt: Date.now(), before: "m3" };
  act(() => result.current.settle({ id: "c1", title: "Chat", turns: [first, refused], running } as unknown as ConversationView, false));
  await act(async () => reply.resolve({ ok: false, error: { code: "PROVIDER_TEMPORARY", message: "x", retryable: true } }));
  expect(result.current.turns.map(({ question }) => question)).toEqual(["first", "first tab", "second tab"]);
});
