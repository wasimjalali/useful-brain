import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  usePathname: () => "/chat",
  useSearchParams: () => new URLSearchParams(window.location.search),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useParams: () => ({}),
}));

import { AppShell } from "@/components/shell/app-shell";
import { clearViewport, member } from "@/components/shell/test-support";
import { actionFailure, AppError } from "@/lib/rag/app-errors";
import { emptyEmbeddingStorageStatus } from "@/lib/rag/storage-records";
import { DEFAULT_WORKSPACE_BRANDING } from "@/lib/workspace-branding";

import { resetAnswering } from "./answering-store";
import { ChatSession } from "./chat-view";
import { draftAbout, NEW_CHAT, writeDraft } from "./drafts";
import { warmLateParts } from "./late-parts";
import type { ChatTurnState } from "./turn-model";
import type { AskAction } from "./use-chat-turn";

const QUESTION = "How long is parental leave?";
const HOUR = 3_600_000;
const NOW = new Date(2026, 11, 31, 12).getTime();
const refusal = () =>
  actionFailure(new AppError("DAILY_LIMIT", "Used up.", false, undefined, { scope: "person", opensAt: NOW + HOUR }));
const failed: ChatTurnState = { id: "msg-1", question: "An earlier one?", answer: null, error: "It failed.", errorRetryable: true };

beforeAll(async () => {
  await warmLateParts();
});
beforeEach(() => {
  clearViewport();
  window.history.replaceState(null, "", "/chat");
  vi.stubGlobal("EventSource", undefined);
  vi.stubGlobal("fetch", async () => new Response(null, { status: 404 }));
  vi.useFakeTimers({ now: NOW, shouldAdvanceTime: true });
});
afterEach(() => {
  cleanup();
  for (const chat of [NEW_CHAT, "chat-1"]) writeDraft(chat, "");
  resetAnswering();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function open(chat: string | null, ask: AskAction = vi.fn<AskAction>(async () => refusal())) {
  return render(
    <AppShell
      canInvite={false}
      connectedApps={null}
      chatFiles={false}
      embeddingStorageStatus={emptyEmbeddingStorageStatus}
      identity={member}
      initialConversations={[]}
      retrievalMode="keyword"
      retrievalReady
      workspace={DEFAULT_WORKSPACE_BRANDING}
    >
      <ChatSession askAction={ask} initialConversation={chat ? { id: chat, title: "Saved chat", turns: [failed] } : null} />
    </AppShell>,
  );
}
const field = () => screen.getByLabelText<HTMLTextAreaElement>("Question");
function send() {
  fireEvent.change(field(), { target: { value: QUESTION } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
}

it.each([["a new chat", null], ["a saved chat", "chat-1"]])(
  "a question refused by a daily limit in %s is back in the message box, also after leaving and coming back",
  async (_, chat) => {
    const { unmount } = open(chat);
    send();
    expect(await screen.findByText(/Your question is back in the message box\./)).toBeInTheDocument();
    expect(field()).toHaveValue(QUESTION);
    unmount();
    open(chat);
    expect(field()).toHaveValue(QUESTION);
  },
);

it.each([["a new chat", null], ["a saved chat", "chat-1"]])(
  "one refused after the person left %s is there when they come back, with its document",
  async (_, chat) => {
    let answer!: (result: ReturnType<typeof refusal>) => void;
    writeDraft(chat ?? NEW_CHAT, "", undefined, { id: "bw_leave", title: "Leave Policy" });
    const { unmount } = open(chat, () => new Promise((resolve) => (answer = resolve)));
    send();
    unmount();
    await act(async () => answer(refusal()));
    open(chat);
    expect(field()).toHaveValue(QUESTION);
    expect(draftAbout(chat ?? NEW_CHAT)).toEqual({ id: "bw_leave", title: "Leave Policy" });
  },
);

it("offers Retry once questions open again, which takes the question out of the message box", async () => {
  const ask = vi.fn<AskAction>(async () => refusal());
  open(null, ask);
  send();
  await screen.findByText(/message box/);
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  await act(() => vi.advanceTimersByTimeAsync(HOUR + 15_000));
  ask.mockImplementation(() => new Promise(() => undefined));
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await waitFor(() => expect(ask).toHaveBeenCalledTimes(2));
  expect(ask.mock.calls[1][0].question).toBe(QUESTION);
  expect(field()).toHaveValue("");
});

it("a refused question sent again from the message box takes its own place", async () => {
  const ask = vi.fn<AskAction>(async () => refusal());
  open(null, ask);
  send();
  await screen.findByText(/message box/);
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(ask).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(field()).toHaveValue(QUESTION));
  expect(screen.getAllByText(/message box/)).toHaveLength(1);
});

it("a refused Retry leaves the message box alone: its question is still in the chat", async () => {
  open("chat-1");
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByText(/You've used your 200 questions/)).not.toHaveTextContent("message box");
  expect(field()).toHaveValue("");
});
