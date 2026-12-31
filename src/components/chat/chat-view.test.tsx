import { act, cleanup, fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({
  pathname: "/chat",
  // null follows window.location, the way Next keeps useSearchParams in step with pushState and replaceState.
  search: "" as string | null,
  push: vi.fn(),
  replace: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(nav.search ?? window.location.search),
  useRouter: () => ({ push: nav.push, replace: nav.replace, refresh: vi.fn() }),
  useParams: () => ({}),
}));

const fullLoad = vi.hoisted(() => vi.fn());
vi.mock("@/lib/full-load", () => ({ fullLoad }));

import { AppShell } from "@/components/shell/app-shell";
import { admin, clearViewport, member, setViewport } from "@/components/shell/test-support";
import type { ApprovalView as ApprovalRecord } from "@/lib/contracts/approvals";
import type { RunningTurnView } from "@/lib/contracts/chat";
import type { DocumentResponse } from "@/lib/contracts/library";
import { actionFailure, actionSuccess, AppError } from "@/lib/rag/app-errors";
import type { GroundedAnswerResponse } from "@/lib/rag/grounded-answer";
import { emptyEmbeddingStorageStatus } from "@/lib/rag/storage-records";
import { rememberViewedPerson } from "@/lib/chat/viewed-person";
import { SAMPLE_WORKSPACE_BRANDING } from "@/lib/workspace-branding";

import { forgetTitles } from "@/lib/dictation/title-list";

import { resetAnswering } from "./answering-store";
import { QUOTE_CLOSE_MS, QUOTE_OPEN_MS } from "./answer/cited-number";
import { loadQuoteCard } from "./answer/late-quote-card";
import { ChatSession, type ChatActions } from "./chat-view";
// Loaded on a press. Compiled here, so a busy machine doesn't spend a test's waits on it.
import "./document-picker";
import { NEW_CHAT, writeDraft } from "./drafts";
import { warmLateParts } from "./late-parts";
import type { ChatTurnState } from "./turn-model";
import type { AskAction, CancelAction } from "./use-chat-turn";

function result(rank: number, label: string, title: string, section: string, text: string, documentId: string) {
  return {
    rank,
    score: 0.9,
    chunkId: `chunk_${rank}`,
    source: `${documentId}.md`,
    section,
    text,
    tokenEstimate: 10,
    citationLabel: label,
    documentId,
    documentTitle: title,
    keywordScore: 0.868,
    vectorScore: 0.84,
    rerankScore: 0.991,
  };
}

function answerFor(
  text: string,
  overrides: Partial<GroundedAnswerResponse> = {},
): GroundedAnswerResponse {
  return {
    question: "q",
    answer: text,
    answerModel: "model",
    structuredAnswer: {
      answerType: "grounded",
      paragraphs: [
        { text: `${text} [1]. Eligible after six months [2].`, citations: ["[1]", "[2]"] },
      ],
    },
    retrieval: {
      embeddingModel: "embed",
      embeddingDimensions: 1024,
      results: [
        result(1, "[1]", "Parental Leave Policy", "Paid Leave Duration", "Eligible employees receive sixteen weeks of fully paid leave.", "bw_hr_parental_leave_policy"),
        result(2, "[2]", "Employee Handbook", "Eligibility", "Eligibility starts after six months of service.", "bw_hr_handbook"),
        result(3, "[3]", "Travel Policy", "Booking", "Book flights through the portal.", "bw_travel"),
      ],
    },
    conversationId: "conversation-1",
    assistantMessageId: "msg-1",
    corpusGenerationId: "g-c305cf57",
    ...overrides,
  };
}

const grounded = answerFor("You get sixteen weeks of paid leave");

const refusal: GroundedAnswerResponse = {
  ...grounded,
  assistantMessageId: "msg-refusal",
  answer: "I do not have enough retrieved evidence.",
  structuredAnswer: {
    answerType: "insufficient_evidence",
    paragraphs: [{ text: "I do not have enough retrieved evidence.", citations: [] }],
  },
  retrieval: { embeddingModel: "embed", embeddingDimensions: 1024, results: [] },
};

function stored(
  id: string,
  question: string,
  answer: GroundedAnswerResponse | null,
  extra: Partial<ChatTurnState> = {},
): ChatTurnState {
  return {
    id,
    question,
    answer,
    error: null,
    answerType: answer ? answer.structuredAnswer.answerType : null,
    latencyMs: 2100,
    passagesRetrieved: 8,
    feedback: null,
    documentRequested: false,
    ...extra,
  };
}

const document: DocumentResponse = {
  id: "bw_hr_parental_leave_policy",
  title: "Parental Leave Policy",
  version: "2.0",
  effectiveDate: "2026-02-01",
  reviewBy: null,
  ownerDepartment: "HR",
  fileName: "parental-leave-policy.md",
  readers: { kind: "everyone", names: [] },
  hasOriginal: false,
  sections: [{ heading: "Paid Leave Duration", text: "Eligible employees receive sixteen weeks of fully paid leave." }],
  spans: [{ section: 0, start: 0, end: 61, citation: "[1]", active: true }],
};

function makeActions(overrides: Partial<ChatActions> = {}): ChatActions {
  return {
    setFeedback: vi.fn(async () => actionSuccess(null)),
    requestDocument: vi.fn(async () => actionSuccess({ requested: true as const })),
    loadDocument: vi.fn(async () => actionSuccess(document)),
    loadConversation: vi.fn(async () => actionFailure(new AppError("INTERNAL_ERROR", "x", true))),
    startApproval: vi.fn(async () =>
      actionSuccess({ workflowId: "wf1", binding: { tool: "create_ticket" } as never }),
    ),
    decideApproval: vi.fn(async () => actionSuccess(null)),
    ...overrides,
  };
}

type RenderOptions = {
  askAction?: AskAction;
  cancelAction?: CancelAction;
  actions?: ChatActions;
  initialTurns?: ChatTurnState[];
  retrievalReady?: boolean;
  identity?: typeof member;
  suggestions?: Array<{ question: string; department: string }>;
  scopeDocumentId?: string | null;
  running?: RunningTurnView;
};

function renderChat(options: RenderOptions = {}) {
  // The scope arrives in the URL, as /chat?scope=<id>.
  if (options.scopeDocumentId) {
    nav.search = null;
    window.history.replaceState(null, "", `/chat?scope=${encodeURIComponent(options.scopeDocumentId)}`);
  }
  const actions = options.actions ?? makeActions();
  const tree = () => (
    <AppShell
      canInvite={false}
      connectedApps={null}
      deleteConversation={async () => actionSuccess(null)}
      embeddingStorageStatus={emptyEmbeddingStorageStatus}
      identity={options.identity ?? member}
      initialConversations={[]}
      retrievalMode="keyword"
      retrievalReady={options.retrievalReady ?? true}
      workspace={SAMPLE_WORKSPACE_BRANDING}
    >
      <ChatSession
        actions={actions}
        askAction={options.askAction ?? (async () => actionSuccess(grounded))}
        cancelAction={options.cancelAction}
        initialConversation={
          options.initialTurns
            ? { id: "conversation-1", title: "Saved chat", turns: options.initialTurns, running: options.running }
            : null
        }
        suggestions={options.suggestions}
      />
    </AppShell>
  );
  const view = render(tree());
  return { ...view, actions, rerenderChat: () => view.rerender(tree()) };
}

function askQuestion(text: string) {
  fireEvent.change(screen.getByLabelText("Question"), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
}

function panel(): HTMLElement {
  return document_.querySelector(".ub-panel") as HTMLElement;
}
const document_ = globalThis.document;

let replaceState: ReturnType<typeof vi.spyOn>;

// The page fetches the answer view once idle, before anyone can have an answer; late-parts.test.tsx covers the rest.
beforeAll(warmLateParts);

beforeEach(() => {
  nav.pathname = "/chat";
  nav.search = "";
  nav.push.mockClear();
  nav.replace.mockClear();
  clearViewport();
  window.history.replaceState(null, "", "/chat");
  replaceState = vi.spyOn(window.history, "replaceState");
});

afterEach(() => {
  // Leaving a chat mid-answer keeps polling its turn in the background: unmount here, then stop that poll, or it
  // lands in a later test's fetch.
  cleanup();
  resetAnswering();
  replaceState.mockRestore();
  clearViewport();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("empty chat", () => {
  it("shows the heading, the composer and the asker's suggestions", () => {
    renderChat({
      suggestions: [
        { question: "How long are system logs kept?", department: "Engineering" },
        { question: "What is the first-response target for a P1 ticket?", department: "Support" },
      ],
    });
    expect(screen.getByRole("heading", { name: "Ask about Brightwell" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "34 documents" })).toHaveAttribute("href", "/library");
    expect(screen.getByPlaceholderText("Ask a question")).toBeInTheDocument();
    expect(screen.getByText("Engineering")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /How long are system logs kept/ }));
    expect(screen.getByLabelText("Question")).toHaveValue("How long are system logs kept?");
  });

  it("shows no suggestion rows when there are none", () => {
    renderChat({ suggestions: [] });
    expect(within(screen.getByRole("main")).queryByRole("list")).toBeNull();
  });

  it("shows a setup state when an admin's corpus has no active generation", () => {
    renderChat({ retrievalReady: false, identity: admin });
    expect(screen.getByText("Upload documents in Sources, then promote the draft they build. Then people can ask about them.")).toBeInTheDocument();
  });

  it("sends the Library scope on the first turn only", async () => {
    const askAction = vi.fn<AskAction>(async () => actionSuccess(grounded));
    renderChat({ askAction, scopeDocumentId: "bw_hr_parental_leave_policy" });
    askQuestion("one");
    await screen.findByText(/You get sixteen weeks/);
    askQuestion("two");
    await screen.findAllByText(/You get sixteen weeks/);
    expect(askAction.mock.calls[0][0].scopeDocumentId).toBe("bw_hr_parental_leave_policy");
    expect(askAction.mock.calls[1][0]).not.toHaveProperty("scopeDocumentId");
  });

  it("a new question after a first one that was never stored stays on the document, and the chip says so", async () => {
    const askAction = vi.fn<AskAction>(async () => actionFailure(new AppError("INTERNAL_ERROR", "x", true)));
    renderChat({ askAction, scopeDocumentId: "bw_hr_parental_leave_policy" });
    askQuestion("one");
    await screen.findByRole("button", { name: "Retry" });
    expect(screen.getByRole("group", { name: /^Asking about/ })).toBeInTheDocument();
    askQuestion("two");
    await waitFor(() => expect(askAction).toHaveBeenCalledTimes(2));
    expect(askAction.mock.calls[1][0]).toMatchObject({ question: "two", scopeDocumentId: "bw_hr_parental_leave_policy" });
  });

  it("a scoped new chat opens the document beside it and says what it asks about", async () => {
    const askAction = vi.fn<AskAction>(async () => actionSuccess(grounded));
    renderChat({ askAction, scopeDocumentId: "bw_hr_parental_leave_policy" });
    const reader = screen.getByRole("complementary", { name: "Document" });
    expect(await within(reader).findByRole("heading", { level: 2, name: "Parental Leave Policy" })).toBeInTheDocument();
    const chip = screen.getByRole("group", { name: "Asking about Parental Leave Policy, for this question only" });
    expect(chip).toHaveTextContent("Asking about Parental Leave Policy");
    expect(screen.getByLabelText("Question")).toHaveAttribute("placeholder", "Ask about this document");

    // Dropping the scope asks about every document, and the link forgets it.
    fireEvent.click(within(chip).getByRole("button", { name: "Ask about every document instead" }));
    expect(screen.queryByRole("group", { name: /^Asking about/ })).toBeNull();
    expect(new URLSearchParams(window.location.search).has("scope")).toBe(false);
    askQuestion("one");
    await screen.findByText(/You get sixteen weeks/);
    expect(askAction.mock.calls[0][0]).not.toHaveProperty("scopeDocumentId");
  });

  it("New chat after a scoped question starts an unscoped chat", async () => {
    const askAction = vi.fn<AskAction>(async () => actionSuccess(grounded));
    renderChat({ askAction, scopeDocumentId: "bw_hr_parental_leave_policy" });
    askQuestion("one");
    await screen.findByText(/You get sixteen weeks/);
    expect(new URLSearchParams(window.location.search).has("scope")).toBe(false);
    fireEvent.click(within(document_.querySelector("#app-rail") as HTMLElement).getByRole("link", { name: /New chat/ }));
    expect(screen.queryByRole("group", { name: /^Asking about/ })).toBeNull();
    expect(screen.getByLabelText("Question")).toHaveAttribute("placeholder", "Ask a question");
    askQuestion("two");
    await vi.waitFor(() => expect(askAction).toHaveBeenCalledTimes(2));
    expect(askAction.mock.calls[0][0].scopeDocumentId).toBe("bw_hr_parental_leave_policy");
    expect(askAction.mock.calls[1][0]).not.toHaveProperty("scopeDocumentId");
  });

  it("New chat on a scoped chat not yet asked drops the scope", () => {
    renderChat({ scopeDocumentId: "bw_hr_parental_leave_policy" });
    expect(screen.getByRole("group", { name: /^Asking about/ })).toBeInTheDocument();
    fireEvent.click(within(document_.querySelector("#app-rail") as HTMLElement).getByRole("link", { name: /New chat/ }));
    expect(window.location.pathname + window.location.search).toBe("/chat");
    expect(screen.queryByRole("group", { name: /^Asking about/ })).toBeNull();
  });

  it("a scoped chat offers no starter questions about other documents", () => {
    renderChat({
      scopeDocumentId: "bw_hr_parental_leave_policy",
      suggestions: [{ question: "What is the P1 response target?", department: "support" }],
    });
    expect(screen.queryByText("What is the P1 response target?")).toBeNull();
  });

  it("View as with a scope doesn't open the reader with the admin's own rights", async () => {
    nav.search = "viewAs=p1&scope=bw_hr_parental_leave_policy";
    renderChat({ identity: admin });
    await act(async () => {});
    expect(screen.queryByRole("complementary", { name: "Document" })).toBeNull();
  });

  it("View as names the document only once the person viewed as is known to read it", async () => {
    nav.search = "viewAs=p1&scope=bw_hr_parental_leave_policy";
    const actions = makeActions();
    renderChat({ actions, identity: admin });
    expect(await screen.findByRole("group", { name: "Asking about Parental Leave Policy, for this question only" })).toBeInTheDocument();
    expect(actions.loadDocument).toHaveBeenCalledWith({ documentId: "bw_hr_parental_leave_policy", viewAs: "p1" });
    expect(screen.queryByRole("complementary", { name: "Document" })).toBeNull();
  });

  it("View as doesn't name a document the person viewed as can't read, even one the admin has open", async () => {
    nav.search = "viewAs=p1&scope=bw_hr_parental_leave_policy&doc=bw_hr_parental_leave_policy";
    window.history.replaceState(null, "", `/chat?${nav.search}`);
    const loadDocument = vi.fn<ChatActions["loadDocument"]>(async (input) =>
      input.viewAs ? actionFailure(new AppError("NOT_FOUND", "x", false)) : actionSuccess(document),
    );
    renderChat({ actions: makeActions({ loadDocument }), identity: admin });
    await act(async () => {});
    expect(screen.getByRole("group", { name: "Asking about this document, for this question only" })).toBeInTheDocument();
  });

  it("after Ask about this, the document stays open when the answer arrives", async () => {
    renderChat({ scopeDocumentId: "bw_hr_parental_leave_policy" });
    await screen.findByRole("group", { name: "Asking about Parental Leave Policy, for this question only" });
    askQuestion("one");
    await screen.findByText(/You get sixteen weeks/);
    expect(screen.getByRole("complementary", { name: "Document" })).toBeInTheDocument();
    // The answer's evidence is one click away, as for any answer.
    fireEvent.click(screen.getByRole("button", { name: /^Evidence, / }));
    expect(screen.queryByRole("complementary", { name: "Document" })).toBeNull();
    expect(screen.getByRole("complementary", { name: "Evidence" })).toBeInTheDocument();
  });

  it("the chip goes once the scoped question is asked", async () => {
    renderChat({ scopeDocumentId: "bw_hr_parental_leave_policy" });
    await screen.findByRole("group", { name: "Asking about Parental Leave Policy, for this question only" });
    askQuestion("one");
    await screen.findByText(/You get sixteen weeks/);
    expect(screen.queryByRole("group", { name: /^Asking about/ })).toBeNull();
  });
  it("under 1200px, a scoped new chat names the document with no sheet over the field, also after asking", async () => {
    setViewport(1100);
    const { rerenderChat } = renderChat({ scopeDocumentId: "bw_hr_parental_leave_policy" });
    await screen.findByRole("group", { name: "Asking about Parental Leave Policy, for this question only" });
    expect(screen.queryByRole("dialog", { name: "Evidence" })).toBeNull();
    expect(screen.getByLabelText("Question")).toHaveFocus();
    askQuestion("one");
    await screen.findByText(/You get sixteen weeks/);
    rerenderChat();
    expect(screen.queryByRole("dialog", { name: "Evidence" })).toBeNull();
    expect(new URLSearchParams(window.location.search).has("evidence")).toBe(false);
  });
});

describe("answer", () => {
  it("numbers chips from the validated citations and lists only cited sources", async () => {
    renderChat();
    askQuestion("How much parental leave do I get?");
    await screen.findByText(/You get sixteen weeks/);
    // A fresh answer shows in a few quick steps; its chips come with their words.
    expect(await screen.findByRole("button", { name: "Citation 2" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Citation 1" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Citation 3" })).toBeNull();
    expect(screen.getByRole("button", { name: "Open citation 1: Paid Leave Duration" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Open citation 3/ })).toBeNull();
    expect(screen.getByPlaceholderText("Ask a follow-up")).toBeInTheDocument();
  });

  it("moves the URL without a router push and lists the chat in the rail", async () => {
    renderChat();
    askQuestion("How much parental leave do I get?");
    await screen.findByText(/You get sixteen weeks/);
    expect(replaceState).toHaveBeenCalledWith(null, "", "/chat/conversation-1");
    expect(nav.push).not.toHaveBeenCalled();
    expect(screen.getByRole("link", { name: "How much parental leave do I get?" })).toHaveAttribute(
      "href",
      "/chat/conversation-1",
    );
  });

  it("shows the stored meta once the stored turn is read back", async () => {
    const actions = makeActions({
      loadConversation: vi.fn(async () =>
        actionSuccess({
          id: "conversation-1",
          title: "t",
          createdAt: 0,
          updatedAt: 0,
          turns: [stored("msg-1", "q", grounded, { latencyMs: 2100, passagesRetrieved: 8 }) as never],
        }),
      ),
    });
    renderChat({ actions });
    askQuestion("How much parental leave do I get?");
    expect(await screen.findByText("Answered in 2.1 s")).toBeInTheDocument();
  });

  it("renders the host action note as plain text without a chip or a source", async () => {
    const withNote = answerFor("That fits P1", {
      structuredAnswer: {
        answerType: "grounded",
        paragraphs: [
          { text: "That fits P1 [1].", citations: ["[1]"] },
          { text: "I've prepared the ticket for the Support desk.", citations: [], kind: "action_note" } as never,
        ],
      },
    });
    renderChat({ askAction: async () => actionSuccess(withNote) });
    askQuestion("Open a P1 ticket");
    expect(await screen.findByText("I've prepared the ticket for the Support desk.")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /^Citation/ })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: /^Open citation/ })).toHaveLength(1);
  });

  it("keeps the transcript, then clears it on New chat even though the URL stays /chat", async () => {
    renderChat();
    askQuestion("one");
    await screen.findByText(/You get sixteen weeks/);
    fireEvent.click(screen.getAllByRole("link", { name: /New chat/ })[0]);
    expect(screen.getByRole("heading", { name: "Ask about Brightwell" })).toBeInTheDocument();
    expect(screen.queryByText(/You get sixteen weeks/)).toBeNull();
  });

  it("keeps an in-flight answer out of the next chat", async () => {
    let resolveAsk: (value: Awaited<ReturnType<AskAction>>) => void = () => {};
    const askAction = vi.fn<AskAction>(() => new Promise((resolve) => { resolveAsk = resolve; }));
    renderChat({ askAction });
    askQuestion("one");
    fireEvent.click(screen.getAllByRole("link", { name: /New chat/ })[0]);
    await act(async () => {
      resolveAsk(actionSuccess(grounded));
    });
    expect(screen.queryByText(/You get sixteen weeks/)).toBeNull();
    expect(replaceState).not.toHaveBeenCalledWith(null, "", "/chat/conversation-1");
  });
});

describe("working state", () => {
  it("says nothing until the run reports a step, then follows it (here through the poll fallback)", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ stage: "reading", passages: 8 }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    renderChat({ askAction: () => new Promise(() => undefined) });
    askQuestion("How much parental leave do I get?");
    // The progress line in the thread (the composer has a status region of its own).
    const progress = () => within(screen.getByRole("log")).getByRole("status");
    // No step is made up before the server reports one.
    expect(progress()).toHaveTextContent("");
    await act(async () => {});
    await vi.waitFor(() => expect(progress()).toHaveTextContent("Reading 8 passages"));
  });

  it("disables Retry on every older turn while an answer runs", async () => {
    const failed: ChatTurnState = { id: "m-failed", question: "older", answer: null, error: null, cancelled: true };
    renderChat({ askAction: () => new Promise(() => {}), initialTurns: [failed, stored("msg-1", "answered", grounded)] });
    const retries = () => screen.getAllByRole("button", { name: "Retry" });
    expect(retries()).toHaveLength(2);
    for (const button of retries()) expect(button).toBeEnabled();
    askQuestion("newer");
    await screen.findByText("newer");
    for (const button of retries()) expect(button).toBeDisabled();
  });

  it("turns Send into Stop and cancels by request id, then offers a retry", async () => {
    const askAction = vi.fn<AskAction>(() => new Promise(() => undefined));
    const cancelAction = vi.fn<CancelAction>(async () => actionSuccess({ conversationId: "conversation-cancelled", runId: "m-stopped" }));
    renderChat({ askAction, cancelAction });
    askQuestion("one");
    fireEvent.click(await screen.findByRole("button", { name: "Stop" }));
    expect(await screen.findByText("You stopped this answer. Your question is saved.")).toBeInTheDocument();
    // The person's own choice, not a failure.
    expect(screen.queryByRole("alert")).toBeNull();
    expect(cancelAction).toHaveBeenCalledWith(expect.any(String));
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });
});

describe("error and retry", () => {
  it("shows the error alert and re-runs a stored failed turn through retryOfMessageId", async () => {
    const askAction = vi.fn<AskAction>(async () => actionSuccess(grounded));
    renderChat({
      askAction,
      initialTurns: [stored("msg-failed", "How much parental leave do I get?", null, { error: "x", answerType: null })],
    });
    expect(screen.getByRole("alert")).toHaveTextContent("The answer stopped before it finished. Your question is saved.");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByText(/You get sixteen weeks/);
    expect(askAction).toHaveBeenCalledWith(
      expect.objectContaining({ retryOfMessageId: "msg-failed", conversationId: "conversation-1" }),
    );
    expect(screen.queryByRole("alert")).toBeNull();
    // The retry took the failed turn's place: one answer, not two turns.
    expect(screen.getAllByRole("button", { name: "Good answer" })).toHaveLength(1);
  });

  it("retries a live failure through the stored message id", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ stage: "failed", conversationId: "conversation-1" })));
    const askAction = vi
      .fn<AskAction>()
      .mockResolvedValueOnce(actionSuccess(grounded))
      .mockResolvedValueOnce({ ok: false, error: { code: "PROVIDER_TEMPORARY", message: "down", retryable: true } })
      .mockResolvedValueOnce(actionSuccess(answerFor("Second try works")));
    const actions = makeActions({
      loadConversation: vi.fn(async () =>
        actionSuccess({
          id: "conversation-1",
          title: "t",
          createdAt: 0,
          updatedAt: 0,
          turns: [stored("msg-live-failed", "two", null, { requestId: askAction.mock.calls[1]?.[0].requestId, error: "x", answerType: null }) as never],
        }),
      ),
    });
    renderChat({ askAction, actions });
    askQuestion("one");
    await screen.findByText(/You get sixteen weeks/);
    askQuestion("two");
    const alert = await screen.findByRole("alert");
    fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));
    await screen.findByText(/Second try works/);
    expect(askAction).toHaveBeenLastCalledWith(expect.objectContaining({ retryOfMessageId: "msg-live-failed" }));
  });
});

describe("feedback", () => {
  it("saves, reads back and clears the person's feedback", async () => {
    const actions = makeActions();
    renderChat({ actions });
    askQuestion("one");
    await screen.findByText(/You get sixteen weeks/);

    fireEvent.click(screen.getByRole("button", { name: "Good answer" }));
    expect(actions.setFeedback).toHaveBeenLastCalledWith("msg-1", "up", null);
    expect(screen.getByRole("button", { name: "Good answer" })).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(screen.getByRole("button", { name: "Good answer" }));
    await waitFor(() => expect(actions.setFeedback).toHaveBeenLastCalledWith("msg-1", null, null));
    expect(screen.getByRole("button", { name: "Good answer" })).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(screen.getByRole("button", { name: "Bad answer" }));
    await waitFor(() => expect(actions.setFeedback).toHaveBeenLastCalledWith("msg-1", "down", null));
  });

  it("shows feedback saved earlier when a conversation reloads", () => {
    renderChat({ initialTurns: [stored("msg-1", "q", grounded, { feedback: "down" })] });
    expect(screen.getByRole("button", { name: "Bad answer" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Good answer" })).toHaveAttribute("aria-pressed", "false");
  });

  it("offers reasons after a down vote, and saves a pick, a change and a clear", async () => {
    const actions = makeActions();
    renderChat({ actions, initialTurns: [stored("msg-1", "q", grounded)] });
    const chip = (name: string) => screen.getByRole("button", { name });
    expect(screen.queryByRole("group", { name: /What was wrong/ })).toBeNull();

    fireEvent.click(chip("Bad answer"));
    expect(actions.setFeedback).toHaveBeenLastCalledWith("msg-1", "down", null);
    for (const [name, sent] of [["Wrong", "wrong"], ["Outdated", "outdated"], ["Outdated", null]] as const) {
      fireEvent.click(chip(name));
      await waitFor(() => expect(actions.setFeedback).toHaveBeenLastCalledWith("msg-1", "down", sent));
    }
    fireEvent.click(chip("Good answer"));
    expect(screen.queryByRole("group", { name: /What was wrong/ })).toBeNull();
  });

  it("saves one vote at a time, so quick clicks end with the last choice", async () => {
    const replies: Array<(ok: boolean) => void> = [];
    const setFeedback = vi.fn<ChatActions["setFeedback"]>(
      () =>
        new Promise((resolve) => {
          replies.push((ok) =>
            resolve(ok ? actionSuccess(null) : actionFailure(new AppError("INTERNAL_ERROR", "x", true))),
          );
        }),
    );
    renderChat({ actions: makeActions({ setFeedback }), initialTurns: [stored("msg-1", "q", grounded)] });
    for (const name of ["Bad answer", "Wrong", "Incomplete"]) fireEvent.click(screen.getByRole("button", { name }));
    expect(setFeedback).toHaveBeenCalledTimes(1);
    await act(async () => replies[0](true));
    expect(setFeedback).toHaveBeenCalledTimes(2);
    expect(setFeedback).toHaveBeenLastCalledWith("msg-1", "down", "incomplete");
    // The last save fails: the answer shows what is stored, the vote with no reason.
    await act(async () => replies[1](false));
    expect(screen.getByRole("button", { name: "Bad answer" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Incomplete" })).toHaveAttribute("aria-pressed", "false");
  });

  it("shows a stored reason when a conversation reloads", () => {
    renderChat({ initialTurns: [stored("msg-1", "q", grounded, { feedback: "down", feedbackReason: "outdated" })] });
    expect(screen.getByRole("button", { name: "Outdated" })).toHaveAttribute("aria-pressed", "true");
  });

  it("puts the button back and says so when saving fails", async () => {
    const actions = makeActions({
      setFeedback: vi.fn(async () => actionFailure(new AppError("INTERNAL_ERROR", "x", true))),
    });
    renderChat({ actions, initialTurns: [stored("msg-1", "q", grounded)] });
    fireEvent.click(screen.getByRole("button", { name: "Good answer" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Your feedback could not be saved.");
    expect(screen.getByRole("button", { name: "Good answer" })).toHaveAttribute("aria-pressed", "false");
  });

  it("asks an answered question again as a new turn from Retry", async () => {
    const askAction = vi.fn<AskAction>(async () => actionSuccess(grounded));
    renderChat({ askAction, initialTurns: [stored("msg-1", "q", grounded)] });
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await vi.waitFor(() => expect(askAction).toHaveBeenCalled());
    expect(askAction.mock.calls[0][0]).not.toHaveProperty("retryOfMessageId");
    expect(askAction.mock.calls[0][0].question).toBe("q");
  });
});

describe("no evidence", () => {
  const refusalTurn = stored("msg-refusal", "When is the 2027 holiday calendar published?", refusal, {
    answerType: "insufficient_evidence",
    latencyMs: 1400,
  });

  it("refuses without guessing and shows how many documents were searched", () => {
    renderChat({ initialTurns: [refusalTurn] });
    expect(screen.getByText(/I couldn't find this in the documents you can read, so I won't guess\./)).toBeInTheDocument();
    expect(screen.getByText("Searched 34 documents · 1.4 s")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Evidence/ })).toBeNull();
  });

  it("puts the refused question back in the field to edit, with focus at its end", () => {
    renderChat({ initialTurns: [refusalTurn] });
    fireEvent.click(screen.getByRole("button", { name: "Edit question" }));
    const field = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Question" });
    expect(field).toHaveValue(refusalTurn.question);
    expect(field).toHaveFocus();
    expect(field.selectionStart).toBe(refusalTurn.question.length);
  });

  it("searches the documents for the refused question", async () => {
    setViewport(1440);
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ chats: [], documents: [] })));
    try {
      renderChat({ initialTurns: [refusalTurn] });
      fireEvent.click(screen.getByRole("button", { name: "Search documents" }));
      const search = await screen.findByRole("dialog", { name: "Search" });
      expect(await within(search).findByRole("combobox")).toHaveValue(refusalTurn.question);
      expect(within(search).getByRole("tab", { name: "Documents" })).toHaveAttribute("aria-selected", "true");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  const closestDocuments = [{ documentId: document.id, title: document.title, section: "Eligibility" }];

  it("opens a closest document at its section, on a stored refusal", async () => {
    setViewport(1440);
    const loadDocument = vi.fn(async () => actionSuccess({ ...document, spans: undefined }));
    renderChat({ actions: makeActions({ loadDocument }), initialTurns: [{ ...refusalTurn, closestDocuments }] });
    fireEvent.click(within(screen.getByRole("list", { name: "Closest documents" })).getByRole("button"));
    await waitFor(() => expect(loadDocument).toHaveBeenCalledWith({ documentId: document.id }));
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("section")).toBe("Eligibility"));
    expect(new URLSearchParams(window.location.search).get("doc")).toBe(document.id);
    expect(new URLSearchParams(window.location.search).get("c")).toBeNull();
  });

  it("shows a fresh refusal's closest documents, and drops them when the stored chat no longer has them", async () => {
    const reread = Promise.withResolvers<void>();
    const loadConversation = vi.fn(async () => {
      await reread.promise;
      return actionSuccess({ id: "conversation-1", title: "t", createdAt: 0, updatedAt: 0, turns: [refusalTurn as never] });
    });
    renderChat({
      actions: makeActions({ loadConversation }),
      askAction: async () => actionSuccess({ ...refusal, closestDocuments } as never),
    });
    askQuestion("Can I work from home all week?");
    expect(await screen.findByRole("list", { name: "Closest documents" })).toBeInTheDocument();
    reread.resolve();
    await waitFor(() => expect(screen.queryByRole("list", { name: "Closest documents" })).toBeNull());
    expect(screen.getByRole("button", { name: "Edit question" })).toBeInTheDocument();
  });

  it("requests the document once and ends in a disabled Requested state", async () => {
    const actions = makeActions();
    renderChat({ actions, initialTurns: [refusalTurn] });
    fireEvent.click(screen.getByRole("button", { name: "Request this document" }));
    await screen.findByText("Requested");
    expect(actions.requestDocument).toHaveBeenCalledWith("msg-refusal");
    expect(screen.getByText(/What happens to it shows in Library/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Request this document" })).toBeNull();
  });

  it("shows an already requested document as Requested after a reload", () => {
    renderChat({ initialTurns: [{ ...refusalTurn, documentRequested: true }] });
    expect(screen.getByText("Requested")).toBeInTheDocument();
  });

  it("shows the outcome when an admin resolved the request after this refusal was read", async () => {
    const actions = makeActions({
      requestDocument: vi.fn(async () => actionSuccess({ requested: false as const, outcome: "declined" as const })),
    });
    renderChat({ actions, initialTurns: [refusalTurn] });
    fireEvent.click(screen.getByRole("button", { name: "Request this document" }));
    expect(await screen.findByText("Declined")).toBeInTheDocument();
    expect(screen.queryByText("Requested")).toBeNull();
  });

  // Sent unchanged it names the answer it repeats, so Brain reads it where it was first asked and picks the documents.
  it.each([
    ["Ask again", "answered", "", "msg-refusal"],
    ["Ask again", "answered", " And in Dublin?", undefined],
    ["Edit question", "declined", "", "msg-refusal"],
    ["Edit question", "declined", " And in Dublin?", undefined],
  ] as const)("%s on a request that was %s, sent with %j added, repeats %s", async (button, outcome, added, repeatOfMessageId) => {
    const askAction = vi.fn<AskAction>(async () => actionSuccess(grounded));
    renderChat({ askAction, initialTurns: [{ ...refusalTurn, requestOutcome: { outcome, refusedAgain: false } }] });
    fireEvent.click(screen.getByRole("button", { name: button }));
    const field = screen.getByLabelText<HTMLTextAreaElement>("Question");
    expect(field).toHaveValue(refusalTurn.question);
    if (added) fireEvent.change(field, { target: { value: `${field.value}${added}` } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await screen.findByText(/You get sixteen weeks/);
    expect(askAction.mock.calls[0][0]).toMatchObject({ question: `${refusalTurn.question}${added}`, conversationId: "conversation-1" });
    expect(askAction.mock.calls[0][0].repeatOfMessageId).toBe(repeatOfMessageId);
  });

  it("a refusal from after the outcome is requested again", async () => {
    const actions = makeActions();
    renderChat({ actions, initialTurns: [{ ...refusalTurn, requestOutcome: { outcome: "answered", refusedAgain: true } }] });
    fireEvent.click(screen.getByRole("button", { name: "Request again" }));
    await screen.findByText("Requested");
    expect(actions.requestDocument).toHaveBeenCalledWith("msg-refusal");
    expect(screen.queryByText(/your last request/)).toBeNull();
  });

  it("keeps the button and says so when the request fails", async () => {
    const actions = makeActions({
      requestDocument: vi.fn(async () => actionFailure(new AppError("INTERNAL_ERROR", "x", true))),
    });
    renderChat({ actions, initialTurns: [refusalTurn] });
    fireEvent.click(screen.getByRole("button", { name: "Request this document" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The request could not be sent.");
    expect(screen.getByRole("button", { name: "Request this document" })).toBeInTheDocument();
  });
});

describe("evidence panel", () => {
  const turn = () => stored("msg-1", "How much parental leave do I get?", grounded);

  it("opens the cited passages and what the search also read from the stored snapshot, and keeps it in the URL", () => {
    renderChat({ initialTurns: [turn()] });
    expect(panel()).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Evidence/ }));
    expect(panel()).toHaveTextContent("Parental Leave Policy");
    expect(panel().querySelectorAll("[data-passage]")).toHaveLength(2);
    expect(window.location.search).toBe("?evidence=cited");
    fireEvent.click(within(panel()).getByRole("button", { name: /^Also read, not cited/ }));
    expect(panel()).toHaveTextContent("Travel Policy");

    fireEvent.click(within(panel()).getByRole("button", { name: "Close evidence" }));
    expect(panel()).toBeNull();
    expect(window.location.search).toBe("");
  });
  it("a citation reloads its spans when the reader shows that document opened from Also read", async () => {
    const sameDocument = answerFor("You get sixteen weeks of paid leave", {
      retrieval: {
        ...grounded.retrieval,
        results: [
          ...grounded.retrieval.results.slice(0, 2),
          result(3, "[3]", "Parental Leave Policy", "Booking", "Book leave in PeopleDesk.", "bw_hr_parental_leave_policy"),
        ],
      },
    });
    // Brain returns spans only for a message's citation.
    const actions = makeActions({
      loadDocument: vi.fn(async (input: { messageId?: string }) =>
        actionSuccess(input.messageId ? document : { ...document, spans: undefined }),
      ),
    });
    renderChat({ actions, initialTurns: [stored("msg-1", "How much parental leave do I get?", sameDocument)] });
    fireEvent.click(screen.getByRole("button", { name: /^Evidence/ }));
    fireEvent.click(within(panel()).getByRole("button", { name: /^Also read, not cited/ }));
    fireEvent.click(within(panel()).getByRole("button", { name: /Booking/ }));
    await within(panel()).findByRole("heading", { level: 2, name: "Parental Leave Policy" });
    expect(actions.loadDocument).toHaveBeenLastCalledWith({ documentId: "bw_hr_parental_leave_policy" });
    // The same document, but now for a citation: its spans have to come.
    fireEvent.click(screen.getAllByRole("button", { name: "Citation 1" })[0]);
    expect(actions.loadDocument).toHaveBeenLastCalledWith({
      documentId: "bw_hr_parental_leave_policy",
      messageId: "msg-1",
      citation: "[1]",
    });
  });

  it("offers Retry, then Sign in, when the reader can't load its document", async () => {
    const loadDocument = vi
      .fn<ChatActions["loadDocument"]>()
      .mockResolvedValueOnce(actionFailure(new AppError("INTERNAL_ERROR", "x", true)))
      .mockResolvedValueOnce(actionFailure(new AppError("AUTH_REQUIRED", "x", false)));
    renderChat({ actions: makeActions({ loadDocument }), initialTurns: [turn()] });
    fireEvent.click(screen.getAllByRole("button", { name: "Citation 1" })[0]);
    fireEvent.click(await within(panel()).findByRole("button", { name: "Retry" }));
    expect(await within(panel()).findByRole("button", { name: "Sign in" })).toBeInTheDocument();
    expect(loadDocument).toHaveBeenCalledTimes(2);
  });

  it("opens a passage the answer didn't cite without spans, and gives admins the Index (collapsed)", async () => {
    const actions = makeActions({ loadDocument: vi.fn(async () => actionSuccess({ ...document, spans: undefined })) });
    renderChat({ actions, initialTurns: [turn()], identity: admin });
    fireEvent.click(screen.getByRole("button", { name: /^Evidence/ }));
    fireEvent.click(within(panel()).getByRole("button", { name: /^Also read, not cited/ }));
    fireEvent.click(within(panel()).getByRole("button", { name: /Travel Policy/ }));
    await within(panel()).findByRole("heading", { level: 2, name: "Parental Leave Policy" });
    expect(actions.loadDocument).toHaveBeenLastCalledWith({ documentId: expect.any(String) });
    fireEvent.click(within(panel()).getByRole("button", { name: "Expand" }));
    fireEvent.click(within(panel()).getByRole("button", { name: /^Index/ }));
    // The answer's own search mode: its passages carry vector scores, so it searched both ways.
    expect(within(panel()).getByText("Hybrid search")).toBeInTheDocument();
    expect(within(panel()).getByRole("button", { name: "Copy document ID" })).toBeInTheDocument();
    // Asking about it starts a new chat scoped to it, with the document still open beside it.
    fireEvent.click(within(panel()).getByRole("button", { name: "Ask about this" }));
    expect(nav.push).toHaveBeenCalledWith(expect.stringMatching(/^\/chat\?scope=[^&]+$/));
  });

  it("reopens from an older link that named the Retrieved tab", () => {
    nav.search = "evidence=retrieved";
    renderChat({ initialTurns: [turn()] });
    expect(within(panel()).getByRole("heading", { name: "Evidence" })).toBeInTheDocument();
  });
  it("links a hovered chip to its passage", () => {
    renderChat({ initialTurns: [turn()] });
    fireEvent.click(screen.getByRole("button", { name: /^Evidence/ }));
    fireEvent.mouseEnter(screen.getAllByRole("button", { name: "Citation 2" })[0]);
    const passage = panel().querySelector('[data-passage="2"]') as HTMLElement;
    expect(passage).toHaveAttribute("data-active", "true");
    expect(panel().querySelector('[data-passage="1"]')).not.toHaveAttribute("data-active");
  });

  it("shows retrieval details (scores, chunk ids, generation) to admins only, collapsed", () => {
    const { unmount } = renderChat({ initialTurns: [turn()], identity: member });
    fireEvent.click(screen.getByRole("button", { name: /^Evidence/ }));
    expect(within(panel()).queryByRole("button", { name: /Retrieval details/ })).toBeNull();
    expect(panel()).not.toHaveTextContent("g-c305cf57");
    unmount();

    renderChat({ initialTurns: [turn()], identity: admin });
    fireEvent.click(screen.getByRole("button", { name: /^Evidence/ }));
    const toggle = within(panel()).getByRole("button", { name: /Retrieval details/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    const table = within(panel()).getByRole("table", { name: "Retrieved passages" });
    expect(table).toHaveTextContent("0.99");
    expect(within(table).getAllByRole("button", { name: "Copy chunk ID" })).toHaveLength(3);
    expect(panel()).toHaveTextContent("g-c305cf57");
  });
  it("opens the document with the message and citation, then goes back to evidence", async () => {
    const actions = makeActions();
    renderChat({ actions, initialTurns: [turn()] });
    fireEvent.click(screen.getByRole("button", { name: /^Evidence/ }));
    fireEvent.click(within(panel()).getAllByRole("button", { name: /Open document/ })[0]);
    expect(await within(panel()).findByRole("heading", { name: "Parental Leave Policy" })).toBeInTheDocument();
    expect(actions.loadDocument).toHaveBeenCalledWith({
      documentId: "bw_hr_parental_leave_policy",
      messageId: "msg-1",
      citation: "[1]",
    });
    // Beside the chat the reader is quiet; its details show expanded.
    expect(panel()).not.toHaveTextContent("1 Feb 2026");
    fireEvent.click(within(panel()).getByRole("button", { name: "Expand" }));
    expect(within(panel()).getByRole("complementary", { name: "About this document" })).toHaveTextContent("1 Feb 2026");
    expect(window.document.querySelector(".ub-shell")).toHaveAttribute("data-panel", "expanded");
    fireEvent.click(within(panel()).getByRole("button", { name: "Collapse" }));
    expect(window.document.querySelector(".ub-shell")).toHaveAttribute("data-panel", "docked");
    expect(window.location.search).toContain("doc=bw_hr_parental_leave_policy");
    expect(window.location.search).toContain("c=1");

    fireEvent.click(within(panel()).getByRole("button", { name: "Back to evidence" }));
    expect(within(panel()).getByRole("heading", { name: "Evidence" })).toBeInTheDocument();
    expect(window.location.search).toBe("?evidence=cited");
  });

  it("shows a quiet message when the document is not available", async () => {
    const actions = makeActions({
      loadDocument: vi.fn(async () => actionFailure(new AppError("NOT_FOUND", "x", false))),
    });
    renderChat({ actions, initialTurns: [turn()] });
    fireEvent.click(screen.getByRole("button", { name: /^Evidence/ }));
    fireEvent.click(within(panel()).getAllByRole("button", { name: /Open document/ })[0]);
    expect(await within(panel()).findByText("This document isn't available")).toBeInTheDocument();
    expect(panel()).not.toHaveTextContent("Version");
  });

  it("opens the reader from a deep link", async () => {
    nav.search = "evidence=cited&doc=bw_hr_parental_leave_policy&c=1";
    window.history.replaceState(null, "", "/chat?evidence=cited&doc=bw_hr_parental_leave_policy&c=1");
    const actions = makeActions();
    renderChat({ actions, initialTurns: [turn()] });
    expect(await within(panel()).findByRole("heading", { name: "Parental Leave Policy" })).toBeInTheDocument();
    expect(actions.loadDocument).toHaveBeenCalledWith({
      documentId: "bw_hr_parental_leave_policy",
      messageId: "msg-1",
      citation: "[1]",
    });
  });

  it.each([
    ["names an earlier answer", "&m=msg-old", { messageId: "msg-old", citation: "[1]" }],
    ["names no answer", "", { messageId: "msg-1", citation: "[1]" }],
    ["names an answer this chat doesn't hold", "&m=msg-gone", {}],
  ])("marks a passage link's own answer when it %s", async (_, m, spans) => {
    const search = `evidence=cited&doc=bw_hr_parental_leave_policy&c=1${m}`;
    nav.search = search;
    window.history.replaceState(null, "", `/chat?${search}`);
    const actions = makeActions();
    const earlier = stored("turn-old", "Earlier?", answerFor("Earlier answer", { assistantMessageId: "msg-old" }));
    renderChat({ actions, initialTurns: [earlier, turn()] });
    expect(await within(panel()).findByRole("heading", { name: "Parental Leave Policy" })).toBeInTheDocument();
    expect(actions.loadDocument).toHaveBeenCalledWith({ documentId: "bw_hr_parental_leave_policy", ...spans });
    expect(new URLSearchParams(window.location.search).get("m")).toBe("messageId" in spans ? spans.messageId : null);
  });

  it("closes the evidence panel and reader when New chat starts, even with the old query string", async () => {
    nav.search = "evidence=cited&doc=bw_hr_parental_leave_policy";
    window.history.replaceState(null, "", "/chat?evidence=cited&doc=bw_hr_parental_leave_policy");
    renderChat();
    expect(await within(panel()).findByRole("heading", { name: "Parental Leave Policy" })).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("link", { name: /New chat/ })[0]);
    expect(panel()).toBeNull();
    expect(window.location.search).toBe("");
  });

  it("opens a document from search without spans and without a Back button", async () => {
    nav.search = "doc=bw_hr_parental_leave_policy";
    window.history.replaceState(null, "", "/chat?doc=bw_hr_parental_leave_policy");
    const actions = makeActions();
    renderChat({ actions });
    expect(await within(panel()).findByRole("heading", { name: "Parental Leave Policy" })).toBeInTheDocument();
    expect(actions.loadDocument).toHaveBeenCalledWith({ documentId: "bw_hr_parental_leave_policy" });
    expect(within(panel()).queryByRole("button", { name: "Back to evidence" })).toBeNull();
  });

  it("a citation number opens the reader at its passage, and the reader's citation stays dark", async () => {
    const actions = makeActions();
    renderChat({ actions, initialTurns: [turn()] });
    fireEvent.click(screen.getAllByRole("button", { name: "Citation 1" })[0]);
    expect(await within(panel()).findByRole("heading", { level: 2, name: "Parental Leave Policy" })).toBeInTheDocument();
    expect(actions.loadDocument).toHaveBeenCalledWith({
      documentId: "bw_hr_parental_leave_policy",
      messageId: "msg-1",
      citation: "[1]",
    });
    expect(window.location.search).toContain("c=1");
    expect(within(panel()).getByRole("group", { name: "Citations" })).toHaveTextContent("Paid Leave Duration");
    const number = screen.getAllByRole("button", { name: "Citation 1" })[0];
    fireEvent.mouseLeave(number);
    expect(number).toHaveAttribute("data-active", "true");
    expect(screen.getByRole("group", { name: "Source: Parental Leave Policy" })).toHaveAttribute("data-active", "true");
  });

  it("hovering a number shows its quote card, and Open at passage opens the reader there", async () => {
    await loadQuoteCard();
    vi.useFakeTimers();
    const actions = makeActions();
    const dated = turn();
    Object.assign(dated.answer!.retrieval.results[1], { effectiveDate: "2024-05-01", reviewBy: "2025-05-01" });
    try {
      renderChat({ actions, initialTurns: [dated] });
      fireEvent.mouseEnter(screen.getAllByRole("button", { name: "Citation 2" })[0]);
      expect(screen.queryByRole("dialog", { name: "Citation 2" })).toBeNull();
      act(() => vi.advanceTimersByTime(QUOTE_OPEN_MS));
      const card = screen.getByRole("dialog", { name: "Citation 2" });
      expect(card).toHaveTextContent("Employee HandbookEligibilityEffective 1 May 2024Review overdue");
      expect(card.querySelector("mark")).not.toBeNull();
      fireEvent.click(within(card).getByRole("button", { name: "Open at passage" }));
      expect(screen.queryByRole("dialog", { name: "Citation 2" })).toBeNull();
      expect(actions.loadDocument).toHaveBeenCalledWith(expect.objectContaining({ citation: "[2]" }));
    } finally {
      vi.useRealTimers();
    }
  });

  it("moving to another number swaps the quote card at once, never two at a time", async () => {
    await loadQuoteCard();
    vi.useFakeTimers();
    try {
      renderChat({ initialTurns: [turn()] });
      const number = (n: number) => screen.getAllByRole("button", { name: `Citation ${n}` })[0];
      fireEvent.mouseEnter(number(1));
      act(() => vi.advanceTimersByTime(QUOTE_OPEN_MS));
      expect(screen.getByRole("dialog", { name: "Citation 1" })).toBeInTheDocument();
      fireEvent.mouseLeave(number(1));
      fireEvent.mouseEnter(number(2));
      act(() => vi.advanceTimersByTime(0));
      expect(screen.getByRole("dialog", { name: "Citation 2" })).toBeInTheDocument();
      expect(screen.queryByRole("dialog", { name: "Citation 1" })).toBeNull();
      // Once the last card has closed, the next one waits for the pointer to rest again.
      fireEvent.mouseLeave(number(2));
      act(() => vi.advanceTimersByTime(QUOTE_CLOSE_MS));
      fireEvent.mouseEnter(number(1));
      act(() => vi.advanceTimersByTime(QUOTE_OPEN_MS - 1));
      expect(screen.queryByRole("dialog", { name: "Citation 1" })).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("each answer's Evidence button opens and closes the evidence on that answer", () => {
    renderChat({ initialTurns: [turn()] });
    const button = screen.getByRole("button", { name: "Evidence, 3 passages" });
    fireEvent.click(button);
    expect(button).toHaveAttribute("aria-pressed", "true");
    expect(within(panel()).getByRole("heading", { name: "Evidence" })).toBeInTheDocument();
    fireEvent.click(button);
    expect(panel()).toBeNull();
  });

  it("opens the reader at a section from a search link", async () => {
    nav.search = "doc=bw_hr_parental_leave_policy&section=Paid%20Leave%20Duration";
    window.history.replaceState(null, "", "/chat?doc=bw_hr_parental_leave_policy&section=Paid%20Leave%20Duration");
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    renderChat({ actions: makeActions({ loadDocument: vi.fn(async () => actionSuccess({ ...document, spans: undefined })) }) });
    expect(await within(panel()).findByRole("heading", { level: 2, name: "Parental Leave Policy" })).toBeInTheDocument();
    expect(scroll.mock.contexts.some((element) => (element as HTMLElement).dataset?.section === "0")).toBe(true);
    expect(window.location.search).toContain("section=Paid+Leave+Duration");
  });

  it("a citation without a highlight keeps its section in the address, and a reload opens there", async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const scrolledToSection = () => scroll.mock.contexts.some((element) => (element as HTMLElement).dataset?.section === "1");
    const sections = [{ heading: "Overview", text: "What this covers." }, ...document.sections];
    const actions = makeActions({ loadDocument: vi.fn(async () => actionSuccess({ ...document, sections, spans: [] })) });
    const first = renderChat({ actions, initialTurns: [turn()] });
    fireEvent.click(screen.getAllByRole("button", { name: "Citation 1" })[0]);
    expect(await within(panel()).findByRole("heading", { name: "Overview" })).toBeInTheDocument();
    expect(scrolledToSection()).toBe(true);
    const address = window.location.search;
    expect(address).toContain("c=1");
    expect(address).toContain("section=Paid+Leave+Duration");
    // Our own write comes back as the page's search params: the reader stays on its citation.
    nav.search = address.slice(1);
    first.rerenderChat();
    expect(window.location.search).toBe(address);
    first.unmount();

    scroll.mockClear();
    renderChat({ actions, initialTurns: [turn()] });
    expect(await within(panel()).findByRole("heading", { name: "Overview" })).toBeInTheDocument();
    expect(scrolledToSection()).toBe(true);
    expect(window.location.search).toBe(address);
  });

  it("a citation with a highlight keeps only its number in the address", async () => {
    renderChat({ initialTurns: [turn()] });
    fireEvent.click(screen.getAllByRole("button", { name: "Citation 1" })[0]);
    await within(panel()).findByRole("group", { name: "Citations" });
    expect(window.location.search).toContain("c=1");
    expect(window.location.search).not.toContain("section=");
  });

  it("goes back to the passage when the citation the reader is on is clicked again", async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    renderChat({ initialTurns: [turn()] });
    const passages = () => scroll.mock.contexts.filter((element) => (element as HTMLElement).classList.contains("ub-reader-passage"));
    const citation = screen.getAllByRole("button", { name: "Citation 1" })[0];
    fireEvent.click(citation);
    await within(panel()).findByRole("group", { name: "Citations" });
    expect(passages()).toHaveLength(1);
    fireEvent.click(citation);
    expect(passages()).toHaveLength(2);
  });

  it("resizes the docked panel from its grip with the arrow keys, between its bounds, and hides the chat expanded", async () => {
    Object.defineProperty(window, "innerWidth", { value: 1440, configurable: true });
    renderChat({ initialTurns: [turn()] });
    fireEvent.click(screen.getAllByRole("button", { name: "Citation 1" })[0]);
    await within(panel()).findByRole("heading", { level: 2, name: "Parental Leave Policy" });
    const grip = screen.getByRole("separator", { name: "Resize panel" });
    expect(grip).toHaveAttribute("aria-valuenow", "560");
    fireEvent.keyDown(grip, { key: "ArrowLeft" });
    expect(grip).toHaveAttribute("aria-valuenow", "584");
    expect(panel().style.flexBasis).toBe("584px");
    for (let i = 0; i < 20; i += 1) fireEvent.keyDown(grip, { key: "ArrowRight" });
    expect(grip).toHaveAttribute("aria-valuenow", "380");
    for (let i = 0; i < 40; i += 1) fireEvent.keyDown(grip, { key: "ArrowLeft" });
    // 62% of the space beside the rail.
    expect(grip).toHaveAttribute("aria-valuenow", String(Math.floor((1440 - 258) * 0.62)));

    const stage = screen.getByRole("log").closest("main") as HTMLElement;
    fireEvent.click(within(panel()).getByRole("button", { name: "Expand" }));
    expect(stage).toHaveAttribute("aria-hidden", "true");
    expect(stage).toHaveAttribute("inert");
    expect(screen.queryByRole("separator", { name: "Resize panel" })).toBeNull();
    fireEvent.click(within(panel()).getByRole("button", { name: "Collapse" }));
    expect(stage).not.toHaveAttribute("aria-hidden");
  });

  it("asking about the open document starts a new chat scoped to it", async () => {
    // A chat begun on /chat stays on that page (the URL moves by replaceState), so only the query would change.
    renderChat();
    askQuestion("How much parental leave do I get?");
    fireEvent.click((await screen.findAllByRole("button", { name: "Citation 1" }))[0]);
    fireEvent.click(await within(panel()).findByRole("button", { name: "Expand" }));
    fireEvent.click(within(panel()).getByRole("button", { name: "Ask about this" }));
    // Only the query changes on /chat, so the old conversation must not stay on screen and take the next question.
    expect(screen.queryByText(/You get sixteen weeks/)).toBeNull();
    expect(nav.push).toHaveBeenCalledWith("/chat?scope=bw_hr_parental_leave_policy");
  });

  it("below 1200px, Ask about this in the sheet lands on the question field, not back in the sheet", async () => {
    setViewport(1100);
    const { rerenderChat } = renderChat();
    askQuestion("How much parental leave do I get?");
    fireEvent.click((await screen.findAllByRole("button", { name: "Citation 1" }))[0]);
    const sheet = screen.getByRole("dialog", { name: "Evidence" });
    await act(async () => fireEvent.click(within(sheet).getByRole("button", { name: "Ask about this" })));
    // The router moves the URL to the scope.
    nav.search = null;
    window.history.replaceState(null, "", nav.push.mock.lastCall![0]);
    await act(async () => rerenderChat());
    await screen.findByRole("group", { name: "Asking about Parental Leave Policy, for this question only" });
    expect(screen.queryByRole("dialog", { name: "Evidence" })).toBeNull();
    expect(screen.getByLabelText("Question")).toHaveFocus();
  });

  it("shows the chat's title as its heading below 1200px too, with no width-hiding classes", () => {
    setViewport(1100);
    renderChat({ initialTurns: [turn()] });
    const heading = screen.getByRole("heading", { level: 1 });
    const header = heading.closest("header") as HTMLElement;
    expect(heading).toHaveTextContent(/\S/);
    for (const element of [header, heading]) {
      expect(element.className).not.toMatch(/(min|max)-\[\d+px\]:hidden/);
    }
  });

  it("uses the right sheet below 1200px", () => {
    setViewport(1100);
    renderChat({ initialTurns: [turn()] });
    fireEvent.click(screen.getAllByRole("button", { name: "Citation 1" })[0]);
    expect(screen.getByRole("dialog", { name: "Evidence" })).toHaveTextContent("Parental Leave Policy");
    // The sheet can't expand over the page.
    expect(within(screen.getByRole("dialog", { name: "Evidence" })).queryByRole("button", { name: "Expand" })).toBeNull();
    fireEvent.keyDown(screen.getByRole("dialog", { name: "Evidence" }), { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Evidence" })).toBeNull();
  });
});

describe("approval", () => {
  function approvalTurn(approval: ApprovalRecord) {
    return stored("msg-1", "Open a P1 ticket", grounded, { approval });
  }
  const pending: ApprovalRecord = {
    runId: "run1",
    state: "pending",
    tool: "create_ticket",
    arguments: { desk: "Support", priority: "P1" as never, customer: "Halvorsen Freight", subject: "Atlas sync stalled" },
    expiresAt: Date.now() + 15 * 60_000,
  };

  it("shows the exact arguments with Approve and Deny", () => {
    renderChat({ initialTurns: [approvalTurn(pending)] });
    expect(screen.getByText("Needs your approval")).toBeInTheDocument();
    expect(screen.getByText("Halvorsen Freight")).toBeInTheDocument();
    expect(screen.getByText("Approves only this ticket. Any change asks again.")).toBeInTheDocument();
  });

  it("approves in order with the binding Brain returned, then shows the ticket", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false });
    const order: string[] = [];
    const binding = { tool: "create_ticket", argumentFingerprint: "fp" } as never;
    const actions = makeActions({
      startApproval: vi.fn(async () => {
        order.push("start");
        return actionSuccess({ workflowId: "wf1", binding });
      }),
      decideApproval: vi.fn(async () => {
        order.push("decide");
        return actionSuccess(null);
      }),
      loadConversation: vi.fn(async () =>
        actionSuccess({
          id: "conversation-1",
          title: "t",
          createdAt: 0,
          updatedAt: 0,
          turns: [
            approvalTurn({
              ...pending,
              state: "approved",
              ticket: { id: "SUP-4821", createdAt: new Date(2026, 8, 6, 9, 42).getTime() },
            }) as never,
          ],
        }),
      ),
    });
    renderChat({ actions, initialTurns: [approvalTurn(pending)] });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Approve and run" }));
    });
    expect(actions.startApproval).toHaveBeenCalledWith("run1");
    expect(actions.decideApproval).toHaveBeenCalledWith({ workflowId: "wf1", decision: "approve", binding });
    expect(order).toEqual(["start", "decide"]);
    expect(screen.getByRole("button", { name: "Deny" })).toBeDisabled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(screen.getAllByText("Created")).toHaveLength(1);
    expect(screen.getByText("Time")).toBeTruthy();
    expect(screen.getByText("SUP-4821")).toBeInTheDocument();
    expect(screen.getByText("09:42")).toBeInTheDocument();
  });

  it("denies with decision reject and shows the denied state", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false });
    const actions = makeActions({
      loadConversation: vi.fn(async () =>
        actionSuccess({
          id: "conversation-1",
          title: "t",
          createdAt: 0,
          updatedAt: 0,
          turns: [approvalTurn({ ...pending, state: "denied" }) as never],
        }),
      ),
    });
    renderChat({ actions, initialTurns: [approvalTurn(pending)] });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Deny" }));
    });
    expect(actions.decideApproval).toHaveBeenCalledWith(expect.objectContaining({ decision: "reject" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(screen.getByText("Denied. Nothing was run.")).toBeInTheDocument();
  });

  it("never records a decision when the approval cannot be started", async () => {
    const actions = makeActions({
      startApproval: vi.fn(async () => actionFailure(new AppError("FORBIDDEN", "x", false))),
    });
    renderChat({ actions, initialTurns: [approvalTurn(pending)] });
    fireEvent.click(screen.getByRole("button", { name: "Approve and run" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The approval could not be started.");
    expect(actions.decideApproval).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Approve and run" })).toBeEnabled();
  });

  it("stops waiting after a bounded number of checks", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false });
    const actions = makeActions({
      loadConversation: vi.fn(async () =>
        actionSuccess({
          id: "conversation-1",
          title: "t",
          createdAt: 0,
          updatedAt: 0,
          turns: [approvalTurn(pending) as never],
        }),
      ),
    });
    renderChat({ actions, initialTurns: [approvalTurn(pending)] });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Approve and run" }));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(actions.loadConversation).toHaveBeenCalledTimes(15);
    expect(screen.getByRole("alert")).toHaveTextContent("still processing");
  });

  it("shows an expired approval with the exact copy and no buttons", () => {
    renderChat({ initialTurns: [approvalTurn({ ...pending, expiresAt: Date.now() - 1000 })] });
    expect(screen.getByText("This approval expired. Ask again to get a fresh one.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve and run" })).toBeNull();
  });
});

describe("a source that changed since a stored answer", () => {
  const line = "Parental Leave Policy has changed since this answer.";
  const old = stored("msg-1", "How much leave do I get?", grounded, { changedDocumentIds: ["bw_hr_parental_leave_policy"] });

  it("is said under the answer, and Ask again asks the same question in this chat", async () => {
    const askAction = vi.fn<AskAction>(async () => actionSuccess(answerFor("You get twenty weeks", { assistantMessageId: "msg-2" })));
    renderChat({ askAction, initialTurns: [old] });
    expect(screen.getByText(line, { exact: false })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Ask again" }));
    expect(screen.getByRole("button", { name: "Ask again" })).toBeDisabled();
    expect(askAction).toHaveBeenCalledWith(
      expect.objectContaining({ question: "How much leave do I get?", conversationId: "conversation-1" }),
    );
    await screen.findByText(/You get twenty weeks/);
    // The old answer stays, with its line; the new one has none.
    expect(screen.getAllByRole("button", { name: "Ask again" })).toHaveLength(1);
  });

  it("isn't said of an answer that finishes while the person watches, after a reload", async () => {
    // Its stored copy is what shows, so it does carry the change.
    let say: ((message: { data: string }) => void) | undefined;
    vi.stubGlobal(
      "EventSource",
      class {
        addEventListener(type: string, listener: (message: { data: string }) => void) {
          if (type === "turn") say = listener;
        }
        close() {}
      },
    );
    const loadConversation = vi.fn(async () =>
      actionSuccess({ id: "conversation-1", title: "Saved chat", createdAt: 1, updatedAt: 1, turns: [{ ...old, requestId: "r-1" }] } as never),
    );
    renderChat({
      actions: makeActions({ loadConversation }),
      initialTurns: [],
      running: { requestId: "r-1", question: old.question, startedAt: Date.now() },
    });
    act(() => say?.({ data: JSON.stringify({ kind: "done", seq: 1, at: 1 }) }));
    expect(await screen.findByText("Answered in 2.1 s")).toBeInTheDocument();
    expect(screen.queryByText(line, { exact: false })).toBeNull();
  });

  it("isn't said in View as, where it was judged with the admin's own rights", () => {
    nav.search = "viewAs=p1";
    renderChat({ identity: admin, initialTurns: [old] });
    expect(screen.getByText(/You get sixteen weeks/)).toBeInTheDocument();
    expect(screen.queryByText(line, { exact: false })).toBeNull();
  });
});

describe("view as", () => {
  const viewed = answerFor("Priya sees this", {
    assistantMessageId: undefined,
    conversationId: undefined,
    ...{ assumedPerson: { id: "p1", displayName: "Priya Shah", department: "Support", readableDocuments: 34 } },
  } as never);

  it("sends the person's id, skips progress polling and shows the banner and composer copy", async () => {
    nav.search = "viewAs=p1";
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const askAction = vi.fn<AskAction>(async () => actionSuccess(viewed));
    renderChat({ askAction, identity: admin });
    // The count known here is the admin's own, so it isn't said for Priya.
    expect(screen.queryByRole("link", { name: /documents?$/ })).toBeNull();
    askQuestion("What can you see?");
    await screen.findByText(/Priya sees this/);
    expect(askAction).toHaveBeenCalledWith(expect.objectContaining({ assumePrincipalId: "p1" }));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByText("Viewing as Priya Shah")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("Ask as Priya Shah")).toBeInTheDocument();
    // Brain stored nothing, so there is nothing to give feedback on.
    expect(screen.queryByRole("button", { name: "Good answer" })).toBeNull();
  });

  it("a View as refusal has no request of its own: nothing is asked in the other person's name", async () => {
    nav.search = "viewAs=p1";
    const refused = answerFor("Not enough evidence.", {
      assistantMessageId: undefined,
      conversationId: undefined,
      structuredAnswer: { answerType: "insufficient_evidence", paragraphs: [] },
      ...{ assumedPerson: { id: "p1", displayName: "Priya Shah", department: "Support", readableDocuments: 34 } },
    } as never);
    renderChat({ askAction: async () => actionSuccess(refused), identity: admin });
    askQuestion("Is there a gym?");
    await screen.findByText(/I couldn't find this/);
    expect(screen.getByRole("button", { name: "Edit question" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Request/ })).toBeNull();
  });

  it("names the person picked on People before the first answer, and says View as is on after a reload", () => {
    nav.search = "viewAs=p1";
    rememberViewedPerson({ id: "p1", displayName: "Priya Shah", department: "Support", readableDocuments: 34 });
    const { unmount } = renderChat({ identity: admin });
    expect(screen.getByText("Viewing as Priya Shah")).toBeInTheDocument();
    expect(screen.getByText(/Support · 34 documents/)).toBeInTheDocument();
    expect(screen.getByPlaceholderText("Ask as Priya Shah")).toBeInTheDocument();
    unmount();
    // Another id, or a tab that remembers nobody: never the wrong name.
    nav.search = "viewAs=p2";
    renderChat({ identity: admin });
    expect(screen.getByText("Viewing as someone else")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Exit" }));
    expect(screen.queryByText("Viewing as someone else")).toBeNull();
  });

  it("never tells a member they're viewing as someone, whatever the address says", () => {
    nav.search = "viewAs=p2";
    renderChat();
    expect(screen.queryByText("Viewing as someone else")).toBeNull();
  });

  it("a View as answer's citations and sources open its document by title", async () => {
    nav.search = "viewAs=p1";
    const loadDocument = vi.fn(async () => ({ ok: false as const, error: { code: "NOT_FOUND" as const, message: "", retryable: false } }));
    renderChat({ askAction: async () => actionSuccess(viewed), actions: makeActions({ loadDocument }), identity: admin });
    askQuestion("What can you see?");
    await screen.findByText(/Priya sees this/);
    expect(screen.getByRole("group", { name: "Source: Parental Leave Policy" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Citation 1" }));
    await vi.waitFor(() => expect(loadDocument).toHaveBeenCalledWith({ documentId: "bw_hr_parental_leave_policy" }));
  });

  it("a document counts for the first question alone and leaves the address, and Retry on that question keeps it", async () => {
    nav.search = null;
    window.history.replaceState(null, "", "/chat?viewAs=p1&scope=bw_hr_parental_leave_policy");
    const askAction = vi.fn<AskAction>(async () => actionSuccess(viewed));
    renderChat({ askAction, identity: admin });
    askQuestion("one");
    await screen.findByText(/Priya sees this/);
    expect(window.location.search).toBe("?viewAs=p1");
    askQuestion("two");
    await waitFor(() => expect(screen.getAllByText(/Priya sees this/)).toHaveLength(2));
    fireEvent.click(screen.getAllByRole("button", { name: "Retry" })[0]);
    await waitFor(() => expect(screen.getAllByText(/Priya sees this/)).toHaveLength(3));
    expect(askAction.mock.calls.map(([input]) => [input.question, input.scopeDocumentId, input.assumePrincipalId])).toEqual([
      ["one", "bw_hr_parental_leave_policy", "p1"],
      ["two", undefined, "p1"],
      ["one", "bw_hr_parental_leave_policy", "p1"],
    ]);
  });

  it("New chat ends View as", async () => {
    nav.search = null;
    window.history.replaceState(null, "", "/chat?viewAs=p1");
    renderChat({ askAction: async () => actionSuccess(viewed), identity: admin });
    askQuestion("What can you see?");
    await screen.findByText(/Priya sees this/);
    expect(screen.getByText("Viewing as Priya Shah")).toBeInTheDocument();
    fireEvent.click(within(document_.querySelector("#app-rail") as HTMLElement).getByRole("link", { name: /New chat/ }));
    expect(window.location.pathname + window.location.search).toBe("/chat");
    expect(screen.queryByText("Viewing as Priya Shah")).toBeNull();
  });

  it("exits View as and starts a clean chat", async () => {
    nav.search = "viewAs=p1";
    renderChat({ askAction: async () => actionSuccess(viewed), identity: admin });
    askQuestion("What can you see?");
    await screen.findByText(/Priya sees this/);
    fireEvent.click(screen.getByRole("button", { name: "Exit" }));
    expect(screen.queryByText("Viewing as Priya Shah")).toBeNull();
    expect(screen.getByPlaceholderText("Ask a question")).toBeInTheDocument();
  });

  it("offers to edit a refused question but not to search for it, which would read with the admin's own rights", async () => {
    nav.search = "viewAs=p1";
    renderChat({ askAction: async () => actionSuccess(refusal), identity: admin });
    askQuestion("What can you see?");
    expect(await screen.findByRole("button", { name: "Edit question" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Search documents" })).toBeNull();
  });

  it("tells the admin which restricted document would have matched", () => {
    renderChat({
      identity: admin,
      initialTurns: [
        stored("msg-r", "salary bands?", refusal, {
          answerType: "insufficient_evidence",
          adminDiagnostic: [{ title: "Salary Bands", readers: { kind: "departments", names: ["HR"] } }],
        }),
      ],
    });
    expect(screen.getByText(/Only you see this: Salary Bands exists, but only HR can read it\./)).toBeInTheDocument();
  });
});


describe("review fixes", () => {
  const turnOf = (id: string, question: string) => stored(id, question, { ...grounded, assistantMessageId: id });
  const pendingApproval: ApprovalRecord = {
    runId: "run1",
    state: "pending",
    tool: "create_ticket",
    arguments: { desk: "Support", priority: "P1" as never, customer: "Halvorsen Freight", subject: "Atlas sync stalled" },
    expiresAt: Date.now() + 15 * 60_000,
  };
  const approvalTurn = (approval: ApprovalRecord) =>
    stored("msg-1", "Open a P1 ticket", grounded, { approval });
  const conversationWith = (approval: ApprovalRecord) =>
    actionSuccess({
      id: "conversation-1",
      title: "t",
      createdAt: 0,
      updatedAt: 0,
      turns: [approvalTurn(approval) as never],
    });

  it("keeps polling past approved-without-ticket until the ticket exists", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false });
    const approvedNoTicket = { ...pendingApproval, state: "approved" as const };
    const approvedWithTicket = {
      ...approvedNoTicket,
      ticket: { id: "SUP-4821", createdAt: new Date(2026, 8, 6, 9, 42).getTime() },
    };
    const loadConversation = vi
      .fn()
      .mockResolvedValueOnce(conversationWith(approvedNoTicket))
      .mockResolvedValueOnce(conversationWith(approvedWithTicket));
    renderChat({ actions: makeActions({ loadConversation }), initialTurns: [approvalTurn(pendingApproval)] });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Approve and run" }));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(screen.queryByText("Created")).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(loadConversation).toHaveBeenCalledTimes(2);
    expect(screen.getAllByText("Created")).toHaveLength(1);
    expect(screen.getByText("Time")).toBeTruthy();
  });

  it("opens the ticket page from the done state", async () => {
    renderChat({
      initialTurns: [
        approvalTurn({
          ...pendingApproval,
          state: "approved",
          ticket: { id: "SUP-4821", createdAt: Date.now() },
        }),
      ],
    });
    fireEvent.click(screen.getByRole("button", { name: /Open ticket/ }));
    expect(nav.push).toHaveBeenCalledWith("/tickets/SUP-4821");
  });

  describe("a source the person can't read any more", () => {
    const SENTENCE = "You can't read this source any more";
    /** As Brain sends it: its number and nothing else. */
    const lost = (n: number, hidden = "lost") => ({
      hidden, rank: n, citationLabel: `[${n}]`, chunkId: `[${n}]`, score: 0, source: "", section: "", text: "", tokenEstimate: 0, documentId: null, documentTitle: null,
    });
    const withLost = (...numbers: number[]) => withHidden(numbers);
    const withHidden = (numbers: number[], why?: string) =>
      stored("msg-1", "How much leave?", {
        ...grounded,
        retrieval: {
          ...grounded.retrieval,
          results: grounded.retrieval.results.map((row, index) => (numbers.includes(index + 1) ? lost(index + 1, why) : row)) as never,
        },
      });

    it("keeps its number, and a tap on it says so instead of opening the reader", async () => {
      await loadQuoteCard();
      const actions = makeActions();
      renderChat({ actions, initialTurns: [withLost(1)] });
      expect(screen.getByRole("log")).toHaveTextContent("You get sixteen weeks of paid leave 1. Eligible after six months 2.");
      // Its name says it to a screen reader before anything is opened.
      const number = screen.getByRole("button", { name: `Citation 1: ${SENTENCE}` });
      expect(number).toHaveTextContent(/^1$/);
      fireEvent.click(number);
      const card = await screen.findByRole("dialog", { name: "Citation 1" });
      expect(card).toHaveTextContent(new RegExp(`^${SENTENCE}$`));
      expect(within(card).queryByRole("button")).toBeNull();
      expect(actions.loadDocument).not.toHaveBeenCalled();
      // The other source is as it was.
      fireEvent.click(screen.getByRole("button", { name: "Citation 2" }));
      await waitFor(() => expect(actions.loadDocument).toHaveBeenCalledWith(expect.objectContaining({ citation: "[2]" })));
    });

    it("shows the sentence in the sources row and the evidence panel, with nothing to open", () => {
      renderChat({ identity: admin, initialTurns: [withLost(1)] });
      const pill = screen.getByRole("group", { name: `Source: ${SENTENCE}` });
      expect(pill).toHaveTextContent(`${SENTENCE}1`);
      expect(within(pill).queryByRole("button")).toBeNull();
      expect(screen.getByRole("group", { name: "Source: Employee Handbook" })).toHaveTextContent("Employee Handbook2");
      fireEvent.click(screen.getByRole("button", { name: "Evidence, 3 passages" }));
      const card = panel().querySelector('[data-passage="1"]') as HTMLElement;
      expect(card).toHaveTextContent(`1${SENTENCE}`);
      expect(within(card).queryByRole("button")).toBeNull();
      expect(within(panel()).getAllByRole("button", { name: /Open document/ })).toHaveLength(1);
      fireEvent.click(within(panel()).getByRole("button", { name: /Retrieval details/ }));
      expect(within(within(panel()).getByRole("table", { name: "Retrieved passages" })).getAllByRole("button", { name: "Copy chunk ID" })).toHaveLength(2);
    });

    it("with every source hidden, an admin's panel has no retrieval details, which would be empty", () => {
      renderChat({ identity: admin, initialTurns: [withLost(1, 2, 3)] });
      fireEvent.click(screen.getByRole("button", { name: /^Evidence, / }));
      expect(panel().querySelectorAll("[data-passage]")).toHaveLength(2);
      expect(within(panel()).queryByRole("button", { name: /Retrieval details/ })).toBeNull();
    });

    it("that couldn't be checked never says it was lost", async () => {
      await loadQuoteCard();
      const unchecked = "We couldn't check this source. Reload to try again.";
      renderChat({ initialTurns: [withHidden([1, 2, 3], "unchecked")] });
      fireEvent.click(screen.getByRole("button", { name: `Citation 1: ${unchecked}` }));
      expect(await screen.findByRole("dialog", { name: "Citation 1" })).toHaveTextContent(unchecked);
      expect(screen.getByRole("group", { name: `Source: ${unchecked}` })).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: /^Evidence, / }));
      expect(panel().querySelector('[data-passage="1"]')).toHaveTextContent(`1${unchecked}`);
      expect(document_.body).not.toHaveTextContent(SENTENCE);
    });

    it("is copied as the sentence under its number, once for all of them", async () => {
      const writeText = vi.fn(async () => {});
      Object.assign(navigator, { clipboard: { writeText } });
      renderChat({ initialTurns: [withLost(1, 2)] });
      expect(screen.getAllByRole("group", { name: /^Source: / })).toHaveLength(1);
      fireEvent.click(screen.getByRole("button", { name: "Copy" }));
      await waitFor(() =>
        expect(writeText).toHaveBeenCalledWith(
          `You get sixteen weeks of paid leave [1]. Eligible after six months [2].\n\nSources\n[1] [2] ${SENTENCE}`,
        ),
      );
    });
  });

  it("Copy confirms only a copy that reached the clipboard", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    renderChat({ initialTurns: [turnOf("msg-1", "How much leave?")] });
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    expect(await screen.findByText("Answer copied")).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledExactlyOnceWith(
      [
        "You get sixteen weeks of paid leave [1]. Eligible after six months [2].",
        "",
        "Sources",
        "[1] Parental Leave Policy, Paid Leave Duration",
        "[2] Employee Handbook, Eligibility",
      ].join("\n"),
    );
    writeText.mockRejectedValueOnce(new Error("denied"));
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    expect(await screen.findByText("The answer could not be copied.")).toBeInTheDocument();
    expect(screen.queryByText("Answer copied")).toBeNull();
  });

  it("does not open the evidence panel for clicks that are not about citations", () => {
    const actions = makeActions();
    renderChat({ actions, initialTurns: [turnOf("msg-1", "How much leave?")] });
    Object.assign(navigator, { clipboard: { writeText: vi.fn(async () => undefined) } });
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    fireEvent.click(screen.getByRole("button", { name: "Good answer" }));
    expect(panel()).toBeNull();
    fireEvent.click(screen.getAllByRole("button", { name: "Citation 1" })[0]);
    expect(panel()).not.toBeNull();
    fireEvent.click(within(panel()).getByRole("button", { name: "Close document" }));
    fireEvent.click(screen.getByRole("button", { name: "Bad answer" }));
    expect(panel()).toBeNull();
  });

  it("keeps the evidence open when a click lands in the turn the open panel already shows", () => {
    renderChat({ initialTurns: [turnOf("msg-1", "How much leave?")] });
    fireEvent.click(screen.getByRole("button", { name: /^Evidence/ }));
    fireEvent.click(screen.getByRole("button", { name: "Good answer" }));
    expect(within(panel()).getByRole("heading", { name: "Evidence" })).toBeInTheDocument();
  });
  it("opens a document from search while the chat is already mounted", async () => {
    const actions = makeActions();
    const { rerenderChat } = renderChat({ actions });
    expect(panel()).toBeNull();
    nav.search = "doc=bw_hr_parental_leave_policy";
    rerenderChat();
    expect(await within(panel()).findByRole("heading", { name: "Parental Leave Policy" })).toBeInTheDocument();
    expect(actions.loadDocument).toHaveBeenCalledWith({ documentId: "bw_hr_parental_leave_policy" });
  });

  it("does not reopen a reader the person closed", async () => {
    const actions = makeActions();
    const { rerenderChat } = renderChat({ actions });
    nav.search = "doc=bw_hr_parental_leave_policy";
    rerenderChat();
    await within(panel()).findByRole("heading", { name: "Parental Leave Policy" });
    fireEvent.click(within(panel()).getByRole("button", { name: /Close/ }));
    rerenderChat();
    expect(panel()).toBeNull();
    expect(actions.loadDocument).toHaveBeenCalledTimes(1);
  });

  it("keeps the query string when the URL moves to the conversation", async () => {
    window.history.replaceState(null, "", "/chat?from=search");
    renderChat();
    askQuestion("one");
    await screen.findByText(/You get sixteen weeks/);
    expect(replaceState).toHaveBeenCalledWith(null, "", "/chat/conversation-1?from=search");
  });

  it("lights a citation only in the turn that was hovered", () => {
    renderChat({ initialTurns: [turnOf("msg-1", "one"), turnOf("msg-2", "two")] });
    const first = screen.getAllByRole("button", { name: "Citation 1" });
    fireEvent.mouseEnter(first[0]);
    expect(first[0]).toHaveAttribute("data-active", "true");
    expect(first[1]).not.toHaveAttribute("data-active");
  });

  it("clears a pinned citation when the panel moves to another turn", () => {
    renderChat({ initialTurns: [turnOf("msg-1", "one"), turnOf("msg-2", "two")] });
    const chips = () => screen.getAllByRole("button", { name: "Citation 1" });
    fireEvent.click(chips()[0]);
    fireEvent.mouseLeave(chips()[0]);
    expect(chips()[0]).toHaveAttribute("data-active", "true");
    // The panel is open on turn 1; a click inside turn 2 retargets it.
    fireEvent.click(screen.getAllByRole("button", { name: "Good answer" })[1]);
    expect(chips()[0]).not.toHaveAttribute("data-active");
  });

  it("keeps a pinned citation when a chip click retargets the open panel to its own turn", () => {
    renderChat({ initialTurns: [turnOf("msg-1", "one"), turnOf("msg-2", "two")] });
    const chips = () => screen.getAllByRole("button", { name: "Citation 1" });
    fireEvent.click(screen.getAllByRole("button", { name: /^Evidence/ })[1]);
    // The panel opened on the latest turn; a chip in turn 1 retargets it.
    fireEvent.click(chips()[0]);
    fireEvent.mouseLeave(chips()[0]);
    expect(chips()[0]).toHaveAttribute("data-active", "true");
  });

  it("keeps a reader opened from search when another turn is clicked", async () => {
    nav.search = "doc=bw_hr_parental_leave_policy";
    window.history.replaceState(null, "", "/chat?doc=bw_hr_parental_leave_policy");
    renderChat({ initialTurns: [turnOf("msg-1", "one"), turnOf("msg-2", "two")] });
    expect(await within(panel()).findByRole("heading", { name: "Parental Leave Policy" })).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "Good answer" })[0]);
    expect(within(panel()).getByRole("heading", { name: "Parental Leave Policy" })).toBeInTheDocument();
  });

  describe("failed turns", () => {
    const failWith = (error: { code: string; message: string; retryable: boolean }) =>
      renderChat({ askAction: async () => ({ ok: false, error } as never) });

    it("sends an expired session to sign in and offers no Retry", async () => {
      failWith({ code: "AUTH_REQUIRED", message: "Sign in required.", retryable: false });
      window.history.replaceState(null, "", "/chat/conversation-1?settings=1");
      askQuestion("one");
      const alert = await screen.findByRole("alert");
      expect(within(alert).queryByRole("button", { name: "Retry" })).toBeNull();
      fireEvent.click(within(alert).getByRole("button", { name: "Sign in" }));
      expect(fullLoad).toHaveBeenCalledWith(`/login?${new URLSearchParams({ next: "/chat/conversation-1?settings=1" })}`);
    });

    it("shows a non-retryable reason without Retry", async () => {
      failWith({ code: "FORBIDDEN", message: "You can't ask that here.", retryable: false });
      askQuestion("one");
      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("You can't ask that here.");
      expect(within(alert).queryByRole("button", { name: "Retry" })).toBeNull();
    });

    it.each([
      ["INTERNAL_ERROR", "The answer stopped before it finished. Your question is saved."],
      ["RATE_LIMITED", "This chat was still answering another question. Your question is saved."],
    ])("keeps the saved-question copy and Retry for a retryable failure (%s)", async (code, copy) => {
      failWith({ code, message: "x", retryable: true });
      askQuestion("one");
      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent(copy);
      expect(within(alert).getByRole("button", { name: "Retry" })).toBeInTheDocument();
    });

    it("says the knowledge base is unavailable, with Retry, when the backend failed", async () => {
      failWith({ code: "PROVIDER_TEMPORARY", message: "down", retryable: true });
      askQuestion("one");
      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("The knowledge base is unavailable right now. Your question is saved.");
      expect(alert).not.toHaveTextContent("stopped");
      expect(within(alert).getByRole("button", { name: "Retry" })).toBeInTheDocument();
    });

    it("a reloaded turn the person stopped still reads as stopped", () => {
      const question = "How much parental leave do I get?";
      renderChat({ initialTurns: [stored("msg-stopped", question, null, { error: null, cancelled: true, answerType: null })] });
      expect(screen.getByText("You stopped this answer. Your question is saved.")).toBeInTheDocument();
      expect(screen.queryByRole("alert")).toBeNull();
      expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
    });

    it("says the knowledge base was unavailable for a reloaded failed turn", () => {
      renderChat({
        initialTurns: [
          stored("msg-failed", "How much parental leave do I get?", null, {
            error: "The previous answer could not be completed.",
            errorRetryable: true,
            errorCode: "PROVIDER_TEMPORARY",
            answerType: null,
          }),
        ],
      });
      const alert = screen.getByRole("alert");
      expect(alert).toHaveTextContent("The knowledge base is unavailable right now. Your question is saved.");
      expect(within(alert).getByRole("button", { name: "Retry" })).toBeInTheDocument();
    });
  });
});

describe("the plus button: a document picked for the next question", () => {
  const HANDBOOK = "bw_hr_handbook";
  const LEAVE = "bw_hr_parental_leave_policy";
  const readable = [
    { id: "bw_travel", title: "Travel Policy" },
    { id: LEAVE, title: "Parental Leave Policy" },
    { id: HANDBOOK, title: "Employee Handbook" },
  ];
  const plus = () => screen.getByRole("button", { name: "Ask about a document" });
  const field = () => screen.getByLabelText<HTMLTextAreaElement>("Question");
  const chip = (title: string) => screen.findByRole("group", { name: `Asking about ${title}, for this question only` });
  const noChip = () => expect(screen.queryByRole("group", { name: /^Asking about/ })).toBeNull();
  const asked = (askAction: ReturnType<typeof vi.fn<AskAction>>) =>
    askAction.mock.calls.map(([input]) => [input.question, input.conversationId, input.scopeDocumentId, input.repeatOfMessageId]);

  async function pickDocument(title: string) {
    fireEvent.click(plus());
    fireEvent.click(await screen.findByRole("option", { name: title }));
    await waitFor(() => expect(field()).toHaveFocus());
  }

  beforeEach(() => {
    forgetTitles();
    for (const chat of [NEW_CHAT, "conversation-1"]) writeDraft(chat, "");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ documents: readable })));
  });

  it("by keyboard, in a chat with answers: the question is about it, and the one after isn't", async () => {
    const askAction = vi.fn<AskAction>(async () => actionSuccess(answerFor("Yes", { assistantMessageId: "msg-2" })));
    renderChat({ askAction, initialTurns: [stored("msg-1", "First?", grounded)] });
    fireEvent.change(field(), { target: { value: "Who can take it?" } });
    field().setSelectionRange(4, 7);
    plus().focus();
    fireEvent.click(plus());
    const search = await screen.findByRole("combobox");
    await waitFor(() => expect(search).toHaveFocus());
    await screen.findByRole("option", { name: "Employee Handbook" });
    fireEvent.change(search, { target: { value: "leav" } });
    expect(screen.getAllByRole("option")).toHaveLength(1);
    fireEvent.keyDown(search, { key: "Enter" });

    await waitFor(() => expect(field()).toHaveFocus());
    expect([field().value, field().selectionStart, field().selectionEnd]).toEqual(["Who can take it?", 4, 7]);
    expect(field()).toHaveAccessibleDescription("Asking about Parental Leave Policy, for this question only");
    expect(field()).toHaveAttribute("placeholder", "Ask about this document");
    // Its document doesn't open over the chat: the person is typing.
    expect(screen.queryByRole("complementary", { name: "Document" })).toBeNull();

    fireEvent.keyDown(field(), { key: "Enter" });
    await waitFor(() => expect(screen.getByRole("button", { name: "Send" })).toBeInTheDocument());
    noChip();
    askQuestion("And in Dublin?");
    await waitFor(() => expect(askAction).toHaveBeenCalledTimes(2));
    expect(asked(askAction)).toEqual([
      ["Who can take it?", "conversation-1", LEAVE, undefined],
      ["And in Dublin?", "conversation-1", undefined, undefined],
    ]);
  });

  it("in a new chat, and dropping it asks about every document with focus back in the field", async () => {
    const askAction = vi.fn<AskAction>(async () => actionSuccess(grounded));
    renderChat({ askAction, suggestions: [{ question: "How long are system logs kept?", department: "Engineering" }] });
    await pickDocument("Travel Policy");
    expect(await chip("Travel Policy")).toBeInTheDocument();
    expect(screen.queryByText("How long are system logs kept?")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Ask about every document instead" }));
    expect(field()).toHaveFocus();
    noChip();
    await pickDocument("Employee Handbook");
    askQuestion("one");
    await waitFor(() => expect(asked(askAction)).toEqual([["one", null, HANDBOOK, undefined]]));
  });

  it("takes the place of the document in the address", async () => {
    const askAction = vi.fn<AskAction>(async () => actionSuccess(grounded));
    renderChat({ askAction, scopeDocumentId: LEAVE });
    await pickDocument("Travel Policy");
    expect(await chip("Travel Policy")).toBeInTheDocument();
    expect(new URLSearchParams(window.location.search).has("scope")).toBe(false);
    askQuestion("one");
    await waitFor(() => expect(askAction.mock.calls[0]?.[0].scopeDocumentId).toBe("bw_travel"));
  });

  it("stays with the unsent question when the person leaves and comes back, and goes with New chat", async () => {
    const first = renderChat();
    await pickDocument("Travel Policy");
    fireEvent.change(field(), { target: { value: "Can I fly business?" } });
    fireEvent.change(field(), { target: { value: "" } });
    first.unmount();
    const second = renderChat();
    expect(await chip("Travel Policy")).toBeInTheDocument();
    fireEvent.click(within(document_.querySelector("#app-rail") as HTMLElement).getByRole("link", { name: /New chat/ }));
    noChip();
    second.unmount();
    renderChat();
    noChip();
  });

  it("a document from elsewhere takes the place of one left in the draft", async () => {
    writeDraft(NEW_CHAT, "", undefined, { id: "bw_travel", title: "Travel Policy" });
    renderChat({ scopeDocumentId: LEAVE });
    expect(await chip("Parental Leave Policy")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Ask about every document instead" }));
    noChip();
  });

  it("can be picked for the next question while an answer runs", async () => {
    let answer!: (result: Awaited<ReturnType<AskAction>>) => void;
    const askAction = vi.fn<AskAction>(() => new Promise((resolve) => (answer = resolve)));
    renderChat({ askAction });
    askQuestion("one");
    await pickDocument("Travel Policy");
    await act(async () => answer(actionSuccess(grounded)));
    expect(await chip("Travel Policy")).toBeInTheDocument();
    askQuestion("two");
    await waitFor(() => expect(asked(askAction)[1]).toEqual(["two", "conversation-1", "bw_travel", undefined]));
  });

  describe("Edit question", () => {
    const about = (id?: string) => [stored("msg-refusal", "Who approves it?", refusal, { scopeDocumentId: id })];
    const edit = () => fireEvent.click(screen.getByRole("button", { name: "Edit question" }));

    it("with a document picked after it asks a new question about that document, not the saved one", async () => {
      const askAction = vi.fn<AskAction>(async () => actionSuccess(grounded));
      renderChat({ askAction, initialTurns: about() });
      edit();
      await pickDocument("Travel Policy");
      fireEvent.click(screen.getByRole("button", { name: "Send" }));
      await waitFor(() => expect(asked(askAction)).toEqual([["Who approves it?", "conversation-1", "bw_travel", undefined]]));
    });

    it("brings back the document the question was about, and dropping it asks every document", async () => {
      const askAction = vi.fn<AskAction>(async () => actionSuccess(grounded));
      renderChat({ askAction, initialTurns: about(LEAVE) });
      edit();
      expect(await chip("Parental Leave Policy")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Ask about every document instead" }));
      fireEvent.click(screen.getByRole("button", { name: "Send" }));
      await waitFor(() => expect(asked(askAction)).toEqual([["Who approves it?", "conversation-1", undefined, undefined]]));
    });

    it("sent as it is keeps the saved question and its document", async () => {
      const askAction = vi.fn<AskAction>(async () => actionSuccess(grounded));
      renderChat({ askAction, initialTurns: about(LEAVE) });
      edit();
      fireEvent.click(screen.getByRole("button", { name: "Send" }));
      await waitFor(() => expect(asked(askAction)).toEqual([["Who approves it?", "conversation-1", LEAVE, "msg-refusal"]]));
    });

    it("takes the place of a document picked for something else, and names none that can't be read any more", async () => {
      renderChat({ initialTurns: [...about("bw_gone"), stored("msg-2", "And who pays?", { ...refusal, assistantMessageId: "msg-2" })] });
      await pickDocument("Travel Policy");
      fireEvent.click(screen.getAllByRole("button", { name: "Edit question" })[1]);
      noChip();
      fireEvent.click(screen.getAllByRole("button", { name: "Edit question" })[0]);
      expect(await chip("this document")).toBeInTheDocument();
    });
  });

  describe("a question whose document couldn't be checked", () => {
    const unchecked = stored("msg-refusal", "Who approves it?", refusal, { scopeHidden: "unchecked" });
    const reread = (turn: ChatTurnState) =>
      vi.fn(async () => actionSuccess({ id: "conversation-1", title: "Saved", createdAt: 1, updatedAt: 1, turns: [turn] } as never));
    const edit = () => fireEvent.click(screen.getByRole("button", { name: "Edit question" }));

    it("is checked again by Edit question, which keeps it", async () => {
      const askAction = vi.fn<AskAction>(async () => actionSuccess(grounded));
      const loadConversation = reread({ ...unchecked, scopeHidden: undefined, scopeDocumentId: LEAVE });
      renderChat({ askAction, actions: { ...makeActions(), loadConversation }, initialTurns: [unchecked] });
      edit();
      expect(await chip("Parental Leave Policy")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Send" }));
      await waitFor(() => expect(asked(askAction)).toEqual([["Who approves it?", "conversation-1", LEAVE, "msg-refusal"]]));
    });

    it("says that it's checking, and leaves a question typed meanwhile alone", async () => {
      let answer!: () => void;
      const found = { ...unchecked, scopeHidden: undefined, scopeDocumentId: LEAVE };
      const loadConversation = vi.fn(async () => {
        await new Promise<void>((resolve) => (answer = resolve));
        return actionSuccess({ id: "conversation-1", title: "Saved", createdAt: 1, updatedAt: 1, turns: [found] } as never);
      });
      renderChat({ actions: { ...makeActions(), loadConversation }, initialTurns: [unchecked] });
      edit();
      expect(await screen.findByRole("button", { name: "Checking the document" })).toBeInTheDocument();
      fireEvent.change(field(), { target: { value: "Something else?" } });
      await act(async () => answer());
      expect(await screen.findByText(/You started another question/)).toBeInTheDocument();
      expect(field()).toHaveValue("Something else?");
      noChip();
      edit();
      expect(field()).toHaveValue("Who approves it?");
      expect(await chip("Parental Leave Policy")).toBeInTheDocument();
    });

    it("is found again by the turn a Retry stood in for, when that failed before it was stored", async () => {
      const failed = stored("msg-0", "Who approves it?", null, { error: "x", errorRetryable: true, scopeHidden: "unchecked" });
      const askAction = vi.fn<AskAction>()
        .mockResolvedValueOnce(actionFailure(new AppError("FILE_GONE", "x", false)))
        .mockResolvedValue(actionSuccess(grounded));
      const loadConversation = reread({ ...failed, scopeHidden: undefined, scopeDocumentId: LEAVE });
      renderChat({ askAction, actions: { ...makeActions(), loadConversation }, initialTurns: [failed] });
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      fireEvent.click(await screen.findByRole("button", { name: "Ask without it" }));
      await waitFor(() => expect(askAction).toHaveBeenCalledTimes(2));
      expect(askAction.mock.calls[1][0]).toMatchObject({ scopeDocumentId: LEAVE });
    });

    it("says so when it still can't be, and puts back no question about every document", async () => {
      renderChat({ actions: { ...makeActions(), loadConversation: reread(unchecked) }, initialTurns: [unchecked] });
      edit();
      expect(await screen.findByText("Couldn't check the document this question was about. Try again in a moment.")).toBeInTheDocument();
      expect(field()).toHaveValue("");
    });
  });

  describe("a question about a document the person can't read any more", () => {
    const gone = (extra: Partial<ChatTurnState> = {}) => stored("msg-refusal", "Who approves it?", refusal, { scopeHidden: "lost", ...extra });

    it("says one was searched, and Edit question offers the question without it", async () => {
      const askAction = vi.fn<AskAction>(async () => actionSuccess(grounded));
      renderChat({ askAction, initialTurns: [gone()] });
      expect(screen.getByText("Searched this document · 2.1 s")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Edit question" }));
      expect(field()).toHaveValue("Who approves it?");
      noChip();
      fireEvent.click(screen.getByRole("button", { name: "Send" }));
      await waitFor(() => expect(asked(askAction)).toEqual([["Who approves it?", "conversation-1", undefined, undefined]]));
    });

    it("keeps its place when an admin answered its request: Brain asks every document then", async () => {
      const askAction = vi.fn<AskAction>(async () => actionSuccess(grounded));
      renderChat({ askAction, initialTurns: [gone({ requestOutcome: { outcome: "answered", refusedAgain: false } })] });
      fireEvent.click(screen.getByRole("button", { name: "Ask again" }));
      fireEvent.click(screen.getByRole("button", { name: "Send" }));
      await waitFor(() => expect(asked(askAction)).toEqual([["Who approves it?", "conversation-1", undefined, "msg-refusal"]]));
    });

    it("a Retry that finds it gone offers every document", async () => {
      const askAction = vi
        .fn<AskAction>()
        .mockResolvedValueOnce(actionFailure(new AppError("NOT_FOUND", "That resource was not found.", false)))
        .mockResolvedValue(actionSuccess(answerFor("Ask your manager", { assistantMessageId: "msg-9" })));
      renderChat({ askAction, initialTurns: [stored("m-1", "Who approves it?", null, { error: "x", errorRetryable: true, scopeHidden: "lost" })] });
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      expect(await screen.findByText("You can't ask about that document any more.")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Ask every document" }));
      await screen.findByText(/Ask your manager/);
      expect(askAction.mock.calls[1][0]).not.toHaveProperty("retryOfMessageId");
    });
  });

  it("a refusal about one document says only that one was searched", () => {
    renderChat({ initialTurns: [stored("msg-refusal", "Who approves it?", refusal, { scopeDocumentId: LEAVE })] });
    expect(screen.getByText("Searched this document · 2.1 s")).toBeInTheDocument();
    expect(screen.getByText(/in the document you asked about/)).toBeInTheDocument();
  });

  it("a refusal names the document while the person can read it", () => {
    renderChat({ initialTurns: [stored("msg-refusal", "Who approves it?", refusal, { scopeDocumentId: LEAVE, scopeTitle: "Parental Leave Policy" })] });
    expect(screen.getByText("Searched Parental Leave Policy · 2.1 s")).toBeInTheDocument();
  });

  it.each([
    ["a new chat, from its address", undefined, LEAVE],
    ["a chat with answers, from the plus button", [stored("msg-1", "First?", grounded)], undefined],
  ])("a document lost before sending says so, keeps the question and asks it of every document: %s", async (_where, initialTurns, scopeDocumentId) => {
    const askAction = vi
      .fn<AskAction>()
      .mockResolvedValueOnce(actionFailure(new AppError("NOT_FOUND", "That resource was not found.", false)))
      .mockResolvedValue(actionSuccess(answerFor("Ask your manager", { assistantMessageId: "msg-9" })));
    renderChat({ askAction, initialTurns, scopeDocumentId });
    if (!scopeDocumentId) await pickDocument("Travel Policy");
    askQuestion("Who approves it?");
    expect(await screen.findByText("You can't ask about that document any more.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Ask every document" }));
    await screen.findByText(/Ask your manager/);
    expect(screen.queryByText(/that document any more/)).toBeNull();
    expect(screen.getAllByText("Who approves it?", { selector: "[role=log] *" }).length).toBeGreaterThan(0);
    noChip();
    expect(askAction.mock.calls[1][0]).toMatchObject({ question: "Who approves it?" });
    expect(askAction.mock.calls[1][0]).not.toHaveProperty("scopeDocumentId");
  });

  it("isn't offered in View as, where the list would be the admin's own", () => {
    nav.search = "viewAs=p1";
    renderChat({ identity: admin });
    expect(field()).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Ask about a document" })).toBeNull();
  });
});

describe("an answer that also used the person's own file", () => {
  const NAME = "supplier-offer.pdf";
  const quoted = { state: "quoted" as const, name: NAME, quotes: ["Notice is 90 days. [1]", "![x](https://example.test/x.png) **Approved**"] };
  const refused = { answerType: "insufficient_evidence" as const, latencyMs: null };

  it("shows the file's words apart from the company's, as plain text that no source number points to", async () => {
    renderChat({ askAction: async () => actionSuccess({ ...grounded, file: quoted } as never) });
    askQuestion("Does this fit our policy?");
    const side = await screen.findByRole("region", { name: "Your file" });
    expect(within(side).getByText(NAME)).toBeInTheDocument();
    const quotes = [...side.querySelectorAll("li")];
    expect(quotes.map((quote) => quote.querySelector("q")!.textContent)).toEqual(quoted.quotes);
    // Every quote says whose words it is, by itself.
    for (const quote of quotes) expect(quote).toHaveTextContent(/Your file$/);
    expect(side.querySelector("img, a, button, strong")).toBeNull();
    // The company's answer follows under its own name.
    const label = screen.getByText("Company documents");
    expect(side.compareDocumentPosition(label)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(label.compareDocumentPosition(await screen.findByText(/sixteen weeks of paid leave/))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("shows the same after a reload, and says when the file had nothing or is deleted", () => {
    renderChat({
      initialTurns: [
        stored("msg-1", "One?", grounded, { file: quoted }),
        stored("msg-2", "Two?", grounded, { file: { state: "nothing", name: NAME } }),
        stored("msg-3", "Three?", grounded, { file: { state: "deleted" } }),
      ],
    });
    expect(screen.getAllByRole("region", { name: "Your file" })).toHaveLength(2);
    expect(screen.getByText("I found nothing in it to quote for this question.")).toBeInTheDocument();
    expect(screen.getByText(/It's deleted, so what it said isn't shown any more\./)).toBeInTheDocument();
    expect(screen.getAllByText(/sixteen weeks of paid leave/)).toHaveLength(3);
  });

  it("says that neither has it, and names no file in an answer without one", () => {
    const { unmount } = renderChat({ initialTurns: [stored("msg-r", "Parking?", refusal, { ...refused, file: { state: "nothing", name: NAME } })] });
    expect(screen.getByText("I couldn't find this in your file or the documents you can read, so I won't guess.")).toBeInTheDocument();
    unmount();
    renderChat({ initialTurns: [stored("msg-1", "One?", grounded), stored("msg-r", "Parking?", refusal, refused)] });
    expect(screen.getByText("I couldn't find this in the documents you can read, so I won't guess.")).toBeInTheDocument();
    expect(screen.queryByText(/your file|Company documents/i)).toBeNull();
  });
});
