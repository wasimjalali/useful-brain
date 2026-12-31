import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ pathname: "/chat" }));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(window.location.search),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useParams: () => ({}),
}));

import { AppShell } from "@/components/shell/app-shell";
import { admin, clearViewport, member } from "@/components/shell/test-support";
import type { ChatFile, ChatFileAnswer } from "@/lib/contracts/chat-files";
import { CHAT_FILE_GONE_MESSAGE } from "@/lib/contracts/chat-files";
import { forgetTitles } from "@/lib/dictation/title-list";
import { chatFileMessage } from "@/lib/ingest/chat-file-rules";
import { actionFailure, actionSuccess, AppError } from "@/lib/rag/app-errors";
import type { GroundedAnswerResponse } from "@/lib/rag/grounded-answer";
import { emptyEmbeddingStorageStatus } from "@/lib/rag/storage-records";
import { SAMPLE_WORKSPACE_BRANDING } from "@/lib/workspace-branding";

import { resetAnswering } from "./answering-store";
import { loadChatFiles } from "./chat-file-link";
import { ChatSession } from "./chat-view";
import { NEW_CHAT, writeDraft } from "./drafts";
// Loaded on a press. Compiled here, so a busy machine doesn't spend a test's waits on them.
import "./document-picker";
import "./files/attach-menu";
import { warmLateParts } from "./late-parts";
import type { ChatTurnState } from "./turn-model";
import type { AskAction } from "./use-chat-turn";

let chats = 0;
let CHAT: string;
let requests: string[];
/** The chat's file in Brain. */
let inBrain: ChatFile | null;
let read: () => Response | Promise<Response>;
/** Brain can't say whether the chat has a file. */
let unchecked: boolean;

const ready = (over: Partial<ChatFile> = {}): ChatFile => ({
  id: "cf-1", conversationId: CHAT, name: "contract.pdf", size: 5, state: "ready", failure: null, addedAt: 1, expiresAt: 2, ...over,
});
const answered = (over: Partial<GroundedAnswerResponse> = {}): GroundedAnswerResponse => ({
  question: "q",
  answer: "Gifts over $75 aren't allowed [1].",
  answerModel: "model",
  structuredAnswer: { answerType: "grounded", paragraphs: [{ text: "Gifts over $75 aren't allowed [1].", citations: ["[1]"] }] },
  retrieval: {
    embeddingModel: "embed",
    embeddingDimensions: 1024,
    results: [Object.assign({ documentTitle: "Gift Policy" }, {
      rank: 1, score: 0.9, chunkId: "c1", source: "gift.md", section: "Rules", text: "Gifts over $75 aren't allowed.", tokenEstimate: 9,
      citationLabel: "[1]", documentId: "bw_gift", keywordScore: 1, vectorScore: 1, rerankScore: 1,
    })],
  },
  conversationId: CHAT,
  assistantMessageId: "msg-1",
  corpusGenerationId: "g-1",
  ...over,
});
const storedTurn = (over: Partial<ChatTurnState> = {}): ChatTurnState => ({
  id: "msg-1", question: "Does this fit?", answer: answered(), error: null, answerType: "grounded", latencyMs: 1, passagesRetrieved: 1,
  feedback: null, documentRequested: false, ...over,
});
const quoted: ChatFileAnswer = { state: "quoted", name: "contract.pdf", quotes: ["A hamper worth $240."] };
const fileGone = () => actionFailure(new AppError("FILE_GONE", CHAT_FILE_GONE_MESSAGE, false));

function chat({ on = true, turns, ask = vi.fn<AskAction>(async () => actionSuccess(answered())), identity = member }: {
  on?: boolean; turns?: ChatTurnState[]; ask?: ReturnType<typeof vi.fn<AskAction>>; identity?: typeof member;
} = {}) {
  render(
    <AppShell
      canInvite={false}
      connectedApps={null}
      chatFiles={on}
      embeddingStorageStatus={emptyEmbeddingStorageStatus}
      identity={identity}
      initialConversations={[]}
      retrievalMode="keyword"
      retrievalReady
      workspace={SAMPLE_WORKSPACE_BRANDING}
    >
      <ChatSession askAction={ask} initialConversation={turns ? { id: CHAT, title: "Saved chat", turns } : null} />
    </AppShell>,
  );
  return ask;
}

const field = () => screen.getByLabelText<HTMLTextAreaElement>("Question");
const type = (text: string) => fireEvent.change(field(), { target: { value: text } });
const sendButton = () => screen.getByRole("button", { name: "Send" });
const pdf = (name = "contract.pdf") => new File(["hello"], name);
const paste = (files: File[], text = "") => fireEvent.paste(field(), { clipboardData: { files, getData: () => text } });
const chip = (words: string) => screen.findByRole("group", { name: `Your file in this chat: ${words}` });
/** Presses Attach a file, and gives what answers the computer's own window. */
async function openPicker() {
  const opened = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementationOnce(() => {});
  fireEvent.click(screen.getByRole("button", { name: "Add a file or a document" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: /^Attach a file/ }));
  const input = opened.mock.contexts.at(-1) as HTMLInputElement;
  return (file: File) => {
    Object.defineProperty(input, "files", { value: [file] });
    act(() => void input.dispatchEvent(new Event("change")));
  };
}
/** Answers the window that picks a file. */
function pickFile(file: File) {
  vi.spyOn(HTMLInputElement.prototype, "click").mockImplementationOnce(function (this: HTMLInputElement) {
    Object.defineProperty(this, "files", { value: [file] });
    this.dispatchEvent(new Event("change"));
  });
}
const aboutFiles = () => requests.filter((request) => request.includes("/api/chat-files"));
const loaded = () => act(async () => void (await loadChatFiles()));

beforeAll(async () => {
  await warmLateParts();
});
beforeEach(() => {
  CHAT = `conversation-${++chats}`;
  nav.pathname = "/chat";
  clearViewport();
  window.history.replaceState(null, "", "/chat");
  requests = [];
  inBrain = null;
  unchecked = false;
  read = () => Response.json((inBrain = ready()));
  vi.stubGlobal("EventSource", undefined);
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    requests.push(`${method} ${url}`);
    if (url === "/api/library/titles") return Response.json({ documents: [{ id: "bw_gift", title: "Gift Policy" }] });
    if (!url.startsWith("/api/chat-files")) return new Response(null, { status: 404 });
    if (url.includes("?")) return unchecked ? new Response(null, { status: 503 }) : Response.json({ file: inBrain });
    if (method === "POST") return Response.json(ready({ state: "waiting" }));
    if (method === "PUT") return read();
    if (method === "DELETE") {
      inBrain = null;
      return Response.json({ ok: true });
    }
    return inBrain ? Response.json(inBrain) : new Response(null, { status: 404 });
  });
});
afterEach(async () => {
  cleanup();
  (await loadChatFiles()).forget(NEW_CHAT);
  writeDraft(NEW_CHAT, "");
  resetAnswering();
  forgetTitles();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("while files in chats are off", () => {
  it.each([
    ["off", { on: false }, ""],
    ["on, in View as", { on: true, identity: admin }, "?viewAs=maya"],
  ])("%s: nothing is asked about files, and a pasted or dropped file is left to the browser", async (_, options, search) => {
    window.history.replaceState(null, "", `/chat${search}`);
    chat({ ...options, turns: [storedTurn({ file: quoted })] });
    await loaded();
    fireEvent.focus(window);
    expect(paste([pdf()])).toBe(true);
    expect(fireEvent.drop(field(), { dataTransfer: { types: ["Files"], files: [pdf()] } })).toBe(true);
    expect(aboutFiles()).toEqual([]);
    expect(screen.queryByRole("button", { name: "Add a file or a document" })).toBeNull();
    expect(document.querySelector("[data-chat-file]")).toBeNull();
    type("And now?");
    expect(sendButton()).toBeEnabled();
  });

  it("the plus opens the document list in one press", async () => {
    chat({ on: false });
    const plus = screen.getByRole("button", { name: "Ask about a document" });
    expect(plus).toHaveAttribute("aria-haspopup", "dialog");
    fireEvent.click(plus);
    expect(await screen.findByRole("dialog", { name: "Ask about a document" })).toBeInTheDocument();
    expect(screen.queryByRole("menu")).toBeNull();
  });
});

describe("adding a file", () => {
  it("the plus opens a menu of two: a file for the chat, or a document for the question", async () => {
    chat();
    await loaded();
    const plus = screen.getByRole("button", { name: "Add a file or a document" });
    fireEvent.click(plus);
    const items = await screen.findAllByRole("menuitem");
    expect(items.map((item) => item.textContent)).toEqual([
      "Attach a fileFor this whole chat. PDF, Word or a picture, up to 10 MB.",
      "Ask about a documentFor the next question only.",
    ]);
    pickFile(pdf());
    fireEvent.click(items[0]);
    await chip("contract.pdf, for this whole chat");

    fireEvent.click(plus);
    fireEvent.click(await screen.findByRole("menuitem", { name: /^Ask about a document/ }));
    fireEvent.click(await screen.findByRole("option", { name: "Gift Policy" }));
    // Both at once, and each says how long it counts.
    expect(screen.getByRole("group", { name: "Asking about Gift Policy, for this question only" })).toBeInTheDocument();
    await chip("contract.pdf, for this whole chat");
  });

  it("Send waits while it's read and says why, and then every question carries it", async () => {
    let done!: () => void;
    read = () => new Promise((resolve) => (done = () => resolve(Response.json((inBrain = ready())))));
    const ask = chat();
    await loaded();
    type("Does this fit?");
    expect(paste([pdf()])).toBe(false);
    await chip("contract.pdf, reading");
    expect(sendButton()).toBeDisabled();
    expect(screen.getAllByText("Send waits until your file is read.")).toHaveLength(2);
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(ask).not.toHaveBeenCalled();
    await waitFor(() => expect(done).toBeDefined());
    await act(async () => done());
    await chip("contract.pdf, for this whole chat");
    expect(screen.getByText(/beside what company documents say.*Pictures next to its text aren't read/)).toBeInTheDocument();

    fireEvent.click(sendButton());
    await waitFor(() => expect(ask).toHaveBeenCalledOnce());
    expect(ask.mock.calls[0][0]).toMatchObject({ question: "Does this fit?", conversationId: null, chatFileId: "cf-1" });
    await screen.findByRole("button", { name: "Copy" });
    // It stays, in fewer words.
    await chip("contract.pdf, for this whole chat");
    expect(screen.queryByText(/Pictures next to its text/)).toBeNull();
    type("And the limit?");
    fireEvent.click(sendButton());
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(2));
    expect(ask.mock.calls[1][0]).toMatchObject({ conversationId: CHAT, chatFileId: "cf-1" });
  });

  it("puts the caret back in the field after a pick", async () => {
    chat();
    await loaded();
    const pick = await openPicker();
    // The menu gives it back to its button.
    await waitFor(() => expect(screen.getByRole("button", { name: "Add a file or a document" })).toHaveFocus());
    pick(pdf());
    await chip("contract.pdf, for this whole chat");
    expect(field()).toHaveFocus();
  });

  it("while a new chat's first question runs, it's for the chat that makes, however late it's picked", async () => {
    for (const late of [false, true]) {
      requests = [];
      let answer!: () => void;
      const ask = vi.fn<AskAction>(() => new Promise((resolve) => (answer = () => resolve(actionSuccess(answered())))));
      chat({ ask });
      await loaded();
      type("Does this fit?");
      fireEvent.click(sendButton());
      await waitFor(() => expect(ask).toHaveBeenCalledOnce());
      const pick = await openPicker();
      if (!late) {
        pick(pdf());
        await chip("contract.pdf, waiting");
        expect(aboutFiles()).toEqual([]);
      }
      await act(async () => answer());
      if (late) pick(pdf());
      await chip("contract.pdf, for this whole chat");
      expect(aboutFiles().filter((request) => !request.startsWith("GET"))).toEqual(["POST /api/chat-files", "PUT /api/chat-files/cf-1/content"]);
      expect((await loadChatFiles()).read(NEW_CHAT)).toBeNull();
      cleanup();
      CHAT = `${CHAT}-late`;
      inBrain = null;
    }
  });

  it("leaving a new chat before it has its id leaves the file to that chat, not to the next one", async () => {
    for (const started of [true, false]) {
      requests = [];
      let answer!: () => void;
      const ask = vi.fn<AskAction>(
        () => new Promise((resolve) => (answer = () => resolve(started ? actionSuccess(answered()) : actionFailure(new AppError("INTERNAL_ERROR", "x", true))))),
      );
      chat({ ask });
      await loaded();
      type("Does this fit?");
      fireEvent.click(sendButton());
      await waitFor(() => expect(ask).toHaveBeenCalledOnce());
      paste([pdf()]);
      await chip("contract.pdf, waiting");
      fireEvent.click(screen.getByRole("link", { name: /New chat/ }));
      await waitFor(() => expect(document.querySelector("[data-chat-file]")).toBeNull());
      await act(async () => answer());
      const store = await loadChatFiles();
      if (started) await waitFor(() => expect(store.read(CHAT)).toMatchObject({ state: "ready", name: "contract.pdf" }));
      else expect(await screen.findByText(/^contract\.pdf wasn't added/)).toBeInTheDocument();
      expect(aboutFiles()).toEqual(started ? ["POST /api/chat-files", "PUT /api/chat-files/cf-1/content"] : []);
      expect(document.querySelector("[data-chat-file]")).toBeNull();
      cleanup();
      CHAT = `${CHAT}-none`;
      inBrain = null;
    }
  });

  it("New chat takes the blank chat's file with it", async () => {
    chat();
    await loaded();
    paste([pdf()]);
    await chip("contract.pdf, for this whole chat");
    fireEvent.click(screen.getByRole("link", { name: /New chat/ }));
    await waitFor(() => expect(document.querySelector("[data-chat-file]")).toBeNull());
    expect(aboutFiles()).toContain("DELETE /api/chat-files/cf-1");
  });

  it("a file dropped beside the chat goes nowhere, and never opens in place of the app", async () => {
    chat();
    await loaded();
    const over = { dataTransfer: { types: ["Files"], files: [pdf()], dropEffect: "copy" } };
    expect(fireEvent.dragOver(document.body, over)).toBe(false);
    expect(over.dataTransfer.dropEffect).toBe("none");
    expect(fireEvent.drop(document.body, over)).toBe(false);
    expect(aboutFiles()).toEqual([]);
    expect(fireEvent.drop(document.body, { dataTransfer: { types: ["text/plain"], files: [] } })).toBe(true);
  });

  it("a dropped file is taken, and the page says where it goes while it's held", async () => {
    chat();
    await loaded();
    const over = { dataTransfer: { types: ["Files"], files: [pdf()] } };
    expect(fireEvent.dragOver(field(), over)).toBe(false);
    expect(screen.getByText("Drop it to add it to this chat")).toBeInTheDocument();
    expect(fireEvent.drop(field(), over)).toBe(false);
    expect(screen.queryByText("Drop it to add it to this chat")).toBeNull();
    await chip("contract.pdf, for this whole chat");
    // Text dragged onto the field is the field's own.
    expect(fireEvent.dragOver(field(), { dataTransfer: { types: ["text/plain"], files: [] } })).toBe(true);
  });

  it.each([
    ["words with a picture of themselves, as Office copies them", "Rule 4\t$75", 0],
    ["a file copied on the computer, with its name", "image.png", 1],
    ["a screenshot", "", 1],
  ])("pasting %s", async (_, text, files) => {
    chat();
    await loaded();
    paste([pdf("image.png")], text);
    await act(async () => {});
    expect(aboutFiles().filter((request) => request.startsWith("POST"))).toHaveLength(files);
  });

  it("one that can't be read says why, and questions go without it", async () => {
    read = () => Response.json({ code: "FILE_REFUSED", reason: "NO_TEXT", message: chatFileMessage("NO_TEXT") }, { status: 422 });
    const ask = chat();
    await loaded();
    paste([pdf()]);
    await chip("contract.pdf, couldn't be read");
    expect(screen.getByRole("alert")).toHaveTextContent(chatFileMessage("NO_TEXT"));
    type("Does this fit?");
    fireEvent.click(sendButton());
    await waitFor(() => expect(ask).toHaveBeenCalledOnce());
    expect(ask.mock.calls[0][0]).not.toHaveProperty("chatFileId");
  });
});

describe("a chat that has a file", () => {
  it("finds it after a reload, and Send waits until that's known", async () => {
    inBrain = ready();
    const ask = chat({ turns: [storedTurn({ file: quoted })] });
    type("And now?");
    expect(sendButton()).toBeDisabled();
    await chip("contract.pdf, for this whole chat");
    expect(aboutFiles()).toEqual([`GET /api/chat-files?conversationId=${CHAT}`]);
    fireEvent.click(sendButton());
    await waitFor(() => expect(ask).toHaveBeenCalledOnce());
    expect(ask.mock.calls[0][0]).toMatchObject({ chatFileId: "cf-1" });
  });

  it("offers to replace it, and what answers quoted from it goes with it", async () => {
    inBrain = ready();
    chat({ turns: [storedTurn({ file: quoted })] });
    await chip("contract.pdf, for this whole chat");
    expect(screen.getByText("A hamper worth $240.")).toBeInTheDocument();
    paste([pdf("offer.pdf")]);
    const offer = screen.getByRole("group", { name: "Replace the file" });
    expect(offer).toHaveTextContent("There's one file per chat. Replace contract.pdf with offer.pdf? What answers quoted from it goes too.");
    read = () => Response.json((inBrain = ready({ id: "cf-2", name: "offer.pdf" })));
    await act(async () => void fireEvent.click(within(offer).getByRole("button", { name: "Replace file" })));
    await chip("offer.pdf, for this whole chat");
    expect(screen.queryByText("A hamper worth $240.")).toBeNull();
    expect(screen.getByText(/also used a file of yours/)).toBeInTheDocument();
  });

  it("looks again when the window gets focus: another tab may have changed it", async () => {
    chat({ turns: [storedTurn()] });
    await loaded();
    await waitFor(() => expect(aboutFiles()).toHaveLength(1));
    expect(document.querySelector("[data-chat-file]")).toBeNull();
    inBrain = ready();
    fireEvent.focus(window);
    await chip("contract.pdf, for this whole chat");
  });

  it("when it can't be checked, Check again looks once more", async () => {
    inBrain = ready();
    unchecked = true;
    chat({ turns: [storedTurn()] });
    const again = await screen.findByRole("button", { name: "Check again" });
    unchecked = false;
    fireEvent.click(again);
    await chip("contract.pdf, for this whole chat");
    expect(field()).toHaveFocus();
  });

  it("a wrong file put away after a failed check leaves the chat's own quotes and the warning", async () => {
    inBrain = ready();
    unchecked = true;
    chat({ turns: [storedTurn({ file: quoted })] });
    const warning = /^Couldn't check whether this chat has a file/;
    await screen.findByText(warning);
    paste([pdf("payroll.xlsx")]);
    await chip("payroll.xlsx, not added");
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Remove payroll.xlsx" })));
    expect(screen.getByText("A hamper worth $240.")).toBeInTheDocument();
    expect(screen.getByText(warning)).toBeInTheDocument();
    unchecked = false;
    fireEvent.click(screen.getByRole("button", { name: "Check again" }));
    await chip("contract.pdf, for this whole chat");
    expect(screen.queryByText(warning)).toBeNull();
  });

  it.each([
    ["Replace file", "is pressed"],
    ["Remove contract.pdf", "is pressed while a second file is offered"],
  ])("Enter sends nothing while the first file makes way: %s %s", async (button) => {
    inBrain = ready();
    const ask = chat({ turns: [storedTurn()] });
    await chip("contract.pdf, for this whole chat");
    type("And now?");
    paste([pdf("offer.pdf")]);
    const original = fetch;
    let gone!: () => void;
    vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
      if (init.method === "DELETE") await new Promise<void>((resolve) => (gone = resolve));
      return original(url, init);
    });
    fireEvent.click(screen.getByRole("button", { name: button }));
    await chip("contract.pdf, removing");
    expect(field()).toHaveFocus();
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(sendButton()).toBeDisabled();
    expect(ask).not.toHaveBeenCalled();
    read = () => Response.json((inBrain = ready({ id: "cf-2", name: "offer.pdf" })));
    await act(async () => gone());
    await chip("offer.pdf, for this whole chat");
    fireEvent.click(sendButton());
    await waitFor(() => expect(ask).toHaveBeenCalledOnce());
    expect(ask.mock.calls[0][0]).toMatchObject({ chatFileId: "cf-2" });
  });

  it("Keep this one, Dismiss and Try again leave the caret in the field", async () => {
    inBrain = ready();
    chat({ turns: [storedTurn()] });
    await chip("contract.pdf, for this whole chat");
    const press = (name: string) => {
      const button = screen.getByRole("button", { name });
      button.focus();
      fireEvent.click(button);
      expect(field()).toHaveFocus();
    };
    paste([pdf("offer.pdf")]);
    press("Keep this one");
    paste([pdf("payroll.xlsx")]);
    expect(screen.getByRole("alert")).toHaveTextContent(/^payroll\.xlsx wasn't added\. This file type/);
    press("Dismiss");
    press("Remove contract.pdf");
    await waitFor(() => expect(document.querySelector("[data-chat-file]")).toBeNull());
    read = () => Response.json({ code: "FILE_REFUSED", reason: "READ_FAILED", message: chatFileMessage("READ_FAILED") }, { status: 422 });
    paste([pdf()]);
    await chip("contract.pdf, couldn't be read");
    press("Try again");
    await chip("contract.pdf, couldn't be read");
  });

  it("removing it lets the next question go without it", async () => {
    inBrain = ready();
    const ask = chat({ turns: [storedTurn()] });
    await chip("contract.pdf, for this whole chat");
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Remove contract.pdf" })));
    await waitFor(() => expect(document.querySelector("[data-chat-file]")).toBeNull());
    type("And now?");
    fireEvent.click(sendButton());
    await waitFor(() => expect(ask).toHaveBeenCalledOnce());
    expect(ask.mock.calls[0][0]).not.toHaveProperty("chatFileId");
  });

  it("Retry on an answer keeps the saved question's file, and names none itself", async () => {
    inBrain = ready();
    const ask = chat({ turns: [storedTurn({ file: quoted })] });
    await chip("contract.pdf, for this whole chat");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(ask).toHaveBeenCalledOnce());
    expect(ask.mock.calls[0][0]).toMatchObject({ repeatOfMessageId: "msg-1" });
    expect(ask.mock.calls[0][0]).not.toHaveProperty("chatFileId");
  });

  it("an edited question repeats the saved one only with the file that one had", async () => {
    const refusal = (over: Partial<ChatTurnState>) =>
      storedTurn({ answer: answered({ structuredAnswer: { answerType: "insufficient_evidence", paragraphs: [{ text: "No.", citations: [] }] } }), ...over });
    const edited = async (ask: ReturnType<typeof chat>, change?: () => Promise<void>) => {
      fireEvent.click(screen.getByRole("button", { name: "Edit question" }));
      await change?.();
      fireEvent.click(sendButton());
      await waitFor(() => expect(ask).toHaveBeenCalledOnce());
      return ask.mock.calls[0][0];
    };
    inBrain = ready();
    // Asked without the file that shows now.
    let ask = chat({ turns: [refusal({})] });
    await chip("contract.pdf, for this whole chat");
    expect(await edited(ask)).toMatchObject({ repeatOfMessageId: undefined, chatFileId: "cf-1" });
    cleanup();

    CHAT = `${CHAT}-b`;
    inBrain = ready();
    ask = chat({ turns: [refusal({ file: { state: "nothing", name: "contract.pdf" } })] });
    await chip("contract.pdf, for this whole chat");
    expect(await edited(ask)).toMatchObject({ repeatOfMessageId: "msg-1" });
    cleanup();

    // The file changes while the question stands in the field.
    CHAT = `${CHAT}-c`;
    inBrain = ready();
    ask = chat({ turns: [refusal({ file: { state: "nothing", name: "contract.pdf" } })] });
    await chip("contract.pdf, for this whole chat");
    const sent = await edited(ask, async () => {
      await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Remove contract.pdf" })));
    });
    expect(sent.repeatOfMessageId).toBeUndefined();
    expect(sent).not.toHaveProperty("chatFileId");
  });
});

describe("a file that has something the company's documents don't", () => {
  const stores = "I can't find any information about this in the document you asked about.";
  const says = "I couldn't find this in the document you asked about, so I won't guess.";
  const nothing = (scope: Partial<ChatTurnState> = {}) =>
    storedTurn({
      file: quoted,
      answer: answered({
        answer: stores,
        structuredAnswer: { answerType: "insufficient_evidence", paragraphs: [{ text: stores, citations: [] }] },
        retrieval: { embeddingModel: "embed", embeddingDimensions: 1024, results: [] },
      }),
      ...scope,
    });

  it("names the document, also in Copy, and Edit question can ask every document with the file", async () => {
    inBrain = ready();
    const writeText = vi.fn(async () => {});
    Object.assign(navigator, { clipboard: { writeText } });
    const ask = chat({ turns: [nothing({ scopeDocumentId: "bw_travel", scopeTitle: "Travel Rules" })] });
    await chip("contract.pdf, for this whole chat");
    expect(screen.getByText("Searched Travel Rules")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith(`Your file (contract.pdf)\n"A hamper worth $240."\n\nCompany documents\n\n${says}\n\nSearched Travel Rules`),
    );

    fireEvent.click(screen.getByRole("button", { name: "Edit question" }));
    expect(field()).toHaveValue("Does this fit?");
    fireEvent.click(await screen.findByRole("button", { name: "Ask about every document instead" }));
    fireEvent.click(sendButton());
    await waitFor(() => expect(ask).toHaveBeenCalledOnce());
    expect(ask.mock.calls[0][0]).toMatchObject({ question: "Does this fit?", chatFileId: "cf-1", repeatOfMessageId: undefined });
    expect(ask.mock.calls[0][0]).not.toHaveProperty("scopeDocumentId");
  });

  it("names none the person can't read any more, and gives a refusal's help under the file's words", async () => {
    inBrain = ready();
    const closestDocuments = [{ documentId: "bw_gift", title: "Gift Policy", section: "Rules" }];
    chat({ turns: [nothing({ scopeHidden: "lost" }), nothing({ id: "msg-2", closestDocuments }), storedTurn({ id: "msg-3", file: quoted, scopeDocumentId: "bw_gift" })] });
    await chip("contract.pdf, for this whole chat");
    expect(screen.getAllByText(/^Searched /).map((line) => line.textContent)).toEqual(["Searched this document", expect.stringMatching(/^Searched \d+ documents?$/)]);
    expect(screen.getAllByRole("region", { name: "Your file" })).toHaveLength(3);
    expect(within(screen.getByRole("list", { name: "Closest documents" })).getByRole("button", { name: /Gift Policy/ })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Request a missing document" })).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: "Copy" })).toHaveLength(3);
  });
});

describe("a question whose file is gone", () => {
  /** An answered question asked again, whose file ran out. */
  async function goneChat() {
    const ask = vi.fn<AskAction>(async () => actionSuccess(answered({ assistantMessageId: "msg-2" })));
    ask.mockImplementationOnce(async () => fileGone());
    chat({ turns: [storedTurn({ file: { state: "deleted" } })], ask });
    await waitFor(() => expect(aboutFiles()).toHaveLength(1));
    await waitFor(() => expect(screen.getByRole("button", { name: "Retry" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByText(CHAT_FILE_GONE_MESSAGE);
    return ask;
  }
  const fresh = { question: "Does this fit?", conversationId: expect.any(String), requestId: expect.any(String), repeatOfMessageId: undefined };

  it("looks again whether the chat has a file, and one it has can be asked with", async () => {
    const ask = await goneChat();
    await waitFor(() => expect(aboutFiles()).toHaveLength(2));
    inBrain = ready();
    fireEvent.focus(window);
    fireEvent.click(await screen.findByRole("button", { name: "Ask with this chat's file" }));
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(2));
    expect(ask.mock.calls[1][0]).toEqual({ ...fresh, chatFileId: "cf-1" });
  });

  it.each([
    ["right.pdf", "There's one file per chat. Replace wrong.pdf with right.pdf?"],
    ["payroll.xlsx", "payroll.xlsx wasn't added."],
  ])("Add it again never sends the question with another file than the one picked (%s)", async (picked, says) => {
    const ask = await goneChat();
    let done!: () => void;
    read = () => new Promise((resolve) => (done = () => resolve(Response.json((inBrain = ready({ name: "wrong.pdf" }))))));
    paste([pdf("wrong.pdf")]);
    await waitFor(() => expect(done).toBeDefined());
    pickFile(pdf(picked));
    fireEvent.click(screen.getByRole("button", { name: "Add it again" }));
    expect(await screen.findByText(says, { exact: false })).toBeInTheDocument();
    await act(async () => done());
    await chip("wrong.pdf, for this whole chat");
    await act(async () => {});
    expect(ask).toHaveBeenCalledOnce();
  });

  it("nor with one another tab added first", async () => {
    const ask = await goneChat();
    const original = fetch;
    vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
      if (init.method !== "POST") return original(url, init);
      inBrain = ready({ id: "cf-9", name: "theirs.pdf" });
      return Response.json({ code: "FILE_REFUSED", reason: "CHAT_HAS_FILE", message: chatFileMessage("CHAT_HAS_FILE") }, { status: 409 });
    });
    pickFile(pdf("right.pdf"));
    fireEvent.click(screen.getByRole("button", { name: "Add it again" }));
    await chip("theirs.pdf, for this whole chat");
    await act(async () => {});
    expect(ask).toHaveBeenCalledOnce();
  });

  it("Ask without it sends a new question", async () => {
    const ask = await goneChat();
    fireEvent.click(screen.getByRole("button", { name: "Ask without it" }));
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(2));
    expect(ask.mock.calls[1][0]).toEqual(fresh);
  });

  it("Add it again sends a new question once the file is read, and not when it can't be", async () => {
    const ask = await goneChat();
    read = () => Response.json({ code: "FILE_REFUSED", reason: "NO_TEXT", message: "No text." }, { status: 422 });
    pickFile(pdf());
    fireEvent.click(screen.getByRole("button", { name: "Add it again" }));
    await chip("contract.pdf, couldn't be read");
    expect(ask).toHaveBeenCalledOnce();

    let done!: () => void;
    read = () => new Promise((resolve) => (done = () => resolve(Response.json((inBrain = ready())))));
    pickFile(pdf());
    fireEvent.click(screen.getByRole("button", { name: "Add it again" }));
    expect(await screen.findByText("Your question goes out again once the file is read.")).toBeInTheDocument();
    await waitFor(() => expect(done).toBeDefined());
    await act(async () => done());
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(2));
    expect(ask.mock.calls[1][0]).toEqual({ ...fresh, chatFileId: "cf-1" });
    expect(screen.queryByText(CHAT_FILE_GONE_MESSAGE)).toBeNull();
  });

  const goneCard = (over: Partial<ChatTurnState> = {}) =>
    storedTurn({ id: "msg-0", answer: null, answerType: null, error: "x", errorCode: "FILE_GONE", errorRetryable: false, ...over });
  const asksAgain = /^(?:Retry|Ask without it|Add it again|Ask every document)$/;

  it.each<[string, Partial<ChatTurnState>, Partial<ChatTurnState>, boolean]>([
    ["without its file", {}, {}, false],
    ["of every document", { scopeDocumentId: "bw_gift" }, {}, false],
    ["of the same document", { scopeDocumentId: "bw_gift" }, { scopeDocumentId: "bw_gift" }, false],
    ["after another failure", { errorCode: "PROVIDER_TEMPORARY", errorRetryable: true }, {}, false],
    ["of another document, which is another question", {}, { scopeDocumentId: "bw_travel" }, true],
    ["about a document that can't be named now, which may be another", { scopeHidden: "lost" }, { scopeHidden: "lost" }, true],
    ["in other words", {}, { question: "Does it fit?" }, true],
  ])("after a reload, one asked again %s", async (_how, failed, later, offers) => {
    chat({ turns: [goneCard(failed), storedTurn(later)] });
    await loaded();
    // The answer below has a Retry of its own.
    expect(screen.queryAllByRole("button", { name: asksAgain }).length > 1).toBe(offers);
    expect(screen.queryAllByText("This question didn't get an answer. You asked it again below.")).toHaveLength(offers ? 0 : 1);
  });

  it("never drops its document unsaid when it's asked without the file", async () => {
    const ask = chat({ turns: [goneCard({ scopeHidden: "lost" })] });
    await loaded();
    fireEvent.click(await screen.findByRole("button", { name: "Ask without it" }));
    expect(await screen.findByText("You can't ask about that document any more.")).toBeInTheDocument();
    expect(ask).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Ask every document" }));
    await waitFor(() => expect(ask).toHaveBeenCalledOnce());
  });
});
