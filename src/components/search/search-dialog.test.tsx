// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { LibraryIcon, SettingsIcon, SquarePenIcon } from "@/components/icons";

import { SearchDialog } from "./search-dialog";

afterEach(cleanup);

const chats = [
  {
    id: "c1",
    title: "Parental leave question",
    titleMatches: [[0, 8]] as [number, number][],
    dateLabel: "2d",
    snippet: { text: "How long is parental leave?", matches: [[12, 20]] as [number, number][] },
  },
];
const documents = [
  {
    id: "d1",
    title: "Parental Leave Policy",
    titleMatches: [[0, 8]] as [number, number][],
    department: "HR",
    section: "Eligibility",
    snippet: { text: "Employees may take parental leave after six months.", matches: [[19, 27]] as [number, number][] },
    passage: {
      text: "Employees may take parental leave after six months.\n\n| Leave | Weeks |\n| --- | --- |\n| Parental | 16 |\n\nAsk your manager first.",
      matches: [[19, 27], [87, 95]] as [number, number][],
    },
  },
  { id: "d2", title: "Leave and Time Off", titleMatches: [], department: "HR", section: null, snippet: null, passage: null },
];
const actions = [{ id: "settings", label: "Settings", description: "Theme, account and workspace.", icon: SettingsIcon }];
const pages = [{ id: "library", label: "Library", description: "Browse every document you can read.", href: "/library", icon: LibraryIcon }];

function setup(over: Partial<React.ComponentProps<typeof SearchDialog>> = {}) {
  const props: React.ComponentProps<typeof SearchDialog> = {
    query: "parental",
    tab: "all",
    actions: [],
    pages: [],
    chats,
    documents,
    loading: false,
    onRetry: vi.fn(),
    onQueryChange: vi.fn(),
    onTabChange: vi.fn(),
    onRunAction: vi.fn(),
    onOpenPage: vi.fn(),
    onOpenChat: vi.fn(),
    onOpenDocument: vi.fn(),
    onAskDocument: vi.fn(),
    onClose: vi.fn(),
    ...over,
  };
  const view = render(<SearchDialog {...props} />);
  return { ...props, rerender: (next: Partial<typeof props>) => view.rerender(<SearchDialog {...props} {...next} />) };
}

const marked = (element: HTMLElement) => [...element.querySelectorAll("mark")].map((mark) => mark.textContent);

describe("SearchDialog", () => {
  it("is a combobox over a listbox with groups, a footer count and marked matches", () => {
    setup();
    const input = screen.getByRole("combobox");
    expect(screen.getByRole("listbox")).toBeTruthy();
    expect(screen.getAllByRole("option").length).toBe(3);
    // The input names the active row, the preselected first one included, so a screen reader hears it.
    expect(screen.getAllByRole("option")[0]).toHaveAttribute("aria-selected", "true");
    expect(input).toHaveAttribute("aria-activedescendant", screen.getAllByRole("option")[0].id);
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input.getAttribute("aria-activedescendant")).toBe(screen.getAllByRole("option")[1].id);
    expect(screen.getByText("3 results")).toBeTruthy();
    expect(marked(screen.getAllByRole("option")[0])).toEqual(["Parental", "parental"]);
  });

  it("stops the field at the longest query search accepts, so a long paste never gets a 400", () => {
    setup();
    expect(screen.getByRole("combobox")).toHaveAttribute("maxLength", "200");
  });

  it("shows a document's section and its snippet with the words marked, never as markup", () => {
    setup({
      documents: [{ ...documents[0], snippet: { text: "<b>parental</b> leave", matches: [[3, 11]] } }],
    });
    const row = screen.getByRole("option", { name: /Parental Leave Policy/ });
    expect(row).toHaveTextContent("Eligibility · <b>parental</b> leave");
    expect(row.querySelector("b")).toBeNull();
    expect(marked(row)).toEqual(["Parental", "parental"]);
  });

  it("shows a chat's matching message under its title", () => {
    setup();
    const row = screen.getByRole("option", { name: /Parental leave question/ });
    expect(row).toHaveTextContent("How long is parental leave?");
  });

  it("moves with arrows, clamps at the ends and opens with Enter", () => {
    const p = setup();
    const input = screen.getByRole("combobox");
    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(screen.getAllByRole("option")[0].getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(p.onOpenDocument).toHaveBeenCalledWith("d1", "Eligibility");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(screen.getAllByRole("option")[2].getAttribute("aria-selected")).toBe("true");
  });

  it("opens a chat on Enter at the first row when no document matched", () => {
    const p = setup({ documents: [] });
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" });
    expect(p.onOpenChat).toHaveBeenCalledWith("c1");
  });

  it("asks about a document with Cmd+Enter and does nothing on a chat row", () => {
    const p = setup();
    const input = screen.getByRole("combobox");
    fireEvent.keyDown(input, { key: "Enter", ctrlKey: true });
    expect(p.onAskDocument).toHaveBeenCalledWith("d1");
    // The chat row, under the two documents.
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter", metaKey: true });
    expect(p.onAskDocument).toHaveBeenCalledTimes(1);
    expect(p.onOpenChat).not.toHaveBeenCalled();
  });

  it("leaves Enter to an IME composition", () => {
    const p = setup();
    const input = screen.getByRole("combobox");
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    fireEvent.keyDown(input, { key: "Tab", keyCode: 229 });
    expect(p.onOpenChat).not.toHaveBeenCalled();
    expect(p.onTabChange).not.toHaveBeenCalled();
  });

  it("previews the active row beside the list: a document's section and passage, opened there or asked about", () => {
    const p = setup();
    const input = screen.getByRole("combobox");
    // The first row is a document: its matched section.
    let preview = screen.getByRole("region", { name: "Preview" });
    expect(within(preview).getByRole("heading", { name: "Eligibility" })).toBeInTheDocument();
    expect(preview).toHaveTextContent("Parental Leave Policy");
    // The whole passage, not the row's one line: its table as a table, its last words, and every match marked.
    expect(within(preview).getByRole("table")).toBeInTheDocument();
    expect(preview).toHaveTextContent("Ask your manager first.");
    expect(marked(preview)).toEqual(["parental", "Parental"]);
    fireEvent.click(within(preview).getByRole("button", { name: "Open at this section" }));
    expect(p.onOpenDocument).toHaveBeenCalledWith("d1", "Eligibility");
    fireEvent.click(within(preview).getByRole("button", { name: /^Ask about this/ }));
    expect(p.onAskDocument).toHaveBeenCalledWith("d1");

    // A match before the first heading opens the document at its top.
    fireEvent.keyDown(input, { key: "ArrowDown" });
    preview = screen.getByRole("region", { name: "Preview" });
    // Its name shows once, as the heading, under the kind.
    expect(preview).toHaveTextContent(/^Document/);
    expect(within(preview).getAllByText(documents[1].title)).toHaveLength(1);
    fireEvent.click(within(preview).getByRole("button", { name: "Open document" }));
    expect(p.onOpenDocument).toHaveBeenLastCalledWith("d2", null);

    // Under the documents, a chat: its matching message.
    fireEvent.keyDown(input, { key: "ArrowDown" });
    preview = screen.getByRole("region", { name: "Preview" });
    expect(preview).toHaveTextContent("Chat · 2d");
    expect(within(preview).getByRole("heading", { name: "Parental leave question" })).toBeInTheDocument();
    fireEvent.click(within(preview).getByRole("button", { name: "Open chat" }));
    expect(p.onOpenChat).toHaveBeenCalledWith("c1");
  });

  it("scrolls the preview to a first match that is far down the passage, and back to the top for the next row", () => {
    const at = (top: number) => ({ top, bottom: top + 20, left: 0, right: 0, width: 0, height: 20, x: 0, y: top, toJSON: () => "" });
    const rects = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        return at(this.tagName === "MARK" ? 700 : 100);
      });
    const height = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(420);
    try {
      setup({ chats: [], documents });
      const pane = screen.getByRole("region", { name: "Preview" });
      // The mark is 600 px down a 420 px pane, and lands a third of the way down it.
      expect(pane.scrollTop).toBe(460);
      fireEvent.keyDown(screen.getByRole("combobox"), { key: "ArrowDown" });
      expect(pane.scrollTop).toBe(0);
    } finally {
      rects.mockRestore();
      height.mockRestore();
    }
  });

  it("keeps a row active when new results replace the active one: the first row, its preview, Enter opens it", () => {
    const p = setup();
    const input = screen.getByRole("combobox");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(screen.getAllByRole("option")[1]).toHaveAttribute("aria-selected", "true");
    const laptop = {
      id: "d3",
      title: "Laptop and Device Standards",
      titleMatches: [] as [number, number][],
      department: "IT",
      section: "Device Classes",
      snippet: { text: "Replacement cycle: Every 3 years", matches: [[0, 11]] as [number, number][] },
      passage: { text: "Replacement cycle: Every 3 years", matches: [[0, 11]] as [number, number][] },
    };
    // The field changes first, with the last results still on screen, then the new results arrive. cmdk alone loses
    // the active row here: it checks only the last row it drops.
    p.rerender({ query: "loaner replacement cycle" });
    p.rerender({ query: "loaner replacement cycle", chats: [], documents: [laptop] });
    expect(screen.getByRole("option", { name: /Laptop and Device Standards/ })).toHaveAttribute("aria-selected", "true");
    expect(input).toHaveAttribute("aria-activedescendant", screen.getAllByRole("option")[0].id);
    expect(within(screen.getByRole("region", { name: "Preview" })).getByRole("heading", { name: "Device Classes" })).toBeInTheDocument();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(p.onOpenDocument).toHaveBeenCalledWith("d3", "Device Classes");
  });

  it("doesn't bring back a row that left the list when later results include it again", () => {
    const p = setup();
    const input = screen.getByRole("combobox");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(screen.getAllByRole("option")[2]).toHaveAttribute("aria-selected", "true");
    // The active row leaves the list, so the first row takes over; when it comes back, the first row stays.
    p.rerender({ chats: [] });
    expect(screen.getAllByRole("option")[0]).toHaveAttribute("aria-selected", "true");
    p.rerender({});
    expect(screen.getAllByRole("option")[0]).toHaveAttribute("aria-selected", "true");
    expect(screen.getAllByRole("option")[2]).toHaveAttribute("aria-selected", "false");
  });

  it("leaves Enter on a focused preview button to that button, not the active row", () => {
    const p = setup();
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "ArrowDown" });
    const preview = screen.getByRole("region", { name: "Preview" });
    const ask = within(preview).getByRole("button", { name: /^Ask about this/ });
    ask.focus();
    fireEvent.keyDown(ask, { key: "Enter" });
    expect(p.onOpenDocument).not.toHaveBeenCalled();
    expect(p.onAskDocument).not.toHaveBeenCalled();
  });

  it("previews a page or an action with what it's for", () => {
    const p = setup({ query: "", actions, pages, chats: [], documents: [] });
    let preview = screen.getByRole("region", { name: "Preview" });
    expect(preview).toHaveTextContent("ActionSettingsTheme, account and workspace.");
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "ArrowDown" });
    preview = screen.getByRole("region", { name: "Preview" });
    expect(preview).toHaveTextContent("PageLibraryBrowse every document you can read.");
    fireEvent.click(within(preview).getByRole("button", { name: "Go to Library" }));
    expect(p.onOpenPage).toHaveBeenCalledWith("/library");
  });

  it("shows shortcuts as separate caps for this platform, kept out of names and announced as key shortcuts", () => {
    const newChat = { id: "new-chat", label: "New chat", description: "Start a fresh question.", icon: SquarePenIcon, shortcut: "N" };
    setup({ query: "", actions: [newChat], pages: [], chats: [], documents: [] });
    const option = screen.getByRole("option", { name: "New chat" });
    expect(option).toHaveAttribute("aria-keyshortcuts", "Control+N");
    expect(Array.from(option.querySelectorAll("kbd[data-slot=kbd]")).map((k) => k.textContent)).toEqual(["Ctrl", "N"]);
    cleanup();
    setup();
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "ArrowDown" });
    const ask = within(screen.getByRole("region", { name: "Preview" })).getByRole("button", { name: "Ask about this" });
    expect(Array.from(ask.querySelectorAll("kbd[data-slot=kbd]")).map((k) => k.textContent)).toEqual(["Ctrl", "↵"]);
  });

  it("runs an action and opens a page", () => {
    const p = setup({ query: "", actions, pages, chats: [], documents: [] });
    expect(screen.getByRole("group", { name: "Actions" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("option", { name: "Settings" }));
    expect(p.onRunAction).toHaveBeenCalledWith("settings");
    fireEvent.click(screen.getByRole("option", { name: "Library" }));
    expect(p.onOpenPage).toHaveBeenCalledWith("/library");
  });

  it("moves between tabs with Tab and Shift+Tab, keeps focus in the field and says the tab", () => {
    const p = setup();
    const input = screen.getByRole("combobox");
    input.focus();
    const tab = fireEvent.keyDown(input, { key: "Tab" });
    expect(tab).toBe(false);
    expect(p.onTabChange).toHaveBeenLastCalledWith("chats");
    fireEvent.keyDown(input, { key: "Tab", shiftKey: true });
    expect(p.onTabChange).toHaveBeenLastCalledWith("pages");
    expect(input).toHaveFocus();
    p.rerender({ tab: "documents" });
    expect(screen.getByRole("tab", { name: "Documents" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("Documents tab")).toHaveAttribute("role", "status");
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
      expect.stringContaining("Parental Leave Policy"),
      expect.stringContaining("Leave and Time Off"),
    ]);
    // A new tab starts on its first row.
    expect(screen.getAllByRole("option")[0]).toHaveAttribute("aria-selected", "true");
    fireEvent.click(screen.getByRole("tab", { name: "Pages" }));
    expect(p.onTabChange).toHaveBeenLastCalledWith("pages");
  });

  it("says what each tab lacks", () => {
    const cases = [
      { tab: "all", query: "zebra", text: "No results for “zebra”" },
      { tab: "chats", query: "zebra", text: "No chats match “zebra”" },
      { tab: "documents", query: "zebra", text: "No documents match “zebra”" },
      { tab: "pages", query: "zebra", text: "No pages match “zebra”" },
      { tab: "documents", query: "", text: "Type to search your documents" },
      { tab: "chats", query: "", text: "No chats yet" },
    ] as const;
    for (const { tab, query, text } of cases) {
      setup({ tab, query, chats: [], documents: [] });
      expect(screen.getByText(text), `${tab} ${query}`).toBeTruthy();
      expect(screen.queryAllByRole("option")).toHaveLength(0);
      cleanup();
    }
  });

  it("names no active row once the list is empty, and the first one of a new tab", () => {
    const p = setup();
    const input = screen.getByRole("combobox");
    p.rerender({ tab: "documents" });
    expect(input).toHaveAttribute("aria-activedescendant", screen.getAllByRole("option")[0].id);
    p.rerender({ chats: [], documents: [] });
    expect(input).not.toHaveAttribute("aria-activedescendant");
  });

  it("says which words the results are for after a typo, and goes back to the typed ones by click or Shift+Enter", () => {
    const p = setup({ query: "parentel leave" });
    const input = screen.getByRole("combobox");
    input.focus();
    // The status element is there before it has anything to say, so a screen reader announces it.
    const status = screen.getByRole("tabpanel").querySelector("[role=status]")!;
    expect(status).toHaveTextContent(/^$/);
    const typo = { kind: "corrected" as const, query: "parental leave", onChoose: vi.fn() };
    p.rerender({ query: "parentel leave", typo });
    expect(screen.getByRole("tabpanel").querySelector("[role=status]")).toBe(status);
    expect(status).toHaveTextContent("Showing results for parental leave");
    const choose = screen.getByRole("button", { name: "Search exact words" });
    fireEvent.click(choose);
    expect(typo.onChoose).toHaveBeenCalledTimes(1);
    expect(fireEvent.keyDown(input, { key: "Enter", shiftKey: true })).toBe(false);
    expect(typo.onChoose).toHaveBeenCalledTimes(2);
    fireEvent.keyDown(choose, { key: "Enter" });
    expect(p.onOpenChat).not.toHaveBeenCalled();
    // An empty tab names the words that were searched. Pages match the words as typed, so the line isn't about them.
    p.rerender({ query: "parentel leave", tab: "chats", chats: [], typo });
    expect(screen.getByText("No chats match “parental leave”")).toBeInTheDocument();
    p.rerender({ query: "parentel leave", tab: "pages", typo });
    expect(screen.queryByText("Showing results for", { exact: false })).toBeNull();
    expect(screen.getByText("No pages match “parentel leave”")).toBeInTheDocument();
  });

  it("offers a correction above the results the typed words found", () => {
    const typo = { kind: "suggested" as const, query: "parental leave", onChoose: vi.fn() };
    const p = setup({ query: "parentel leave", typo });
    expect(screen.getByText("Did you mean", { exact: false })).toHaveTextContent("Did you mean parental leave?");
    fireEvent.click(screen.getByRole("button", { name: "parental leave" }));
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter", shiftKey: true });
    expect(typo.onChoose).toHaveBeenCalledTimes(2);
    p.rerender({ query: "parentel leave", tab: "chats", chats: [], typo });
    expect(screen.getByText("No chats match “parentel leave”")).toBeInTheDocument();
  });

  it("says Searching only while nothing is on screen yet", () => {
    setup({ loading: true, chats: [], documents: [] });
    expect(screen.getByText("Searching")).toBeTruthy();
    expect(screen.queryAllByRole("option").length).toBe(0);
    cleanup();
    setup({ loading: true });
    expect(screen.queryByText("Searching")).toBeNull();
    expect(screen.getAllByRole("option").length).toBe(3);
  });

  it("shows a failure as an alert, above results that are still there", () => {
    setup({ error: "Search is unavailable right now.", chats: [], documents: [] });
    expect(screen.getByRole("alert")).toHaveTextContent("Search is unavailable right now.");
    expect(screen.queryByText(/No results/)).toBeNull();
    cleanup();
    setup({ error: "Search is unavailable right now." });
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getAllByRole("option").length).toBe(3);
  });

  it("closes on Escape and on Cmd+K, once for a held key", () => {
    const p = setup();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(p.onClose).toHaveBeenCalledTimes(1);
    cleanup();
    const q = setup();
    const input = screen.getByRole("combobox");
    expect(fireEvent.keyDown(input, { key: "k", ctrlKey: true })).toBe(false);
    expect(fireEvent.keyDown(input, { key: "k", ctrlKey: true, repeat: true })).toBe(false);
    expect(q.onClose).toHaveBeenCalledTimes(1);
  });

  it("shows a faint count after a grouped chat title and none for a single chat", () => {
    setup({ chats: [{ ...chats[0], count: 5 }] });
    expect(screen.getByText("5 chats")).toBeTruthy();
    cleanup();
    setup({ chats: [{ ...chats[0], count: 1 }] });
    expect(screen.queryByText(/\d chats$/)).toBeNull();
  });

  it("counts every result in the footer, pages and actions included, and says one result", () => {
    setup({ actions, pages });
    const rows = within(screen.getByRole("listbox")).getAllByRole("option").length;
    expect(rows).toBeGreaterThan(3);
    expect(screen.getByText(`${rows} results`)).toBeTruthy();
    cleanup();
    setup({ chats: [], documents: documents.slice(1) });
    expect(screen.getByText("1 result")).toBeTruthy();
  });

  it("counts grouped rows in the footer and keeps keyboard order and actions on them", () => {
    const grouped = [
      { id: "c9", title: "Refund window", titleMatches: [] as [number, number][], dateLabel: "1d", snippet: null, count: 5 },
      { id: "c2", title: "Other", titleMatches: [] as [number, number][], dateLabel: "3d", snippet: null },
    ];
    const p = setup({ chats: grouped });
    expect(screen.getByText("4 results")).toBeTruthy();
    const input = screen.getByRole("combobox");
    fireEvent.keyDown(input, { key: "Enter", metaKey: true });
    expect(p.onAskDocument).toHaveBeenCalledWith("d1");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(p.onOpenChat).toHaveBeenLastCalledWith("c9");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(p.onOpenChat).toHaveBeenLastCalledWith("c2");
    expect(within(screen.getByRole("listbox")).getAllByRole("option").length).toBe(4);
  });
});
