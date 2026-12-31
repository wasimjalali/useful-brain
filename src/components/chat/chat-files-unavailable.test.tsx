import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ pathname: "/chat" }));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(window.location.search),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useParams: () => ({}),
}));
/** What the import of the code behind files does: it fails, or comes when it's let through. */
const code = vi.hoisted(() => ({ arrives: async (): Promise<void> => {}, once: null as Promise<object> | null }));
vi.mock("./files", async (original) => {
  await code.arrives();
  // A browser gives every import the same module.
  return (code.once ??= original<object>());
});

import { AppShell } from "@/components/shell/app-shell";
import { clearViewport, member } from "@/components/shell/test-support";
import { actionSuccess } from "@/lib/rag/app-errors";
import type { GroundedAnswerResponse } from "@/lib/rag/grounded-answer";
import { emptyEmbeddingStorageStatus } from "@/lib/rag/storage-records";
import { SAMPLE_WORKSPACE_BRANDING } from "@/lib/workspace-branding";

import { ChatSession } from "./chat-view";
import type { AskAction } from "./use-chat-turn";

const requests: string[] = [];
const ask = vi.fn<AskAction>(async () => actionSuccess({ question: "q", answer: "a", conversationId: "c-1" } as GroundedAnswerResponse));
const file = { id: "cf-1", conversationId: "c-1", name: "contract.pdf", size: 5, state: "ready", failure: null, addedAt: 1, expiresAt: 2 };

beforeEach(() => {
  clearViewport();
  requests.length = 0;
  ask.mockClear();
  vi.stubGlobal("EventSource", undefined);
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    if (!url.startsWith("/api/chat-files")) return new Response(null, { status: 404 });
    requests.push(`${init.method ?? "GET"} ${url}`);
    return Response.json(url.includes("?") ? { file } : { ...file, conversationId: null, state: init.method === "POST" ? "waiting" : "ready" });
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function chat(saved: boolean) {
  render(
    <AppShell canInvite={false} chatFiles connectedApps={null} embeddingStorageStatus={emptyEmbeddingStorageStatus} identity={member} initialConversations={[]} retrievalMode="keyword" retrievalReady workspace={SAMPLE_WORKSPACE_BRANDING}>
      <ChatSession askAction={ask} initialConversation={saved ? { id: "c-1", title: "Saved chat", turns: [] } : null} />
    </AppShell>,
  );
}
const field = () => screen.getByLabelText<HTMLTextAreaElement>("Question");
const paste = () => fireEvent.paste(field(), { clipboardData: { files: [new File(["hello"], "contract.pdf")], getData: () => "" } });
const UNKNOWN = "Couldn't check whether this chat has a file. Until that works, questions go without it.";

// In this order: once the code is here, it stays for the whole file.
it("a saved chat says so before a question goes out without its file, and when Check again fails too it names a reload", async () => {
  let fail!: () => void;
  code.arrives = () => new Promise((_, reject) => (fail = () => reject(new Error("chunk gone"))));
  chat(true);
  fireEvent.change(field(), { target: { value: "And now?" } });
  await waitFor(() => expect(fail).toBeDefined());
  expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  await act(async () => fail());
  expect(await screen.findByText(UNKNOWN)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();

  // It fails once more: the way on is a reload.
  code.arrives = async () => Promise.reject(new Error("chunk gone"));
  fireEvent.click(screen.getByRole("button", { name: "Check again" }));
  expect(await screen.findByText("Files couldn't be loaded. Reload the page and try again.")).toBeInTheDocument();
  expect(screen.getByText(UNKNOWN)).toBeInTheDocument();
  expect(requests).toEqual([]);
});

it("a blank chat has nothing to say until a file is added, and that says why it can't be", async () => {
  code.arrives = async () => Promise.reject(new Error("chunk gone"));
  chat(false);
  await act(async () => {});
  expect(screen.queryByText(UNKNOWN)).toBeNull();
  paste();
  expect(await screen.findByText("Files couldn't be loaded. Reload the page and try again.")).toBeInTheDocument();
});

it("a file pasted before the code is here waits for it", async () => {
  let arrive!: () => void;
  const arrived = new Promise<void>((resolve) => (arrive = resolve));
  code.arrives = () => arrived;
  chat(false);
  paste();
  await act(async () => {});
  expect(requests).toEqual([]);
  await act(async () => arrive());
  expect(await screen.findByRole("group", { name: "Your file in this chat: contract.pdf, for this whole chat" })).toBeInTheDocument();
  expect(requests.slice(0, 2)).toEqual(["POST /api/chat-files", "PUT /api/chat-files/cf-1/content"]);
});
