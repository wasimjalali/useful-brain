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
import { DEFAULT_WORKSPACE_BRANDING } from "@/lib/workspace-branding";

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
      chatFiles={on}
      embeddingStorageStatus={emptyEmbeddingStorageStatus}
      identity={identity}
      initialConversations={[]}
      retrievalMode="keyword"
      retrievalReady
      workspace={DEFAULT_WORKSPACE_BRANDING}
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
  read = () => Response.json((inBrain = ready()));
  vi.stubGlobal("EventSource", undefined);
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    requests.push(`${method} ${url}`);
    if (url === "/api/library/titles") return Response.json({ documents: [{ id: "bw_gift", title: "Gift Policy" }] });
    if (!url.startsWith("/api/chat-files")) return new Response(null, { status: 404 });
    if (url.includes("?")) return Response.json({ file: inBrain });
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
});
