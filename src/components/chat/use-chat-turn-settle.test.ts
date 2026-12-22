import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import type { ConversationView } from "@/lib/contracts/chat";

import type { ChatTurnState } from "./turn-model";
import { useChatTurn } from "./use-chat-turn";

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
