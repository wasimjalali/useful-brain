// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SearchResponse } from "@/lib/contracts/library";

const navigate = vi.fn();
const newChat = vi.fn();
const openSettings = vi.fn();
const setChoice = vi.fn();
const shell = vi.hoisted(() => ({ isAdmin: false }));
const DAY = 86_400_000;
const conversations = [
  { id: "c1", title: "Leave", createdAt: 0, updatedAt: Date.now() - 2 * DAY },
  { id: "c2", title: "Refund window", createdAt: 0, updatedAt: Date.now() - 1 * DAY },
  { id: "c3", title: "Laptop order", createdAt: 0, updatedAt: Date.now() - 3 * DAY },
  { id: "c4", title: "Leave carryover", createdAt: 0, updatedAt: Date.now() - 9 * DAY },
];
vi.mock("@/lib/theme", () => ({ useTheme: () => ({ choice: "light", resolved: "light", setChoice }) }));
vi.mock("@/components/shell/shell-context", () => ({
  useShell: () => ({ navigate, newChat, openSettings, conversations, identity: { isAdmin: shell.isAdmin } }),
}));

import { WorkspaceBrandingProvider } from "@/components/shell/workspace-branding";
import { SAMPLE_WORKSPACE_BRANDING } from "@/lib/workspace-branding";
import { chatHits, groupChatsByTitle, SearchHost } from "./search-host";

const result: SearchResponse = {
  chats: [{ id: "c9", title: "Leave question", titleMatches: [[0, 5]], snippet: { text: "When can I take leave?", matches: [[16, 21]] } }],
  documents: [
    {
      id: "d1",
      title: "Leave Policy",
      department: "hr",
      titleMatches: [[0, 5]],
      section: "Eligibility",
      snippet: { text: "Leave starts after six months.", matches: [[0, 5]] },
      passage: { text: "Leave starts after six months. Ask your manager first.", matches: [[0, 5]] },
    },
  ],
};

const fullLoad = vi.hoisted(() => vi.fn());
vi.mock("@/lib/full-load", () => ({ fullLoad }));

let fetchMock: ReturnType<typeof vi.fn>;
const answer = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));

beforeEach(() => {
  vi.useFakeTimers();
  shell.isAdmin = false;
  fetchMock = vi.fn(() => answer(result));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  navigate.mockReset();
  newChat.mockReset();
  openSettings.mockReset();
  setChoice.mockReset();
});

function type(value: string) {
  const input = screen.getByRole("combobox");
  fireEvent.change(input, { target: { value } });
  return input;
}
async function settle(ms = 200) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}
const queries = () => fetchMock.mock.calls.map(([url]) => new URL(String(url), "http://web.test").searchParams.get("q"));
const options = () => screen.queryAllByRole("option").map((option) => option.textContent ?? "");

describe("SearchHost before typing", () => {
  it("lists the actions, the pages a member can open and the three newest chats", () => {
    render(<SearchHost onClose={vi.fn()} />);
    expect(screen.getByRole("group", { name: "Actions" })).toHaveTextContent(/New chat.*Settings.*Switch to dark theme/);
    expect(screen.getByRole("group", { name: "Pages" }).textContent).toBe("Library");
    const recent = screen.getByRole("group", { name: "Recent chats" });
    expect([...recent.querySelectorAll('[role="option"]')].map((row) => row.textContent)).toEqual([
      expect.stringContaining("Refund window"),
      expect.stringContaining("Leave"),
      expect.stringContaining("Laptop order"),
    ]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("adds the admin pages for an admin", () => {
    shell.isAdmin = true;
    render(
      <WorkspaceBrandingProvider value={SAMPLE_WORKSPACE_BRANDING}>
        <SearchHost onClose={vi.fn()} />
      </WorkspaceBrandingProvider>,
    );
    expect(screen.getByRole("group", { name: "Pages" }).textContent).toBe(
      "LibraryOverviewTo fixSourcesPeopleEvalsActivity",
    );
  });

  it("lists every chat on the Chats tab, newest first", () => {
    render(<SearchHost onClose={vi.fn()} />);
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Tab" });
    expect(options().map((text) => text.split(/\d|Today/)[0])).toEqual([
      "Refund window",
      "Leave",
      "Laptop order",
      "Leave carryover",
    ]);
  });
});

describe("SearchHost actions and pages", () => {
  it("finds a page by another word for it, and only an admin's pages for an admin", async () => {
    render(<SearchHost onClose={vi.fn()} />);
    type("upload");
    expect(screen.queryByRole("option", { name: "Sources" })).toBeNull();
    cleanup();
    shell.isAdmin = true;
    const onClose = vi.fn();
    render(<SearchHost onClose={onClose} />);
    type("upload");
    fireEvent.click(screen.getByRole("option", { name: "Sources" }));
    expect(onClose).toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith("/admin/sources");
  });

  it("runs New chat, Settings and the theme switch", () => {
    render(<SearchHost onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("option", { name: /New chat/ }));
    expect(newChat).toHaveBeenCalledWith({ chosen: true, pushUrl: false });
    expect(navigate).toHaveBeenCalledWith("/chat");
    fireEvent.click(screen.getByRole("option", { name: "Settings" }));
    expect(openSettings).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("option", { name: "Switch to dark theme" }));
    expect(setChoice).toHaveBeenCalledWith("dark");
  });
});

describe("SearchHost searching", () => {
  it("opens on Documents, already searching for a question, cut to the longest query search takes", async () => {
    render(<SearchHost documentsFor={`When is leave paid? ${"x".repeat(250)}`} onClose={vi.fn()} />);
    expect(screen.getByRole("tab", { name: "Documents" })).toHaveAttribute("aria-selected", "true");
    await settle();
    expect(queries()).toEqual([`When is leave paid? ${"x".repeat(180)}`]);
    expect(options()).toHaveLength(1);
  });

  it("previews each document's whole passage as the arrows move, without asking the server again", async () => {
    const second = {
      ...result.documents[0],
      id: "d2",
      title: "Carryover Policy",
      passage: { text: "Leave carries over until March. Payroll applies it.", matches: [[0, 5]] },
    };
    fetchMock.mockImplementation(() => answer({ chats: [], documents: [result.documents[0], second] }));
    render(<SearchHost onClose={vi.fn()} />);
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Tab" });
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Tab" });
    type("leave");
    await settle();
    const preview = () => screen.getByRole("region", { name: "Preview" });
    expect(preview()).toHaveTextContent("Ask your manager first.");
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "ArrowDown" });
    expect(preview()).toHaveTextContent("Payroll applies it.");
    expect(preview()).not.toHaveTextContent("Ask your manager first.");
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("filters chat titles on the first keystroke without calling the server under 2 characters", async () => {
    render(<SearchHost onClose={vi.fn()} />);
    type("l");
    await settle(500);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(options().some((text) => text.startsWith("Leave"))).toBe(true);
    expect(options().some((text) => text.startsWith("Laptop order"))).toBe(true);
    expect(options().some((text) => text.startsWith("Refund window"))).toBe(false);
  });

  it("debounces by 200ms, sends only the last query and aborts the one it replaces", async () => {
    let firstSignal: AbortSignal | undefined;
    fetchMock.mockImplementationOnce((_url: string, init: RequestInit) => {
      firstSignal = init.signal ?? undefined;
      return new Promise(() => undefined);
    });
    render(<SearchHost onClose={vi.fn()} />);
    type("le");
    await settle(150);
    type("lea");
    await settle(150);
    expect(fetchMock).not.toHaveBeenCalled();
    await settle(60);
    expect(queries()).toEqual(["lea"]);
    type("leav");
    expect(firstSignal?.aborted).toBe(true);
    await settle();
    expect(queries()).toEqual(["lea", "leav"]);
    expect(screen.getByRole("option", { name: /Leave Policy/ })).toHaveTextContent("HR");
    expect(screen.getByRole("option", { name: /Leave Policy/ })).toHaveTextContent("Eligibility · Leave starts");
  });

  it("shows local title matches first, then merges the server's hits without repeating a chat", async () => {
    fetchMock.mockImplementation(() =>
      answer({ ...result, chats: [{ id: "c4", title: "Leave carryover", titleMatches: [[0, 5]], snippet: null }, ...result.chats] }),
    );
    render(<SearchHost onClose={vi.fn()} />);
    type("leave");
    // Before the server answers: the shell's own chats whose titles match, and no Searching.
    expect(options().map((text) => text.split(/\d|Today/)[0])).toEqual(["Leave", "Leave carryover"]);
    expect(screen.queryByText("Searching")).toBeNull();
    await settle();
    expect(options().filter((text) => text.startsWith("Leave carryover"))).toHaveLength(1);
    expect(options().map((text) => text.split(/\d|Today|When/)[0])).toEqual([
      "Leave PolicyEligibility · Leave starts after six months.HR",
      "Leave carryover",
      "Leave question",
      "Leave",
    ]);
  });

  it("keeps the last results on screen while the next query loads, and says Searching only before any", async () => {
    let release: (value: Response) => void = () => undefined;
    fetchMock.mockImplementationOnce(() => new Promise<Response>((resolve) => (release = resolve)));
    render(<SearchHost onClose={vi.fn()} />);
    type("qz");
    await settle();
    expect(screen.getByText("Searching")).toBeTruthy();
    await act(async () => release(new Response(JSON.stringify(result))));
    expect(screen.getByRole("option", { name: /Leave Policy/ })).toBeTruthy();

    fetchMock.mockImplementationOnce(() => new Promise(() => undefined));
    type("qzx");
    await settle();
    expect(screen.getByRole("option", { name: /Leave Policy/ })).toBeTruthy();
    expect(screen.queryByText("Searching")).toBeNull();
  });

  it("never shows an answer that came back after its query was replaced", async () => {
    let release: (value: Response) => void = () => undefined;
    fetchMock.mockImplementationOnce(() => new Promise<Response>((resolve) => (release = resolve)));
    fetchMock.mockImplementationOnce(() => answer({ chats: [], documents: [] }));
    render(<SearchHost onClose={vi.fn()} />);
    type("qa");
    await settle();
    type("qab");
    await settle();
    await act(async () => release(new Response(JSON.stringify(result))));
    expect(screen.queryByText("Leave Policy", { exact: false })).toBeNull();
    expect(screen.getByText("No results for “qab”")).toBeTruthy();
  });

  it("searches the exact words when asked, until the query changes", async () => {
    fetchMock.mockImplementation((url: string) =>
      answer(url.includes("exact=1") ? { chats: [], documents: [] } : { ...result, correctedQuery: "parental leave" }),
    );
    render(<SearchHost onClose={vi.fn()} />);
    type("parentel leave");
    await settle();
    expect(screen.getByText("Showing results for", { exact: false })).toHaveTextContent("parental leave");
    fireEvent.click(screen.getByRole("button", { name: "Search exact words" }));
    await settle();
    expect(fetchMock.mock.calls.at(-1)![0]).toBe("/api/search?q=parentel%20leave&exact=1");
    expect(screen.getByText("No results for “parentel leave”")).toBeInTheDocument();
    type("parentel leave pay");
    await settle();
    expect(fetchMock.mock.calls.at(-1)![0]).toBe("/api/search?q=parentel%20leave%20pay");
  });

  it("searches the offered words when chosen, and drops an offer once the query changes", async () => {
    fetchMock.mockImplementation((url: string) =>
      answer(url.includes("parentel") ? { ...result, suggestedQuery: "parental leave" } : result),
    );
    render(<SearchHost onClose={vi.fn()} />);
    type("parentel leave");
    await settle();
    expect(screen.getByRole("option", { name: /Leave Policy/ })).toBeInTheDocument();
    // An offer for older words would drop what was typed since.
    type("parentel leave p");
    expect(screen.queryByText("Did you mean", { exact: false })).toBeNull();
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "parental leave" }));
    expect(screen.getByRole("combobox")).toHaveValue("parental leave");
    await settle();
    expect(fetchMock.mock.calls.at(-1)![0]).toBe("/api/search?q=parental%20leave");
    expect(screen.queryByText("Did you mean", { exact: false })).toBeNull();
  });

  it("takes an offer once while Shift+Enter is held, without opening a result", async () => {
    fetchMock.mockImplementation(() => answer({ ...result, suggestedQuery: "parental leave" }));
    const onClose = vi.fn();
    render(<SearchHost onClose={onClose} />);
    const input = type("parentel leave");
    await settle();
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    expect(input).toHaveValue("parental leave");
    expect(fireEvent.keyDown(input, { key: "Enter", shiftKey: true, repeat: true })).toBe(false);
    expect(navigate).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("asks for the exact words when they name a page or an action, so a correction never outranks it", async () => {
    render(<SearchHost onClose={vi.fn()} />);
    type("settings");
    await settle();
    expect(fetchMock.mock.calls.at(-1)![0]).toBe("/api/search?q=settings&exact=1");
  });

  it("Enter opens a document in the reader, then a chat; Cmd+Enter asks about a document", async () => {
    const onClose = vi.fn();
    render(<SearchHost onClose={onClose} />);
    const input = type("question");
    await settle();
    fireEvent.keyDown(input, { key: "Enter" });
    // The reader opens at the section the match is in.
    expect(navigate).toHaveBeenLastCalledWith("/chat?doc=d1&section=Eligibility");
    expect(onClose).toHaveBeenCalled();
    expect(newChat).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(navigate).toHaveBeenLastCalledWith("/chat/c9");
    fireEvent.keyDown(input, { key: "ArrowUp" });
    fireEvent.keyDown(input, { key: "Enter", metaKey: true });
    expect(navigate).toHaveBeenLastCalledWith("/chat?scope=d1");
    // A fresh chat, so the scope applies to the first turn, and navigate follows, so no extra /chat history entry.
    expect(newChat).toHaveBeenCalledWith({ pushUrl: false });
    expect(newChat.mock.invocationCallOrder[0]).toBeLessThan(navigate.mock.invocationCallOrder.at(-1)!);
  });

  it("lets documents that arrive after a local chat title match take the highlight, so Enter opens the first one", async () => {
    render(<SearchHost onClose={vi.fn()} />);
    const input = type("leave");
    // The chat titles match on the first keystroke, before the server has answered.
    expect(options()[0]).toContain("Leave");
    await settle();
    expect(screen.getAllByRole("option")[0]).toHaveTextContent("Leave Policy");
    expect(screen.getAllByRole("option")[0]).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(navigate).toHaveBeenLastCalledWith("/chat?doc=d1&section=Eligibility");
  });

  it("doesn't count the pointer over a group heading as choosing the highlighted chat", async () => {
    render(<SearchHost onClose={vi.fn()} />);
    type("leave");
    fireEvent.pointerMove(document.querySelector("[cmdk-group-heading]")!);
    await settle();
    expect(screen.getAllByRole("option")[0]).toHaveTextContent("Leave Policy");
    expect(screen.getAllByRole("option")[0]).toHaveAttribute("aria-selected", "true");
  });

  it("shows a failed search as an alert, not as no results", async () => {
    fetchMock.mockImplementation(() => answer({ code: "INTERNAL_ERROR" }, 500));
    render(<SearchHost onClose={vi.fn()} />);
    type("qzq");
    await settle();
    expect(screen.getByRole("alert")).toHaveTextContent("Search is unavailable right now.");
    expect(screen.queryByText(/No results/)).toBeNull();
  });

  it("asks to sign in again when the session has ended", async () => {
    fetchMock.mockImplementation(() => answer({ code: "AUTH_REQUIRED" }, 401));
    render(<SearchHost onClose={vi.fn()} />);
    type("qzq");
    await settle();
    expect(screen.getByRole("alert")).toHaveTextContent("Your session has ended. Sign in again to search.");
    // Tab moves the tabs, so Enter takes the button when there's no row for it.
    window.history.replaceState(null, "", "/library");
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" });
    expect(fullLoad.mock.calls).toEqual([["/login?next=%2Flibrary"], ["/login?next=%2Flibrary"]]);
  });

  it("drops the typo line and its Shift+Enter hint while a search shows an error", async () => {
    fetchMock.mockImplementation(() => answer({ ...result, correctedQuery: "leave" }));
    render(<SearchHost onClose={vi.fn()} />);
    type("leav");
    await settle();
    expect(screen.getByRole("button", { name: "Search exact words" })).toBeInTheDocument();
    fetchMock.mockImplementation(() => answer({ code: "INTERNAL_ERROR" }, 500));
    type("leav qzq");
    await settle();
    expect(screen.getByRole("alert")).toHaveTextContent("Search is unavailable right now.");
    expect(screen.queryByRole("button", { name: "Search exact words" })).toBeNull();
  });

  it("searches again on Retry after a failed search", async () => {
    fetchMock.mockImplementation(() => answer({ code: "INTERNAL_ERROR" }, 500));
    render(<SearchHost onClose={vi.fn()} />);
    type("qzq");
    await settle();
    fetchMock.mockImplementation(() => answer(result));
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("closes on Escape", () => {
    const onClose = vi.fn();
    render(<SearchHost onClose={onClose} />);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });
});

describe("chatHits", () => {
  const list = [
    { id: "a", title: "Parental leave", updatedAt: 1 },
    { id: "b", title: "Leave carryover", updatedAt: 3 },
    { id: "c", title: "Laptop", updatedAt: 2 },
  ];

  it("lists every chat newest first before typing", () => {
    expect(chatHits(list, [], " ").map((hit) => hit.id)).toEqual(["b", "c", "a"]);
  });

  it("puts the server's hits first, then titles holding every word in any order, once each", () => {
    const server = [{ id: "a", title: "Parental leave", titleMatches: [], snippet: null }];
    expect(chatHits(list, server, "LEAVE").map((hit) => hit.id)).toEqual(["a", "b"]);
    expect(chatHits(list, [], "leave parental").map((hit) => hit.id)).toEqual(["a"]);
    expect(chatHits(list, [], "carry lea")[0].titleMatches).toEqual([[0, 3], [6, 11]]);
  });
});

describe("groupChatsByTitle", () => {
  const hit = (id: string, title: string) => ({ id, title, titleMatches: [] as [number, number][], snippet: null });
  const now = 10 * DAY;

  it("merges normalized titles, targets the most recently updated chat and counts them", () => {
    const rows = groupChatsByTitle(
      [hit("a", "Refund?"), hit("b", " refund?  "), hit("c", "REFUND?"), hit("d", "Other")],
      new Map([["a", 1], ["b", 9 * DAY], ["c", 5], ["d", 2]]),
      now,
    );
    expect(rows.map((r) => r.id)).toEqual(["b", "d"]);
    expect(rows[0].count).toBe(3);
    expect(rows[1].count).toBeUndefined();
  });

  it("keeps the snippet of the chat the row opens", () => {
    const withSnippet = { ...hit("a", "Same"), snippet: { text: "old", matches: [] } };
    const rows = groupChatsByTitle([withSnippet, hit("b", "same")], new Map([["a", 1], ["b", 2]]), now);
    expect(rows[0]).toMatchObject({ id: "b", snippet: null });
    expect(groupChatsByTitle([withSnippet], new Map(), now)[0].snippet).toEqual({ text: "old", matches: [] });
  });

  it("leaves distinct titles untouched and in order", () => {
    const rows = groupChatsByTitle([hit("a", "One"), hit("b", "Two")], new Map(), now);
    expect(rows.map((r) => r.id)).toEqual(["a", "b"]);
    expect(rows.every((r) => r.count === undefined)).toBe(true);
  });

  it("opens a chat that got its answer over a newer refused one with the same title", () => {
    const rows = groupChatsByTitle(
      [hit("answered", "Same"), { ...hit("refused", "same"), refused: true }],
      new Map([["answered", 1], ["refused", 2]]),
      now,
    );
    expect(rows.map((row) => row.id)).toEqual(["answered"]);
  });

  it("opens the answered chat when a newer refused one the server dropped comes back as a title match", () => {
    const hits = chatHits(
      [
        { id: "answered", title: "Leave", updatedAt: 1 },
        { id: "refused", title: "Leave", updatedAt: 2 },
      ],
      [{ id: "answered", title: "Leave", titleMatches: [], snippet: null }],
      "leave",
    );
    const rows = groupChatsByTitle(hits, new Map([["answered", 1], ["refused", 2]]), now);
    expect(rows.map((row) => row.id)).toEqual(["answered"]);
  });

  it("keeps the server's first hit when its timestamp is missing from a stale cache", () => {
    const rows = groupChatsByTitle([hit("new", "Same"), hit("old", "same")], new Map([["old", 1]]), now);
    expect(rows.map((r) => r.id)).toEqual(["new"]);
    expect(rows[0].count).toBe(2);
  });
});
