import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useEffect, type ReactNode } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => import("@/components/shell/test-router"));
const fullLoad = vi.hoisted(() => vi.fn());
vi.mock("@/lib/full-load", () => ({ fullLoad }));
// Search reads the theme for its theme action; jsdom has no matchMedia for the system theme.
vi.mock("@/lib/theme", () => ({ useTheme: () => ({ choice: "system", resolved: "light", setChoice: vi.fn() }) }));

import { AppShell } from "@/components/shell/app-shell";
import { useShell } from "@/components/shell/shell-context";
import { TestApp, testRouter, travel } from "@/components/shell/test-router";
import { admin, clearViewport, pickInAccountMenu, pickInChatMenu, setViewport } from "@/components/shell/test-support";
import type { ConversationView, RunningTurnView } from "@/lib/contracts/chat";
import type { DocumentResponse } from "@/lib/contracts/library";
import { knownTitles, loadTitles } from "@/lib/dictation/title-list";
import { actionFailure, actionSuccess, AppError, CHAT_UNAVAILABLE_MESSAGE, type ActionResult } from "@/lib/rag/app-errors";
import type { GroundedAnswerResponse } from "@/lib/rag/grounded-answer";
import { emptyEmbeddingStorageStatus } from "@/lib/rag/storage-records";
import { SAMPLE_WORKSPACE_BRANDING } from "@/lib/workspace-branding";

import { answeringChats, markAnswering, resetAnswering, seedAnswering, watchUntilDone } from "./answering-store";
import { forgetChats, recallChat } from "./chat-memory";
import { ChatSession } from "./chat-view";
import { NEW_CHAT, writeDraft } from "./drafts";
import { warmLateParts } from "./late-parts";
import type { ChatTurnState } from "./turn-model";
import type { AskAction, CancelAction } from "./use-chat-turn";

/** A stored turn Brain refused, whose text is all these tests need. */
const turn = (id: string, question: string): ChatTurnState => ({
  id,
  question,
  answer: null,
  error: `failed: ${question}`,
  answerType: null,
  latencyMs: null,
  passagesRetrieved: null,
  feedback: null,
  documentRequested: false,
});

const view = (id: string, turns: ChatTurnState[], running: RunningTurnView | null = null) =>
  ({ id, title: "Saved chat", turns, running }) as unknown as ConversationView;

/** What Brain has stored, and what a reread of each chat answers instead, when a test sets it. */
let brain: Record<string, ConversationView>;
let reread: Record<string, () => Promise<ActionResult<ConversationView>>>;
let requests: string[];
const loadDocument = vi.fn(async (): Promise<ActionResult<DocumentResponse>> => actionFailure(new AppError("NOT_FOUND", "x", false)));

// So a test that needs an answer on screen passes on its own too, as in chat-view.test.tsx.
beforeAll(warmLateParts);

beforeEach(() => {
  clearViewport();
  forgetChats();
  for (const chat of [NEW_CHAT, "c1", "c2"]) writeDraft(chat, "");
  resetAnswering();
  fullLoad.mockClear();
  loadDocument.mockClear();
  brain = { c1: view("c1", [turn("m1", "first question")]), c2: view("c2", [turn("m9", "another chat")]) };
  reread = {};
  requests = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      requests.push(url);
      const id = /^\/api\/conversations\/([^/]+)$/.exec(url)?.[1];
      // The feed of a running turn: open, with nothing to say.
      if (!id) return new Promise<Response>(() => {});
      return Response.json(await (reread[id]?.() ?? actionSuccess(brain[id])));
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const STARTER = { question: "How long are system logs kept?", department: "Engineering" };

const rail = () => document.querySelector("#app-rail") as HTMLElement;
const open = (name: string | RegExp) => act(async () => void fireEvent.click(within(rail()).getByRole("link", { name })));

function renderApp({
  start = "/chat/c1",
  askAction,
  cancelAction,
  blankPage,
  arrives,
  dictation,
}: {
  start?: string;
  askAction?: AskAction;
  cancelAction?: CancelAction;
  blankPage?: Promise<ReactNode>;
  /** Holds back every page switched to until it resolves. */
  arrives?: () => Promise<void>;
  dictation?: boolean;
} = {}) {
  // The page's own copy is what the server sent at the first visit: it never gets newer, as in Next's cache.
  const pages = vi.fn((href: string): ReactNode | Promise<ReactNode> => {
    if (href === "/chat" && blankPage) return blankPage;
    return arrives && href !== start ? arrives().then(() => pageOf(href)) : pageOf(href);
  });
  const pageOf = (href: string) => {
    const id = /^\/chat\/([^?]+)/.exec(href)?.[1] ?? null;
    if (!href.startsWith("/chat")) return <p>the library</p>;
    return (
      <ChatSession
        actions={{ loadConversation: async (chatId) => actionSuccess(brain[chatId]), loadDocument }}
        askAction={askAction ?? (async () => actionFailure(new AppError("INTERNAL_ERROR", "x", true)))}
        cancelAction={cancelAction}
        conversationId={id}
        dictation={dictation}
        suggestions={[STARTER]}
        initialConversation={id ? { id, turns: brain[id].turns as ChatTurnState[], running: brain[id].running } : null}
      />
    );
  };
  let current: ReturnType<typeof useShell>;
  const Shell = () => {
    const shell = useShell();
    useEffect(() => void (current = shell));
    return null;
  };
  const now = Date.now();
  render(
    <TestApp
      pages={pages}
      shell={(children) => (
        <AppShell
          canInvite={false}
          connectedApps={null}
          deleteConversation={async () => actionSuccess(null)}
          embeddingStorageStatus={emptyEmbeddingStorageStatus}
          identity={admin}
          initialConversations={[
            { id: "c1", title: "Chat one", createdAt: now, updatedAt: now },
            { id: "c2", title: "Chat two", createdAt: now, updatedAt: now },
          ]}
          retrievalMode="keyword"
          retrievalReady
          workspace={SAMPLE_WORKSPACE_BRANDING}
        >
          <Shell />
          {children}
        </AppShell>
      )}
      start={start}
    />,
  );
  return {
    pages,
    navigate: (href: string) => act(async () => current.navigate(href)),
    /** Ask about this, as Search and the reader do it. */
    askAbout: (id: string) =>
      act(async () => {
        current.newChat({ pushUrl: false });
        current.navigate(`/chat?scope=${id}`);
      }),
  };
}

describe("a question put back in its chat to ask again", () => {
  const ASKED = "And for Dublin?";
  it.each([
    ["sent unchanged names the answer it repeats", [], ASKED, "m1"],
    ["with one character edited is a new question", [`${ASKED}?`], `${ASKED}?`, undefined],
    ["edited and then typed back is a new question", [`${ASKED}?`, ASKED], ASKED, undefined],
  ])("%s", async (_name, edits, sent, repeatOfMessageId) => {
    const askAction = vi.fn<AskAction>(async () => actionFailure(new AppError("INTERNAL_ERROR", "x", true)));
    writeDraft("c1", ASKED, "m1");
    renderApp({ askAction });
    const field = screen.getByRole("textbox", { name: "Question" });
    expect(field).toHaveValue(ASKED);
    for (const value of edits) fireEvent.change(field, { target: { value } });
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Send" })));
    expect(askAction.mock.calls[0][0]).toMatchObject({ question: sent, conversationId: "c1" });
    expect(askAction.mock.calls[0][0].repeatOfMessageId).toBe(repeatOfMessageId);

    // The next question typed in that chat is its own.
    fireEvent.change(screen.getByRole("textbox", { name: "Question" }), { target: { value: "Who is the CEO?" } });
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Send" })));
    expect(askAction.mock.calls[1][0].repeatOfMessageId).toBeUndefined();
  });
});

/** Turn feeds a test speaks for, in the order they were opened. */
function stubFeeds() {
  const feeds: Array<{ url: string; closed: boolean; send: (event: object) => Promise<void> }> = [];
  class Feed {
    listeners: Record<string, (event: { data: string }) => void> = {};
    own;
    constructor(url: string) {
      const send = (event: object) => act(async () => this.listeners.turn({ data: JSON.stringify(event) }));
      this.own = { url, closed: false, send };
      feeds.push(this.own);
    }
    addEventListener(type: string, listener: (event: { data: string }) => void) {
      this.listeners[type] = listener;
    }
    close() {
      this.own.closed = true;
    }
  }
  vi.stubGlobal("EventSource", Feed);
  return feeds;
}

const never = () => new Promise<never>(() => {});
const rereads = (id: string) => requests.filter((url) => url === `/api/conversations/${id}`).length;

describe("revisiting a chat", () => {
  it("paints it at once with no page request, before the reread answers", async () => {
    const { pages } = renderApp();
    // A full page load is new: it isn't read twice.
    expect(rereads("c1")).toBe(0);
    await open("Chat two");
    expect(screen.getByText("another chat")).toBeInTheDocument();
    reread.c1 = never;
    pages.mockClear();
    await open(/^Chat one/);
    expect(screen.getByText("first question")).toBeInTheDocument();
    expect(pages).not.toHaveBeenCalled();
    expect(rereads("c1")).toBe(1);
  });

  it("settles on an answer that finished while the person was elsewhere", async () => {
    renderApp();
    await open("Library");
    brain.c1 = view("c1", [turn("m1", "first question"), turn("m2", "asked in another tab")]);
    await open(/^Chat one/);
    expect(await screen.findByText("asked in another tab")).toBeInTheDocument();
    expect(screen.getAllByText("first question")).toHaveLength(1);
  });

  it("reattaches to a turn still running, and drops one that has ended", async () => {
    const running = { requestId: "r1", question: "a slow question", startedAt: Date.now() };
    brain.c1 = view("c1", [turn("m1", "first question")], running);
    renderApp();
    expect(screen.getByText("a slow question")).toBeInTheDocument();
    await open("Library");
    reread.c1 = never;
    await open(/^Chat one/);
    expect(screen.getByText("a slow question")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();

    await open("Library");
    delete reread.c1;
    brain.c1 = view("c1", [turn("m1", "first question"), { ...turn("m2", "a slow question"), requestId: "r1" }]);
    await open(/^Chat one/);
    await waitFor(() => expect(recallChat("c1")).toMatchObject({ running: null }));
    expect(screen.getAllByText("a slow question")).toHaveLength(1);
  });

  describe("the rail's dot, when Brain says nothing runs in the chat", () => {
    const listed = (runningRequestId: string) => [{ id: "c1", title: "Chat one", createdAt: 1, updatedAt: 1, runningRequestId }];
    /** Opens the chat and lets its reread answer after `meanwhile`. */
    async function openWhile(meanwhile: () => void) {
      const read = Promise.withResolvers<ActionResult<ConversationView>>();
      reread.c1 = () => read.promise;
      renderApp({ start: "/library" });
      await open(/^Chat one/);
      await waitFor(() => expect(rereads("c1")).toBe(1));
      act(meanwhile);
      expect([...answeringChats()]).toEqual(["c1"]);
      brain.c1 = view("c1", [turn("m1", "first question"), turn("m2", "its answer")]);
      await act(async () => read.resolve(actionSuccess(brain.c1)));
      expect(await screen.findByText("its answer")).toBeInTheDocument();
    }

    it("goes, though the turn's end never reached this tab", async () => {
      seedAnswering(listed("r1"));
      await openWhile(() => {});
      expect([...answeringChats()]).toEqual([]);
    });

    it("stays for a turn that started after the chat was read", async () => {
      await openWhile(() => seedAnswering(listed("r2")));
      expect([...answeringChats()]).toEqual(["c1"]);
    });

    it("stays for a question just sent, which Brain may not have stored yet", async () => {
      markAnswering("c1", "r3");
      watchUntilDone("c1", "r3");
      await openWhile(() => {});
      expect([...answeringChats()]).toEqual(["c1"]);
    });
  });

  describe("a question refused because another tab's was being answered", () => {
    const first = turn("m1", "first question");
    const running = { requestId: "r1", question: "asked in the first tab", startedAt: Date.now(), before: "m3" };
    const refused = { ...turn("m3", "asked in the second tab"), errorCode: "RATE_LIMITED" as const };
    const answered = { ...turn("m2", "asked in the first tab"), requestId: "r1" };
    const shown = () =>
      [...screen.getByRole("log").textContent!.matchAll(/first question|asked in the \w+ tab/g)].map(([text]) => text)
        .filter((text, at, all) => all.indexOf(text) === at);
    const ORDER = ["first question", "asked in the first tab", "asked in the second tab"];

    it("stands below it in the second tab, while it runs and once it ended", async () => {
      const feeds = stubFeeds();
      const turnIds = { conversationId: "c1", assistantMessageId: "m3" };
      renderApp({
        askAction: async () => ({ ok: false, error: { code: "RATE_LIMITED", message: "x", retryable: true, turn: turnIds } }),
      });
      brain.c1 = view("c1", [first, refused], running);
      fireEvent.change(screen.getByLabelText("Question"), { target: { value: "asked in the second tab" } });
      await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Send" })));
      expect(shown()).toEqual(ORDER);
      const card = screen.getByText("asked in the second tab");
      brain.c1 = view("c1", [first, answered, refused]);
      await act(async () => {});
      await feeds.at(-1)!.send({ seq: 1, at: 1, kind: "failed" });
      await waitFor(() => expect(screen.queryByRole("button", { name: "Stop" })).toBeNull());
      expect(shown()).toEqual(ORDER);
      // The same card, not a new one in its place.
      expect(card).toBeInTheDocument();
    });

    it("stands below it after a reload", async () => {
      stubFeeds();
      brain.c1 = view("c1", [first, refused], running);
      renderApp();
      await act(async () => {});
      expect(shown()).toEqual(ORDER);
    });

    it("stands below it in the first tab too, once that has read the chat again", async () => {
      stubFeeds();
      brain.c1 = view("c1", [first], { ...running, before: undefined });
      renderApp();
      await open("Library");
      brain.c1 = view("c1", [first, refused], running);
      await open(/^Chat one/);
      await waitFor(() => expect(shown()).toEqual(ORDER));
    });
  });

  it("keeps a half-written answer when the person leaves the chat and comes back", async () => {
    const feeds = stubFeeds();
    const shown = { seq: 1, at: 1, kind: "paragraph", index: 0, text: "Leave lasts sixteen weeks.", citations: ["[1]"] };
    const running = { requestId: "r1", question: "a slow question", startedAt: Date.now() };
    brain.c1 = view("c1", [turn("m1", "first question")], running);
    renderApp();
    await feeds[0].send(shown);
    expect(await screen.findByText(/Leave lasts sixteen weeks/)).toBeInTheDocument();

    await open("Library");
    expect(feeds[0].closed).toBe(true);
    await open(/^Chat one/);
    // The channel replays from the start: the same paragraph, once.
    expect(feeds.at(-1)!.url).toBe("/api/turns/r1/events?after=0");
    await feeds.at(-1)!.send(shown);
    expect(await screen.findAllByText(/Leave lasts sixteen weeks/)).toHaveLength(1);

    // It fails in the end: what was read stays, and still does after another visit settles on the stored turn.
    brain.c1 = view("c1", [turn("m1", "first question"), { ...turn("m2", "a slow question"), requestId: "r1" }]);
    await feeds.at(-1)!.send({ seq: 2, at: 2, kind: "failed" });
    await waitFor(() => expect(screen.getAllByText(/stopped before it finished/)).toHaveLength(2));
    expect(screen.getAllByText(/Leave lasts sixteen weeks/)).toHaveLength(1);
    await open("Library");
    const before = rereads("c1");
    await open(/^Chat one/);
    await waitFor(() => expect(rereads("c1")).toBe(before + 1));
    await act(async () => {});
    expect(screen.getAllByText(/Leave lasts sixteen weeks/)).toHaveLength(1);
  });

  describe("Back to a chat started on the blank page, whose history entry holds that page", () => {
    /** Asks on /chat, and stops: the chat gets its id and address there. */
    const startChat = async (question: string) => {
      renderApp({
        start: "/chat",
        askAction: never,
        cancelAction: async () => actionSuccess({ conversationId: "c1", runId: "m1" }),
      });
      fireEvent.change(screen.getByLabelText("Question"), { target: { value: question } });
      fireEvent.click(screen.getByRole("button", { name: "Send" }));
      await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Stop" })));
      expect(window.location.pathname).toBe("/chat/c1");
      brain.c1 = view("c1", [turn("m1", question)]);
    };

    it("paints it at once, before the reread answers", async () => {
      await startChat("asked here");
      expect(rereads("c1")).toBe(0);
      await open(/New chat/);
      expect(screen.queryByText("asked here")).toBeNull();
      reread.c1 = never;
      await travel("back");
      expect(window.location.pathname).toBe("/chat/c1");
      expect(screen.getByText("asked here")).toBeInTheDocument();
      expect(rereads("c1")).toBe(1);
      // And New chat still leaves it.
      await open(/New chat/);
      expect(screen.queryByText("asked here")).toBeNull();
    });

    it("shows it after another page too, and reattaches to a turn still running in it", async () => {
      await startChat("asked here");
      await open("Library");
      brain.c1 = view("c1", [turn("m1", "asked here")], { requestId: "r2", question: "still running", startedAt: Date.now() });
      await travel("back");
      expect(await screen.findByText("still running")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Stop" })).toBeInTheDocument();
      expect(requests).toContain("/api/turns/r2");
    });

    it("Back and Forward each show their own chat when several were started here", async () => {
      let stopped = 0;
      renderApp({
        start: "/chat",
        askAction: never,
        cancelAction: async () => {
          stopped += 1;
          return actionSuccess({ conversationId: `c${stopped}`, runId: `m${stopped}` });
        },
      });
      for (const n of [1, 2, 3]) {
        if (n > 1) await open(/New chat/);
        fireEvent.change(screen.getByLabelText("Question"), { target: { value: `asked ${n}` } });
        fireEvent.click(screen.getByRole("button", { name: "Send" }));
        await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Stop" })));
        brain[`c${n}`] = view(`c${n}`, [turn(`m${n}`, `asked ${n}`)]);
      }
      for (const [way, n] of [["back", 2], ["back", 1], ["forward", 2], ["forward", 3]] as const) {
        await travel(way);
        expect(window.location.pathname).toBe(`/chat/c${n}`);
        const page = within(document.querySelector(".ub-page") as HTMLElement);
        expect(page.getAllByText(`asked ${n}`).length).toBeGreaterThan(0);
        for (const other of [1, 2, 3].filter((chat) => chat !== n)) expect(page.queryByText(`asked ${other}`)).toBeNull();
      }
    });

    it("shows a loading chat, never a blank one, when this tab no longer remembers it, then the chat or why not", async () => {
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      await startChat("asked here");
      for (const outcome of ["loads", "fails"] as const) {
        await open(/New chat/);
        forgetChats();
        let settle: (result: ActionResult<ConversationView>) => void = () => {};
        reread.c1 = () => new Promise((resolve) => (settle = resolve));
        await travel("back");
        expect(screen.getByText("Loading chat")).toBeInTheDocument();
        expect(screen.queryByLabelText("Question")).toBeNull();
        await act(async () =>
          settle(outcome === "loads" ? actionSuccess(brain.c1) : actionFailure(new AppError("INTERNAL_ERROR", "x", true))),
        );
        expect(await screen.findByText(outcome === "loads" ? "asked here" : "Couldn't load this chat. Reload to try again.")).toBeInTheDocument();
      }
      error.mockRestore();
    });
  });

  it("picks up a turn that started elsewhere", async () => {
    renderApp();
    await open("Library");
    brain.c1 = view("c1", [turn("m1", "first question")], { requestId: "r2", question: "asked elsewhere", startedAt: Date.now() });
    await open(/^Chat one/);
    expect(await screen.findByText("asked elsewhere")).toBeInTheDocument();
  });

  it("keeps a question asked here while the reread was on its way", async () => {
    let answer: (value: ActionResult<ConversationView>) => void = () => {};
    renderApp({ askAction: never });
    await open("Library");
    reread.c1 = () => new Promise((resolve) => (answer = resolve));
    await open(/^Chat one/);
    fireEvent.change(screen.getByLabelText("Question"), { target: { value: "asked just now" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await act(async () => answer(actionSuccess(brain.c1)));
    expect(screen.getByText("asked just now")).toBeInTheDocument();
    expect(screen.getByText("first question")).toBeInTheDocument();
  });

  it("a question stopped while the reread was on its way shows once", async () => {
    let answer: (value: ActionResult<ConversationView>) => void = () => {};
    renderApp({ askAction: never, cancelAction: async () => actionSuccess({ conversationId: "c1", runId: "m2" }) });
    await open("Library");
    reread.c1 = () => new Promise((resolve) => (answer = resolve));
    await open(/^Chat one/);
    fireEvent.change(screen.getByLabelText("Question"), { target: { value: "asked, then stopped" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Stop" })));
    // Brain stored the stopped turn before this read.
    await act(async () => answer(actionSuccess(view("c1", [turn("m1", "first question"), turn("m2", "asked, then stopped")]))));
    expect(screen.getAllByText("asked, then stopped")).toHaveLength(1);
  });

  it("Retry after a revisit never sends an id Brain didn't give", async () => {
    // It failed before Brain stored anything.
    vi.stubGlobal("fetch", vi.fn(async () => new Response("not found", { status: 404 })));
    const askAction = vi.fn<AskAction>(async () => actionFailure(new AppError("INTERNAL_ERROR", "x", true)));
    brain.c1 = view("c1", []);
    renderApp({ askAction });
    fireEvent.change(screen.getByLabelText("Question"), { target: { value: "never stored" } });
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Send" })));
    await open("Library");
    reread.c1 = never;
    await open(/^Chat one/);
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Retry" })));
    expect(askAction).toHaveBeenCalledTimes(2);
    expect(askAction.mock.calls[1]![0]).toMatchObject({ question: "never stored" });
    expect(askAction.mock.calls[1]![0]).not.toHaveProperty("retryOfMessageId");
  });

  it.each(["while Retry still checks", "with the answer, before its reply"])("a retried question's answer shows once when the reread lands %s", async (when) => {
    const early = when === "while Retry still checks";
    const lookup = Promise.withResolvers<Response>();
    const reply = Promise.withResolvers<Awaited<ReturnType<AskAction>>>();
    const read = Promise.withResolvers<ActionResult<ConversationView>>();
    const others = globalThis.fetch;
    vi.stubGlobal("fetch", (url: string) => (/^\/api\/turns\/[^/]+$/.test(url) ? lookup.promise : others(url)));
    const askAction = vi
      .fn<AskAction>(() => reply.promise)
      .mockResolvedValueOnce(actionFailure(new AppError("INTERNAL_ERROR", "x", true)));
    renderApp({ askAction });
    fireEvent.change(screen.getByLabelText("Question"), { target: { value: "never received" } });
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Send" })));
    await open("Library");
    reread.c1 = () => read.promise;
    await open(/^Chat one/);
    await act(async () => void fireEvent.click(screen.getAllByRole("button", { name: "Retry" }).at(-1)!));

    if (early) await act(async () => read.resolve(actionSuccess(brain.c1)));
    await act(async () => lookup.resolve(new Response("not found", { status: 404 })));
    expect(askAction).toHaveBeenCalledTimes(2);
    const { requestId } = askAction.mock.calls[1][0];
    const answer: GroundedAnswerResponse = {
      question: "never received",
      answer: "Leave lasts sixteen weeks. [1]",
      answerModel: "model",
      structuredAnswer: { answerType: "grounded", paragraphs: [{ text: "Leave lasts sixteen weeks.", citations: ["[1]"] }] },
      retrieval: { embeddingModel: "embed", embeddingDimensions: 1024, results: [] },
      conversationId: "c1",
      assistantMessageId: "m2",
    };
    brain.c1 = view("c1", [turn("m1", "first question"), { ...turn("m2", "never received"), requestId, answer, error: null }]);
    if (!early) await act(async () => read.resolve(actionSuccess(brain.c1)));
    await act(async () => reply.resolve(actionSuccess(answer)));
    expect(await screen.findAllByText(/Leave lasts sixteen weeks/)).toHaveLength(1);
    expect(screen.getAllByText("never received")).toHaveLength(1);
    expect(recallChat("c1")?.turns.map((shown) => shown.question)).toEqual(["first question", "never received"]);
  });

  it("Retry on a question another chat holds lists and opens that chat, and the open one stays as it was", async () => {
    const lost = { code: "INTERNAL_ERROR" as const, message: "x", retryable: true };
    const askAction = vi
      .fn<AskAction>(never)
      .mockResolvedValueOnce({ ok: false, error: lost })
      .mockResolvedValueOnce({ ok: false, error: { ...lost, turn: { conversationId: "c2", assistantMessageId: "m9" } } });
    renderApp({ start: "/chat", askAction });
    for (const question of ["asked first", "another chat"]) {
      fireEvent.change(screen.getByLabelText("Question"), { target: { value: question } });
      await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Send" })));
    }
    brain.c9 = view("c9", [{ ...turn("m5", "asked first"), requestId: askAction.mock.calls[0][0].requestId }]);
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ stage: "done", conversationId: "c9" })));
    await act(async () => void fireEvent.click(screen.getAllByRole("button", { name: "Retry" })[0]));
    await waitFor(() => expect(window.location.pathname).toBe("/chat/c9"));
    expect(within(rail()).getByRole("link", { name: /^asked first/ })).toHaveAttribute("aria-current", "page");
    expect(screen.queryByText("another chat")).toBeNull();
    expect(recallChat("c2")?.turns.map((shown) => shown.question)).toEqual(["asked first", "another chat"]);
    expect(askAction).toHaveBeenCalledTimes(2);
  });

  it("a lost answer that Retry found still running shows its question once after leaving and coming back", async () => {
    const askAction = vi.fn<AskAction>(async () => actionFailure(new AppError("INTERNAL_ERROR", "x", true)));
    renderApp({ askAction, cancelAction: never });
    fireEvent.change(screen.getByLabelText("Question"), { target: { value: "a slow question" } });
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Send" })));
    const { requestId } = askAction.mock.calls[0][0];
    brain.c1 = view("c1", [turn("m1", "first question")], { requestId, question: "a slow question", startedAt: Date.now() });
    const others = globalThis.fetch;
    vi.stubGlobal("fetch", async (url: string) =>
      url === `/api/turns/${requestId}` ? Response.json({ stage: "searching", conversationId: "c1" }) : others(url),
    );
    const retry = (await screen.findAllByRole("button", { name: "Retry" })).at(-1)!;
    await act(async () => void fireEvent.click(retry));
    expect(await screen.findByRole("button", { name: "Stop" })).toBeInTheDocument();
    expect(screen.getAllByText("a slow question")).toHaveLength(1);

    await open("Library");
    const read = Promise.withResolvers<ActionResult<ConversationView>>();
    reread.c1 = () => read.promise;
    await open(/^Chat one/);
    for (const settle of [() => {}, () => read.resolve(actionSuccess(brain.c1))]) {
      await act(async () => settle());
      expect(screen.getByRole("button", { name: "Stop" })).toBeInTheDocument();
      expect(screen.getAllByText("a slow question")).toHaveLength(1);
    }
    expect(askAction).toHaveBeenCalledOnce();
  });

  it.each([
    ["Brain stored", "m1"],
    ["Brain never got", undefined],
  ])("a question %s shows once while its Retry runs, after leaving and coming back", async (_name, retryOf) => {
    const askAction = vi.fn<AskAction>(never);
    if (!retryOf) askAction.mockResolvedValueOnce(actionFailure(new AppError("INTERNAL_ERROR", "x", true)));
    const others = globalThis.fetch;
    vi.stubGlobal("fetch", async (url: string) =>
      /^\/api\/turns\/[^/]+$/.test(url) ? new Response("not found", { status: 404 }) : others(url),
    );
    const question = retryOf ? "first question" : "asked offline";
    brain.c1 = view("c1", [{ ...turn("m1", "first question"), errorRetryable: true }]);
    renderApp({ askAction, cancelAction: never });
    if (!retryOf) {
      fireEvent.change(screen.getByLabelText("Question"), { target: { value: question } });
      await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Send" })));
    }
    await act(async () => void fireEvent.click(screen.getAllByRole("button", { name: "Retry" }).at(-1)!));
    expect(screen.getAllByText(question)).toHaveLength(1);

    const { requestId } = askAction.mock.calls.at(-1)![0];
    brain.c1 = view("c1", brain.c1.turns as ChatTurnState[], { requestId, question, startedAt: Date.now(), ...(retryOf ? { retryOf } : {}) });
    await open("Library");
    const read = Promise.withResolvers<ActionResult<ConversationView>>();
    reread.c1 = () => read.promise;
    await open(/^Chat one/);
    for (const settle of [() => {}, () => read.resolve(actionSuccess(brain.c1))]) {
      await act(async () => settle());
      expect(screen.getByRole("button", { name: "Stop" })).toBeInTheDocument();
      expect(screen.getAllByText(question)).toHaveLength(1);
    }
  });

  it("a question being retried shows once after a reload", () => {
    brain.c1 = view("c1", [turn("m1", "first question")], { requestId: "r2", question: "first question", startedAt: Date.now(), retryOf: "m1" });
    renderApp({ cancelAction: never });
    expect(screen.getByRole("button", { name: "Stop" })).toBeInTheDocument();
    expect(screen.getAllByText("first question")).toHaveLength(1);
  });

  describe("a new chat left before its first live step", () => {
    const reply = { conversationId: "c9", assistantMessageId: "m5" };
    const answered = actionSuccess({
      question: "asked, then left",
      answer: "Yes. [1]",
      answerModel: "model",
      structuredAnswer: { answerType: "grounded", paragraphs: [{ text: "Yes.", citations: ["[1]"] }] },
      retrieval: { embeddingModel: "embed", embeddingDimensions: 1024, results: [] },
      ...reply,
    } as GroundedAnswerResponse);
    const failed = { ok: false as const, error: { code: "PROVIDER_TEMPORARY" as const, message: "x", retryable: true, turn: reply } };
    it.each([
      ["Library", "is answered", answered],
      ["Library", "fails", failed],
      ["New chat", "is answered", answered],
    ])("left for %s, joins the rail once when it %s, and the page stays", async (to, _how, result) => {
      const asked = Promise.withResolvers<Awaited<ReturnType<AskAction>>>();
      renderApp({ start: "/chat", askAction: () => asked.promise });
      fireEvent.change(screen.getByLabelText("Question"), { target: { value: "asked, then left" } });
      await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Send" })));
      await open(new RegExp(`^${to}`));
      const page = window.location.pathname;
      await act(async () => asked.resolve(result));
      expect(within(rail()).getAllByRole("link", { name: /^asked, then left/ })).toHaveLength(1);
      expect(window.location.pathname).toBe(page);
    });
  });

  it("a turn retried while the reread was on its way stays one turn, in its place", async () => {
    brain.c1 = view("c1", [{ ...turn("m1", "first question"), errorRetryable: true }, turn("m2", "second question")]);
    let answer: (value: ActionResult<ConversationView>) => void = () => {};
    const askAction = vi.fn<AskAction>(async () => ({
      ok: false,
      error: {
        code: "PROVIDER_TEMPORARY",
        message: "failed again",
        retryable: true,
        turn: { conversationId: "c1", assistantMessageId: "m3" },
      },
    }));
    renderApp({ askAction });
    await open("Library");
    reread.c1 = () => new Promise((resolve) => (answer = resolve));
    await open(/^Chat one/);
    // Twice: the stored copy still has the message the first retry replaced.
    for (let tries = 1; tries <= 2; tries += 1) {
      await act(async () => void fireEvent.click(screen.getAllByRole("button", { name: "Retry" })[0]));
      expect(askAction).toHaveBeenCalledTimes(tries);
    }
    await act(async () => answer(actionSuccess(brain.c1)));
    expect(screen.getAllByText("first question")).toHaveLength(1);
    expect(recallChat("c1")?.turns.map(({ question, error }) => [question, error])).toEqual([
      ["first question", "failed again"],
      ["second question", "failed: second question"],
    ]);
  });

  it.each(["FORBIDDEN", "NOT_FOUND"] as const)("a %s reread replaces the chat and forgets what's remembered", async (code) => {
    renderApp();
    await open("Library");
    expect(recallChat("c1")).not.toBeNull();
    reread.c1 = async () => actionFailure(new AppError(code, "You can't open this chat.", false));
    await open(/^Chat one/);
    expect(await screen.findByText("You can't open this chat.")).toBeInTheDocument();
    expect(screen.queryByText("first question")).toBeNull();
    expect(recallChat("c1")).toBeNull();
  });

  it("an ended session goes to sign-in as a full page load, and back to the chat after it", async () => {
    renderApp();
    await open("Library");
    reread.c1 = async () => actionFailure(new AppError("AUTH_REQUIRED", "Sign in.", false));
    await open(/^Chat one/);
    await waitFor(() => expect(fullLoad).toHaveBeenCalledWith(`/login?${new URLSearchParams({ next: "/chat/c1" })}`));
  });

  it("says so when the reread fails, and keeps the chat", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    renderApp();
    await open("Library");
    reread.c1 = async () => {
      throw new Error("offline");
    };
    await open(/^Chat one/);
    expect(await screen.findByText("Couldn't check this chat for newer answers. Reload to see them.")).toBeInTheDocument();
    expect(screen.getByText("first question")).toBeInTheDocument();
    error.mockRestore();
  });

  it("a deleted chat never paints again, even from the page the browser kept", async () => {
    renderApp();
    await open("Library");
    reread.c1 = never;
    pickInChatMenu("Chat one", "Delete");
    await act(async () => {});
    // Back, say: it lands there without the rail.
    await act(async () => testRouter.push("/chat/c1"));
    expect(screen.getByText(CHAT_UNAVAILABLE_MESSAGE)).toBeInTheDocument();
    expect(screen.queryByText("first question")).toBeNull();
  });

  it("deleting the open chat puts focus in the new chat's question, and Ctrl+Z there brings the chat back with focus on it", async () => {
    renderApp();
    pickInChatMenu("Chat one", "Delete");
    const field = screen.getByLabelText("Question");
    expect(field).toHaveFocus();
    await act(async () => void fireEvent.keyDown(field, { key: "z", ctrlKey: true }));
    expect(await screen.findByText("first question")).toBeInTheDocument();
    expect(within(rail()).getByRole("link", { name: /^Chat one/ })).toHaveFocus();
  });

  it("a link to a document opens the reader over the remembered chat", async () => {
    renderApp();
    await open("Library");
    reread.c1 = never;
    await act(async () => testRouter.push("/chat/c1?evidence=cited&doc=d1"));
    expect(screen.getByText("first question")).toBeInTheDocument();
    expect(loadDocument).toHaveBeenCalledExactlyOnceWith({ documentId: "d1" });
    expect(await screen.findByText("This document isn't available")).toBeInTheDocument();
    expect(window.location.search).toContain("doc=d1");
  });

  describe("a new chat started from an open document", () => {
    const handbook: DocumentResponse = {
      id: "d1",
      title: "Handbook",
      version: "1.0",
      effectiveDate: "2026-02-01",
      reviewBy: null,
      ownerDepartment: "HR",
      fileName: "handbook.md",
      readers: { kind: "everyone", names: [] },
      hasOriginal: false,
      sections: [{ heading: "Leave", text: "Ask your manager." }],
    };
    beforeEach(() => void loadDocument.mockResolvedValue(actionSuccess(handbook)));
    afterEach(() => void loadDocument.mockResolvedValue(actionFailure(new AppError("NOT_FOUND", "x", false))));

    it("keeps the document it asks about, and shows the question asked there", async () => {
      const askAction = vi.fn<AskAction>(async () => actionFailure(new AppError("INTERNAL_ERROR", "x", true)));
      renderApp({ start: "/chat/c1?evidence=cited&doc=d1", askAction });
      fireEvent.click(await screen.findByRole("button", { name: "Expand" }));
      await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Ask about this" })));

      expect(window.location.pathname).toBe("/chat");
      expect(new URLSearchParams(window.location.search).get("scope")).toBe("d1");
      expect(await screen.findByRole("group", { name: "Asking about Handbook, for this question only" })).toBeInTheDocument();
      fireEvent.change(screen.getByLabelText("Question"), { target: { value: "who do I ask?" } });
      await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Send" })));
      expect(askAction.mock.calls[0][0]).toMatchObject({ question: "who do I ask?", scopeDocumentId: "d1" });
      expect(askAction.mock.calls[0][0].conversationId).toBeNull();
      expect(within(screen.getByRole("log")).getByText("who do I ask?")).toBeInTheDocument();
      expect(screen.queryByText("first question")).toBeNull();
    });

    it("goes to the blank chat's own address from Search's New chat", async () => {
      renderApp({ start: "/chat/c1?evidence=cited&doc=d1" });
      await screen.findByRole("heading", { level: 2, name: "Handbook" });
      fireEvent.keyDown(document.body, { key: "k", ctrlKey: true });
      const search = await screen.findByRole("dialog", { name: "Search" });
      await act(async () => void fireEvent.click(await within(search).findByRole("option", { name: /New chat/ })));
      expect(screen.queryByText("first question")).toBeNull();
      expect(`${window.location.pathname}${window.location.search}`).toBe("/chat");
    });
  });

  describe("while a page is on its way", () => {
    const handbook = { id: "d1", title: "Handbook", version: "1.0", effectiveDate: "2026-02-01", reviewBy: null, ownerDepartment: "HR" };
    const rest = { fileName: "handbook.md", readers: { kind: "everyone" as const, names: [] }, hasOriginal: false };
    const sections = [{ heading: "Leave", text: "Ask your manager." }];
    let arrive: () => void;
    let arrives: Promise<void>;
    const holdPages = () => void (arrives = new Promise((resolve) => (arrive = resolve)));
    beforeEach(() => {
      holdPages();
      loadDocument.mockResolvedValue(actionSuccess({ ...handbook, ...rest, sections }));
    });
    afterEach(() => void loadDocument.mockResolvedValue(actionFailure(new AppError("NOT_FOUND", "x", false))));
    const land = () => act(async () => arrive());
    const thread = () => within(screen.getByRole("log"));
    const askNow = async (question: string) => {
      fireEvent.change(screen.getByLabelText("Question"), { target: { value: question } });
      await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Send" })));
    };
    const address = () => `${window.location.pathname}${window.location.search}`;
    const askAboutThis = async () => {
      fireEvent.click(await screen.findByRole("button", { name: "Expand" }));
      await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Ask about this" })));
    };

    it.each([
      ["New chat", "/chat/c1", () => open(/New chat/), undefined],
      ["Ask about this in a saved chat", "/chat/c1?evidence=cited&doc=d1", askAboutThis, "d1"],
      ["Ask about this in a blank chat", "/chat?doc=d1", askAboutThis, "d1"],
    ])("a question sent right after %s shows in the new chat, keeps its document and gets its own address", async (_name, start, leave, scope) => {
      const feeds = stubFeeds();
      const askAction = vi.fn<AskAction>(never);
      renderApp({ start, askAction, arrives: () => arrives });
      await leave();
      await askNow("asked early");
      expect(thread().getByText("asked early")).toBeInTheDocument();
      await land();
      expect(askAction).toHaveBeenCalledOnce();
      expect(askAction.mock.calls[0][0]).toMatchObject({ question: "asked early", conversationId: null });
      expect(askAction.mock.calls[0][0].scopeDocumentId).toBe(scope);
      await feeds.at(-1)!.send({ seq: 1, at: 1, kind: "started", conversationId: "c9" });
      expect(window.location.pathname).toBe("/chat/c9");
      expect(new URLSearchParams(window.location.search).has("scope")).toBe(false);
      expect(thread().getByText("asked early")).toBeInTheDocument();
      expect(screen.queryByText("first question")).toBeNull();
      expect(screen.getByLabelText("Question")).toHaveValue("");
    });

    it("a question sent early is unsent again when the person goes elsewhere first, or stops it", async () => {
      const askAction = vi.fn<AskAction>(never);
      const { navigate } = renderApp({ askAction, cancelAction: never, arrives: () => arrives });
      await open(/New chat/);
      await askNow("asked early");
      await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Stop" })));
      expect(screen.getByLabelText("Question")).toHaveValue("asked early");
      await askNow("asked again");
      await navigate("/library");
      await land();
      expect(screen.getByText("the library")).toBeInTheDocument();
      await open(/New chat/);
      expect(screen.getByLabelText("Question")).toHaveValue("asked again");
      expect(askAction).not.toHaveBeenCalled();
    });

    it.each([
      ["is asked with it once the page is here", false],
      ["comes back with it when the person goes elsewhere first", true],
    ])("a document picked for a question sent early %s", async (_what, leaves) => {
      const askAction = vi.fn<AskAction>(never);
      const { navigate } = renderApp({ askAction, arrives: () => arrives });
      const chip = () => screen.queryByRole("group", { name: "Asking about Handbook, for this question only" });
      writeDraft(NEW_CHAT, "", undefined, { id: "d1", title: "Handbook" });
      await open(/New chat/);
      expect(chip()).not.toBeNull();
      await askNow("asked early");
      expect(chip()).toBeNull();
      if (leaves) await navigate("/library");
      await land();
      if (leaves) {
        await open(/New chat/);
        expect(screen.getByLabelText("Question")).toHaveValue("asked early");
        expect(chip()).not.toBeNull();
        expect(askAction).not.toHaveBeenCalled();
      } else {
        expect(askAction).toHaveBeenCalledOnce();
        expect(askAction.mock.calls[0][0]).toMatchObject({ question: "asked early", scopeDocumentId: "d1" });
        expect(chip()).toBeNull();
      }
    });

    it("Ask about this takes the place of a document picked earlier in the blank chat, also for a question sent early", async () => {
      const askAction = vi.fn<AskAction>(never);
      const app = renderApp({ start: "/chat/c1", askAction, arrives: () => arrives });
      writeDraft(NEW_CHAT, "", undefined, { id: "d2", title: "Travel Policy" });
      await app.askAbout("d1");
      expect(screen.queryByRole("group", { name: /Travel Policy/ })).toBeNull();
      await askNow("asked early");
      await land();
      expect(askAction).toHaveBeenCalledOnce();
      expect(askAction.mock.calls[0][0]).toMatchObject({ question: "asked early", scopeDocumentId: "d1" });
    });

    type App = ReturnType<typeof renderApp>;
    /** From a blank page to a saved chat that lands, then Ask about this, a question and Back, before the next page. */
    const backToBlank = async (app: App) => {
      await open(/^Chat one/);
      await land();
      holdPages();
      await app.askAbout("d1");
      await askNow("asked early");
      await travel("back");
    };
    it.each<[string, string, (app: App) => Promise<void>, string]>([
      [
        "New chat after Ask about this",
        "/chat/c1",
        async (app) => {
          await app.askAbout("d1");
          await askNow("asked early");
          await open(/New chat/);
        },
        "/chat",
      ],
      [
        "Ask about this after New chat",
        "/chat/c1",
        async (app) => {
          await open(/New chat/);
          await askNow("asked early");
          await app.askAbout("d1");
        },
        "/chat?scope=d1",
      ],
      ["Back to a blank chat", "/chat", backToBlank, "/chat"],
      ["Back to View as", "/chat?viewAs=p1", backToBlank, "/chat?viewAs=p1"],
    ])("a question sent early goes back in the field, unsent, when another page lands: %s", async (_name, start, move, landed) => {
      const askAction = vi.fn<AskAction>(never);
      await move(renderApp({ start, askAction, arrives: () => arrives }));
      await land();
      const { pathname, search } = window.location;
      const params = new URLSearchParams(search);
      // The reader beside a scoped chat adds its own.
      for (const name of ["evidence", "doc"]) params.delete(name);
      expect(`${pathname}${params.size ? `?${params}` : ""}`).toBe(landed);
      expect(askAction).not.toHaveBeenCalled();
      expect(screen.getByLabelText("Question")).toHaveValue("asked early");
      expect(screen.queryByRole("log")).toBeNull();
    });

    it("New chat in View as says at once who asks", async () => {
      const askAction = vi.fn<AskAction>(never);
      renderApp({ start: "/chat?viewAs=p1", askAction, arrives: () => arrives });
      expect(screen.getByText(/^Viewing as/)).toBeInTheDocument();
      await open(/New chat/);
      expect(screen.queryByText(/^Viewing as/)).toBeNull();
      await askNow("asked early");
      expect(askAction).not.toHaveBeenCalled();
      await land();
      expect(askAction).toHaveBeenCalledOnce();
      expect(askAction.mock.calls[0][0]).toMatchObject({ question: "asked early" });
      expect(askAction.mock.calls[0][0].assumePrincipalId).toBeUndefined();
    });

    it("leaving View as for another page keeps its chat on screen until that page is here", async () => {
      const askAction = vi.fn<AskAction>(async () => actionFailure(new AppError("INTERNAL_ERROR", "x", true)));
      const app = renderApp({ start: "/chat?viewAs=p1", askAction, arrives: () => arrives });
      await app.askAbout("d1");
      await travel("back");
      await askNow("asked as someone else");
      await open("Library");
      expect(screen.getByText(/^Viewing as/)).toBeInTheDocument();
      expect(thread().getByText("asked as someone else")).toBeInTheDocument();
      await land();
      expect(screen.getByText("the library")).toBeInTheDocument();
    });

    it.each<[string, (app: App) => Promise<void>]>([
      [
        "another new chat lands",
        async (app) => {
          await app.askAbout("d1");
          await land();
        },
      ],
      ["it's stopped", () => act(async () => void fireEvent.click(screen.getByRole("button", { name: "Stop" })))],
      [
        "the Library lands",
        async (app) => {
          await app.navigate("/library");
          await land();
          await open(/New chat/);
        },
      ],
    ])("what's typed after a question sent early stays behind it in the field when %s", async (_name, move) => {
      const askAction = vi.fn<AskAction>(never);
      const app = renderApp({ askAction, cancelAction: never, arrives: () => arrives });
      await open(/New chat/);
      await askNow("asked early");
      fireEvent.change(screen.getByLabelText("Question"), { target: { value: "typed next" } });
      await move(app);
      expect(screen.getByLabelText("Question")).toHaveValue("asked early\ntyped next");
      expect(askAction).not.toHaveBeenCalled();
    });

    it("a new chat that gets its address then moves to it once the page is here, and keeps what the page opened", async () => {
      const feeds = stubFeeds();
      const { navigate } = renderApp({ start: "/chat", askAction: never, arrives: () => arrives });
      await askNow("a slow question");
      await navigate("/chat?doc=d1");
      await feeds[0].send({ seq: 1, at: 1, kind: "started", conversationId: "c9" });
      await land();
      expect(window.location.pathname).toBe("/chat/c9");
      expect(new URLSearchParams(window.location.search).get("doc")).toBe("d1");
      expect(await screen.findByRole("heading", { level: 2, name: "Handbook" })).toBeInTheDocument();
      expect(thread().getByText("a slow question")).toBeInTheDocument();
    });

    it("one document's link gives way to another's", async () => {
      const { navigate } = renderApp({ start: "/chat?doc=d1", arrives: () => arrives });
      await screen.findByRole("heading", { level: 2, name: "Handbook" });
      await navigate("/chat?doc=d2");
      await land();
      expect(new URLSearchParams(window.location.search).get("doc")).toBe("d2");
      expect(loadDocument).toHaveBeenLastCalledWith({ documentId: "d2" });
    });

    it("dropping the document doesn't cancel the page, nor take another document from it", async () => {
      const { navigate } = renderApp({ start: "/chat?scope=d1", arrives: () => arrives });
      await navigate("/chat?scope=d2");
      await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Ask about every document instead" })));
      await land();
      expect(new URLSearchParams(window.location.search).get("scope")).toBe("d2");
      expect(screen.getByRole("group", { name: /^Asking about/ })).toBeInTheDocument();
    });

    it("Exit from View as doesn't cancel the page", async () => {
      const { navigate } = renderApp({ start: "/chat?viewAs=p1", arrives: () => arrives });
      await navigate("/library");
      await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Exit" })));
      await land();
      expect(address()).toBe("/library");
      expect(screen.getByText("the library")).toBeInTheDocument();
    });

    it("Settings opens over the page once it's here", async () => {
      setViewport(1400);
      renderApp({ arrives: () => arrives });
      await open("Library");
      pickInAccountMenu("Settings");
      await land();
      expect(address()).toBe("/library?settings=1");
      expect(screen.getByText("the library")).toBeInTheDocument();
    });
  });

  describe("an unsent question", () => {
    const field = () => screen.getByLabelText("Question");
    const type = (value: string) => fireEvent.change(field(), { target: { value } });

    it("is kept for each chat and the blank one, across chats and pages", async () => {
      renderApp({ start: "/chat" });
      type("for a new chat");
      await open("Chat one");
      expect(field()).toHaveValue("");
      type("for chat one");
      await open("Chat two");
      expect(field()).toHaveValue("");
      await open("Library");
      await open("Chat one");
      expect(field()).toHaveValue("for chat one");
      // Back to the blank chat, not New chat.
      await act(async () => testRouter.push("/chat"));
      expect(field()).toHaveValue("for a new chat");
    });

    it("goes once it's sent", async () => {
      renderApp();
      type("send this");
      await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Send" })));
      await open("Library");
      await open("Chat one");
      expect(field()).toHaveValue("");
    });

    const byRail = () => open(/New chat/);
    const byShortcut = () => act(async () => void fireEvent.keyDown(document.body, { key: "n", ctrlKey: true }));
    const bySearch = async () => {
      await act(async () => void fireEvent.keyDown(document.body, { key: "k", ctrlKey: true }));
      const row = await screen.findByRole("option", { name: /^New chat/ });
      await act(async () => void fireEvent.click(row));
    };

    it.each([
      ["the rail", byRail],
      ["the shortcut", byShortcut],
      ["Search", bySearch],
    ])("New chat from %s brings back the blank chat's, and empties it when already there", async (_from, newChat) => {
      renderApp({ start: "/chat" });
      type("half a thought");
      await open("Chat one");
      await newChat();
      expect(field()).toHaveValue("half a thought");
      await open("Library");
      await newChat();
      expect(field()).toHaveValue("half a thought");
      await newChat();
      expect(field()).toHaveValue("");
      await open("Library");
      await newChat();
      expect(field()).toHaveValue("");
    });

    it("comes back after View as, which never showed it", async () => {
      renderApp({ start: "/chat" });
      type("my own question");
      await act(async () => testRouter.push("/chat?viewAs=p1"));
      await byRail();
      expect(field()).toHaveValue("my own question");
    });

    it("stays when the open chat is deleted, and a starter question replaces it", async () => {
      renderApp({ start: "/chat" });
      type("half a thought");
      await open("Chat one");
      pickInChatMenu("Chat one", "Delete");
      await act(async () => {});
      expect(field()).toHaveValue("half a thought");
      fireEvent.click(screen.getByRole("button", { name: /How long are system logs kept\?/ }));
      expect(field()).toHaveValue(STARTER.question);
      await open("Library");
      await byRail();
      expect(field()).toHaveValue(STARTER.question);
    });

    it("is neither shown nor kept in View as", async () => {
      renderApp({ start: "/chat" });
      type("my own question");
      await act(async () => testRouter.push("/chat?viewAs=p1"));
      expect(field()).toHaveValue("");
      type("asked as someone else");
      await open("Library");
      await act(async () => testRouter.push("/chat"));
      expect(field()).toHaveValue("my own question");
    });
  });

  it("New chat blanks an open chat at once, before its page arrives", async () => {
    renderApp({ blankPage: never() });
    await open(/New chat/);
    expect(screen.queryByText("first question")).toBeNull();
    expect(screen.getByRole("heading", { name: "Ask about Brightwell" })).toBeInTheDocument();
  });

  it("the mic is off from New chat until its page is here, so no dictation is lost with the composer", async () => {
    vi.stubGlobal("AudioWorkletNode", class {});
    vi.stubGlobal("Worker", class {});
    for (const [name, value] of Object.entries({
      mediaDevices: { getUserMedia: never },
      storage: { getDirectory: async () => Promise.reject(new DOMException("x", "NotFoundError")) },
      locks: {},
    }))
      Object.defineProperty(navigator, name, { configurable: true, value });
    let arrive = () => {};
    const arrives = new Promise<void>((resolve) => (arrive = resolve));
    renderApp({ dictation: true, arrives: () => arrives });
    const mic = () => screen.getByRole("button", { name: "Dictate" });
    expect(mic()).toBeEnabled();
    await open(/New chat/);
    expect(mic()).toBeDisabled();
    await act(async () => arrive());
    expect(mic()).toBeEnabled();
  });

  it("View as is never remembered", async () => {
    renderApp({ start: "/chat/c1?viewAs=p1" });
    await act(async () => {});
    expect(recallChat("c1")).toBeNull();
  });

  it("the titles kept for dictation go when View as starts and when it ends", async () => {
    const fetchTitles = vi.fn(async () => Response.json({ documents: [{ id: "d1", title: "Travel Policy" }] }));
    vi.stubGlobal("fetch", fetchTitles);
    renderApp({ start: "/chat" });
    await loadTitles();
    expect(knownTitles()).toEqual(["Travel Policy"]);
    await act(async () => testRouter.push("/chat?viewAs=p1"));
    expect(knownTitles()).toEqual([]);
    await loadTitles();
    await act(async () => testRouter.push("/chat"));
    expect(knownTitles()).toEqual([]);
    vi.unstubAllGlobals();
  });
});
