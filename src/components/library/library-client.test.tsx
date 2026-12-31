// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { ChatRetention } from "@/lib/contracts/chat-retention";
import type { OwnRequest } from "@/lib/contracts/document-requests";
import type { DocumentResponse, LibraryDocument } from "@/lib/contracts/library";

const nav = vi.hoisted(() => ({ search: "", push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/library",
  useSearchParams: () => new URLSearchParams(nav.search),
  useRouter: () => ({ push: nav.push, replace: vi.fn(), refresh: nav.refresh }),
  useParams: () => ({}),
}));
const requestDocumentByQuestionAction = vi.fn();
const markOutcomesSeenAction = vi.fn();
vi.mock("@/app/library-actions", () => ({
  markOutcomesSeenAction: (through: number) => markOutcomesSeenAction(through),
  requestDocumentByQuestionAction: (question: string) => requestDocumentByQuestionAction(question),
}));
const loadDocumentAction = vi.fn();
vi.mock("@/app/chat-actions", () => ({
  loadDocumentAction: (input: { documentId: string }) => loadDocumentAction(input),
}));
const lateParts = vi.hoisted(() => ({ warmed: 0 }));
vi.mock("@/components/chat/late-parts", async () => {
  const actual = await vi.importActual<typeof import("@/components/chat/late-parts")>("@/components/chat/late-parts");
  return {
    ...actual,
    warmLateParts: async () => {
      lateParts.warmed += 1;
      await actual.warmLateParts();
    },
  };
});

import { fetchDocumentReader, fetchReaderIndex } from "@/components/chat/late-parts";
import { AppShell } from "@/components/shell/app-shell";
import { admin, clearViewport, member, setViewport } from "@/components/shell/test-support";
import { actionSuccess } from "@/lib/rag/app-errors";
import { emptyEmbeddingStorageStatus } from "@/lib/rag/storage-records";
import { SAMPLE_WORKSPACE_BRANDING } from "@/lib/workspace-branding";

import { NEW_CHAT, draftAbout, draftRepeatOf, readDraft, writeDraft } from "@/components/chat/drafts";
import { warmLateParts } from "@/components/chat/late-parts";

import { LibraryClient } from "./library-client";

// The page fetches the reader once idle, before anyone can open a document; late-parts.test.tsx covers the rest.
beforeAll(warmLateParts);

const push = nav.push;

function inShell(ui: ReactElement, identity = member, unseenOutcomeAt: number | null = null, keepChats: ChatRetention = null) {
  return (
    <AppShell
      canInvite={false}
      connectedApps={null}
      deleteConversation={async () => actionSuccess(null)}
      embeddingStorageStatus={emptyEmbeddingStorageStatus}
      identity={identity}
      initialConversations={[]}
      keepChats={keepChats}
      retrievalMode="keyword"
      retrievalReady
      unseenOutcomeAt={unseenOutcomeAt}
      workspace={SAMPLE_WORKSPACE_BRANDING}
    >
      {ui}
    </AppShell>
  );
}

const renderLibrary = (ui: ReactElement, identity = member) => render(inShell(ui, identity));

beforeEach(() => {
  setViewport(1440);
  window.history.replaceState(null, "", "/library");
  // The search inside documents finds nothing unless a test says otherwise.
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ documents: [] }))),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  clearViewport();
  nav.search = "";
  push.mockClear();
  nav.refresh.mockClear();
  markOutcomesSeenAction.mockReset();
  writeDraft(NEW_CHAT, "");
  requestDocumentByQuestionAction.mockReset();
  loadDocumentAction.mockReset();
  lateParts.warmed = 0;
  Reflect.deleteProperty(window, "requestIdleCallback");
});

const handbook: DocumentResponse = {
  id: "d1",
  title: "Employee Handbook",
  fileName: "employee-handbook.md",
  version: "3.1",
  effectiveDate: "2026-01-01",
  reviewBy: null,
  ownerDepartment: "hr",
  readers: { kind: "everyone", names: [] },
  hasOriginal: false,
  sections: [
    { heading: "Working hours", text: "Core hours run from ten to four." },
    { heading: "Leave", text: "Leave is booked in PeopleDesk." },
  ],
};

const everyone = { kind: "everyone" as const, names: [] };
const documents: LibraryDocument[] = [
  { id: "d1", title: "Employee Handbook", department: "HR", readers: everyone, effectiveDate: "2026-01-01", reviewBy: null, headings: ["Leave"] },
  { id: "d2", title: "On-Call Rotation", department: "Engineering", readers: { kind: "departments", names: ["Engineering"] }, effectiveDate: null, reviewBy: null, headings: ["Paging"] },
  { id: "d3", title: "Leave Policy", department: "HR", readers: everyone, effectiveDate: "2025-07-15", reviewBy: null, headings: [] },
];

const sortableDocuments: LibraryDocument[] = [
  { id: "s1", title: "Beta", department: "HR", readers: everyone, effectiveDate: "2025-05-01", reviewBy: null, headings: [] },
  { id: "s2", title: "Alpha", department: "HR", readers: everyone, effectiveDate: null, reviewBy: null, headings: [] },
  { id: "s3", title: "Gamma", department: "Engineering", readers: everyone, effectiveDate: "2026-02-01", reviewBy: null, headings: [] },
  { id: "s4", title: "Delta", department: "HR", readers: everyone, effectiveDate: "2024-11-01", reviewBy: null, headings: [] },
];

const documentRows = () =>
  within(screen.getByRole("table", { name: "Documents" })).getAllByRole("row").slice(1);
const rowTitles = () => documentRows().map((row) => within(row).getByRole("button").textContent);

// The panel's reader is a late part. Fetched first, it draws with the panel, as on a page that has warmed it.
beforeAll(() => Promise.all([fetchDocumentReader(), fetchReaderIndex()]));

describe("LibraryClient", () => {
  it("lists the returned documents with counts on the chips", () => {
    renderLibrary(<LibraryClient documents={documents} requests={[]} />);
    expect(documentRows()).toHaveLength(3);
    expect(screen.getByRole("radio", { name: /^All/ })).toHaveTextContent("3");
    expect(screen.getByRole("radio", { name: /^HR/ })).toHaveTextContent("2");
  });

  it("recomputes chip counts from the query and hides zero chips", () => {
    renderLibrary(<LibraryClient documents={documents} requests={[]} />);
    fireEvent.change(screen.getByLabelText("Search documents"), { target: { value: "paging" } });
    expect(screen.getByRole("radio", { name: /^All/ })).toHaveTextContent("1");
    expect(screen.getByRole("radio", { name: /Engineering/ })).toHaveTextContent("1");
    expect(screen.queryByRole("radio", { name: /^HR/ })).toBeNull();
  });

  it("filters rows by department", () => {
    renderLibrary(<LibraryClient documents={documents} requests={[]} />);
    fireEvent.click(screen.getByRole("radio", { name: /^HR/ }));
    expect(documentRows()).toHaveLength(2);
    expect(screen.queryByText("On-Call Rotation")).toBeNull();
  });

  it("lists documents by title A to Z by default and flips them to Z to A", () => {
    renderLibrary(<LibraryClient documents={sortableDocuments} requests={[]} />);
    expect(rowTitles()).toEqual(["Alpha", "Beta", "Delta", "Gamma"]);
    const header = screen.getByRole("columnheader", { name: "Document" });
    expect(header).toHaveAttribute("aria-sort", "ascending");

    fireEvent.click(within(header).getByRole("button", { name: "Document" }));
    expect(rowTitles()).toEqual(["Gamma", "Delta", "Beta", "Alpha"]);
    expect(header).toHaveAttribute("aria-sort", "descending");
    expect(window.location.search).toBe("");
  });

  it("sorts by effective date newest first, then oldest first, with Not set last", () => {
    renderLibrary(<LibraryClient documents={sortableDocuments} requests={[]} />);
    const effective = screen.getByRole("columnheader", { name: "Effective" });
    fireEvent.click(within(effective).getByRole("button", { name: "Effective" }));
    expect(rowTitles()).toEqual(["Gamma", "Beta", "Delta", "Alpha"]);
    expect(effective).toHaveAttribute("aria-sort", "descending");

    fireEvent.click(within(effective).getByRole("button", { name: "Effective" }));
    expect(rowTitles()).toEqual(["Delta", "Beta", "Gamma", "Alpha"]);
    expect(effective).toHaveAttribute("aria-sort", "ascending");

    const documentHeader = screen.getByRole("columnheader", { name: "Document" });
    fireEvent.click(within(documentHeader).getByRole("button", { name: "Document" }));
    expect(rowTitles()).toEqual(["Alpha", "Beta", "Delta", "Gamma"]);
    expect(documentHeader).toHaveAttribute("aria-sort", "ascending");
  });

  it("keeps the chosen order while filtering and searching", () => {
    renderLibrary(<LibraryClient documents={sortableDocuments} requests={[]} />);
    const documentHeader = screen.getByRole("columnheader", { name: "Document" });
    fireEvent.click(within(documentHeader).getByRole("button", { name: "Document" }));
    expect(rowTitles()).toEqual(["Gamma", "Delta", "Beta", "Alpha"]);

    fireEvent.click(screen.getByRole("radio", { name: /^HR/ }));
    expect(rowTitles()).toEqual(["Delta", "Beta", "Alpha"]);
    fireEvent.change(screen.getByLabelText("Search documents"), { target: { value: "ta" } });
    expect(rowTitles()).toEqual(["Delta", "Beta"]);
  });

  it("warms the reader when the browser is idle", () => {
    const requestIdleCallback = vi.fn((callback: () => void) => {
      callback();
      return 1;
    });
    Object.defineProperty(window, "requestIdleCallback", { configurable: true, writable: true, value: requestIdleCallback });
    renderLibrary(<LibraryClient documents={documents} requests={[]} />);
    expect(requestIdleCallback).toHaveBeenCalledWith(expect.any(Function), { timeout: 2000 });
    expect(lateParts.warmed).toBe(1);
  });

  it("requests a missing document once and shows Requested", async () => {
    requestDocumentByQuestionAction.mockResolvedValue({ ok: true, data: { requested: true } });
    renderLibrary(<LibraryClient documents={documents} requests={[]} />);
    fireEvent.change(screen.getByLabelText("Search documents"), { target: { value: "zzz" } });
    expect(await screen.findByText("Nothing you can read matches “zzz”")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Request this document" }));
    await waitFor(() => expect(screen.getByText("Requested")).toBeInTheDocument());
    expect(requestDocumentByQuestionAction).toHaveBeenCalledWith("zzz");
    expect(screen.queryByRole("button", { name: "Request this document" })).toBeNull();
    // Your requests lists it without a reload.
    expect(nav.refresh).toHaveBeenCalled();
  });

  it("keeps the request button when the request fails", async () => {
    requestDocumentByQuestionAction.mockResolvedValue({ ok: false, error: { code: "INTERNAL_ERROR", message: "x", retryable: true } });
    renderLibrary(<LibraryClient documents={documents} requests={[]} />);
    fireEvent.change(screen.getByLabelText("Search documents"), { target: { value: "zzz" } });
    fireEvent.click(await screen.findByRole("button", { name: "Request this document" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Couldn't send the request. Try again."));
    expect(screen.getByRole("button", { name: "Request this document" })).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "Clear search" }).at(-1)!);
    expect(documentRows()).toHaveLength(3);
  });

  it("opens a row's document in the reader beside the list, and the link keeps it", async () => {
    loadDocumentAction.mockResolvedValue(actionSuccess(handbook));
    renderLibrary(<LibraryClient documents={documents} requests={[]} />);
    fireEvent.click(screen.getByRole("button", { name: "Employee Handbook" }));
    const reader = screen.getByRole("complementary", { name: "Document" });
    expect(await within(reader).findByRole("heading", { level: 2, name: "Employee Handbook" })).toBeInTheDocument();
    expect(within(reader).getByText("Core hours run from ten to four.")).toBeInTheDocument();
    expect(loadDocumentAction).toHaveBeenCalledWith({ documentId: "d1" });
    expect(screen.getByRole("button", { name: "Employee Handbook" })).toHaveAttribute("aria-current", "true");
    expect(window.location.search).toBe("?doc=d1");
    // No evidence to go back to here.
    expect(within(reader).queryByRole("button", { name: "Back to evidence" })).toBeNull();

    fireEvent.click(within(reader).getByRole("button", { name: "Close document" }));
    expect(screen.queryByRole("complementary", { name: "Document" })).toBeNull();
    expect(window.location.search).toBe("");
  });

  it("closing the reader returns focus to the row that opened it, also after switching rows", async () => {
    loadDocumentAction.mockResolvedValue(actionSuccess(handbook));
    renderLibrary(<LibraryClient documents={documents} requests={[]} />);
    const openRow = (name: string) => {
      const button = screen.getByRole("button", { name });
      button.focus();
      fireEvent.click(button);
    };
    openRow("Employee Handbook");
    const reader = screen.getByRole("complementary", { name: "Document" });
    await within(reader).findByRole("heading", { level: 2, name: "Employee Handbook" });
    openRow("Leave Policy");
    await waitFor(() => expect(loadDocumentAction).toHaveBeenLastCalledWith({ documentId: "d3" }));

    const close = within(screen.getByRole("complementary", { name: "Document" })).getByRole("button", {
      name: "Close document",
    });
    close.focus();
    fireEvent.click(close);
    expect(screen.queryByRole("complementary", { name: "Document" })).toBeNull();
    await waitFor(() => expect(screen.getByRole("button", { name: "Leave Policy" })).toHaveFocus());
  });

  it("keeps focus in the search field when Escape closes the reader", async () => {
    loadDocumentAction.mockResolvedValue(actionSuccess(handbook));
    renderLibrary(<LibraryClient documents={documents} requests={[]} />);
    fireEvent.click(screen.getByRole("button", { name: "Employee Handbook" }));
    const reader = screen.getByRole("complementary", { name: "Document" });
    await within(reader).findByRole("heading", { level: 2, name: "Employee Handbook" });
    const search = screen.getByLabelText("Search documents");
    search.focus();
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("complementary", { name: "Document" })).toBeNull());
    expect(search).toHaveFocus();
  });

  it("closing a reader opened from a link as a sheet returns focus to the open row", async () => {
    setViewport(1000);
    nav.search = "doc=d1";
    loadDocumentAction.mockResolvedValue(actionSuccess(handbook));
    renderLibrary(<LibraryClient documents={documents} requests={[]} />);
    const reader = screen.getByRole("complementary", { name: "Document" });
    await within(reader).findByRole("heading", { level: 2, name: "Employee Handbook" });
    const close = within(reader).getByRole("button", { name: "Close document" });
    close.focus();
    fireEvent.click(close);
    expect(screen.queryByRole("complementary", { name: "Document" })).toBeNull();
    await waitFor(() => expect(screen.getByRole("button", { name: "Employee Handbook" })).toHaveFocus());
  });

  it("closing an expanded reader opened from a link returns focus to the open row while the page was inert", async () => {
    nav.search = "doc=d1";
    loadDocumentAction.mockResolvedValue(actionSuccess(handbook));
    renderLibrary(<LibraryClient documents={documents} requests={[]} />);
    const reader = screen.getByRole("complementary", { name: "Document" });
    await within(reader).findByRole("heading", { level: 2, name: "Employee Handbook" });
    fireEvent.click(within(reader).getByRole("button", { name: "Expand" }));
    expect(document.querySelector("[inert]")).not.toBeNull();

    // jsdom ignores inert; browsers refuse focus inside it until the expanded panel is gone.
    const originalFocus = HTMLElement.prototype.focus;
    HTMLElement.prototype.focus = function (this: HTMLElement) {
      if (!this.closest("[inert]")) originalFocus.call(this);
    };
    try {
      const close = within(reader).getByRole("button", { name: "Close document" });
      close.focus();
      fireEvent.click(close);
      expect(screen.queryByRole("complementary", { name: "Document" })).toBeNull();
      await waitFor(() => expect(screen.getByRole("button", { name: "Employee Handbook" })).toHaveFocus());
    } finally {
      HTMLElement.prototype.focus = originalFocus;
    }
  });

  it("beside a docked reader the table keeps its title column and lets Who can read go first", () => {
    renderLibrary(<LibraryClient documents={documents} requests={[]} />);
    const table = screen.getByRole("table", { name: "Documents" });
    // The table is its own size container (globals.css swaps the column set under 64rem and 42rem of its width).
    expect(table).toHaveAttribute("data-table-compact");
    expect(table.style.getPropertyValue("--table-cols-under-42rem")).toBe("minmax(0,1fr) 96px");
    expect(within(table).getByRole("columnheader", { name: "Who can read" }).className).toContain("@max-2xl:hidden");
    expect(within(table).getByRole("columnheader", { name: "Document" }).className).not.toContain("hidden");
  });

  it("copies a link that reopens the open document", async () => {
    loadDocumentAction.mockResolvedValue(actionSuccess(handbook));
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    renderLibrary(<LibraryClient documents={documents} requests={[]} />);
    fireEvent.click(screen.getByRole("button", { name: "Employee Handbook" }));
    const reader = screen.getByRole("complementary", { name: "Document" });
    await within(reader).findByRole("heading", { level: 2, name: "Employee Handbook" });
    fireEvent.pointerDown(within(reader).getByRole("button", { name: "More" }), { button: 0, ctrlKey: false });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Copy link" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/library?doc=d1`));
    expect(await screen.findByText("Link copied.")).toBeInTheDocument();
  });

  it("opens the document a link names", async () => {
    nav.search = "doc=d1";
    loadDocumentAction.mockResolvedValue(actionSuccess(handbook));
    renderLibrary(<LibraryClient documents={documents} requests={[]} />);
    const reader = screen.getByRole("complementary", { name: "Document" });
    expect(await within(reader).findByRole("heading", { level: 2, name: "Employee Handbook" })).toBeInTheDocument();
  });

  it("closing a reader opened from a link sends focus to the open row's title button", async () => {
    nav.search = "doc=d1";
    loadDocumentAction.mockResolvedValue(actionSuccess(handbook));
    renderLibrary(<LibraryClient documents={documents} requests={[]} />);
    const reader = screen.getByRole("complementary", { name: "Document" });
    await within(reader).findByRole("heading", { level: 2, name: "Employee Handbook" });
    const close = within(reader).getByRole("button", { name: "Close document" });
    close.focus();
    fireEvent.click(close);
    expect(screen.queryByRole("complementary", { name: "Document" })).toBeNull();
    await waitFor(() => expect(screen.getByRole("button", { name: "Employee Handbook" })).toHaveFocus());
  });

  it("closes the reader when the URL stops naming the document", async () => {
    nav.search = "doc=d1";
    loadDocumentAction.mockResolvedValue(actionSuccess(handbook));
    const view = renderLibrary(<LibraryClient documents={documents} requests={[]} />);
    const reader = screen.getByRole("complementary", { name: "Document" });
    await within(reader).findByRole("heading", { level: 2, name: "Employee Handbook" });
    // The rail's Library link goes to a bare /library on the same page.
    nav.search = "";
    view.rerender(inShell(<LibraryClient documents={documents} requests={[]} />));
    expect(screen.queryByRole("complementary", { name: "Document" })).toBeNull();
  });

  it("expanded, the reader shows the details and asks about the document in a new chat beside it", async () => {
    loadDocumentAction.mockResolvedValue(actionSuccess(handbook));
    renderLibrary(<LibraryClient documents={documents} requests={[]} />);
    fireEvent.click(screen.getByRole("button", { name: "Employee Handbook" }));
    const reader = screen.getByRole("complementary", { name: "Document" });
    await within(reader).findByRole("heading", { level: 2, name: "Employee Handbook" });
    fireEvent.click(within(reader).getByRole("button", { name: "Expand" }));
    const details = within(reader).getByRole("complementary", { name: "About this document" });
    expect(within(details).getByText("1 Jan 2026")).toBeInTheDocument();
    fireEvent.click(within(reader).getByRole("button", { name: "Ask about this" }));
    expect(push).toHaveBeenCalledWith("/chat?scope=d1");
  });

  it("says so when the document can't be loaded", async () => {
    loadDocumentAction.mockResolvedValue({ ok: false, error: { code: "NOT_FOUND", message: "x", retryable: false } });
    renderLibrary(<LibraryClient documents={documents} requests={[]} />);
    fireEvent.click(screen.getByRole("button", { name: "Leave Policy" }));
    const reader = screen.getByRole("complementary", { name: "Document" });
    expect(await within(reader).findByText("This document isn't available")).toBeInTheDocument();
  });

  it("shows the admin Index only to an admin", async () => {
    loadDocumentAction.mockResolvedValue(actionSuccess(handbook));
    renderLibrary(<LibraryClient documents={documents} requests={[]} />, admin);
    fireEvent.click(screen.getByRole("button", { name: "Employee Handbook" }));
    const reader = screen.getByRole("complementary", { name: "Document" });
    await within(reader).findByRole("heading", { level: 2, name: "Employee Handbook" });
    fireEvent.click(within(reader).getByRole("button", { name: "Expand" }));
    expect(within(reader).getByRole("button", { name: /^Index/ })).toBeInTheDocument();
  });

  it("formats lowercase wire values for department and readers", () => {
    renderLibrary(
      <LibraryClient
        documents={[
          { id: "w1", title: "Payroll", department: "hr", readers: { kind: "roles", names: ["hr_manager", "manager"] }, effectiveDate: null, reviewBy: null, headings: [] },
        ]}
        requests={[]}
      />,
    );
    expect(screen.getByRole("radio", { name: /^HR/ })).toBeInTheDocument();
    expect(screen.getByText("HR managers, Managers")).toBeInTheDocument();
  });

  it("falls back to All when the selected department chip disappears", () => {
    renderLibrary(<LibraryClient documents={documents} requests={[]} />);
    fireEvent.click(screen.getByRole("radio", { name: /^HR/ }));
    fireEvent.change(screen.getByLabelText("Search documents"), { target: { value: "paging" } });
    expect(screen.getByText("On-Call Rotation")).toBeInTheDocument();
    expect(screen.queryByText(/Nothing you can read matches/)).toBeNull();
  });

  it("shows a request failure only under the query that failed", async () => {
    requestDocumentByQuestionAction.mockResolvedValue({ ok: false, error: { code: "INTERNAL_ERROR", message: "x", retryable: true } });
    renderLibrary(<LibraryClient documents={documents} requests={[]} />);
    const search = screen.getByLabelText("Search documents");
    fireEvent.change(search, { target: { value: "zzz" } });
    fireEvent.click(await screen.findByRole("button", { name: "Request this document" }));
    await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());
    fireEvent.change(search, { target: { value: "yyy" } });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("offers no request for an empty library", () => {
    renderLibrary(<LibraryClient documents={[]} requests={[]} />);
    expect(screen.queryByRole("button", { name: "Request this document" })).toBeNull();
    expect(screen.queryByText(/matches/)).toBeNull();
  });
});

describe("Your requests", () => {
  const request = (id: string, over: Partial<OwnRequest> = {}): OwnRequest => ({
    id,
    question: `Question ${id}?`,
    status: "open",
    createdAt: Date.UTC(2026, 11, 1),
    resolvedAt: null,
    unseen: false,
    followUpIn: null,
    messageId: null,
    scopeDocumentId: null,
    ...over,
  });
  const resolvedAt = Date.UTC(2026, 11, 3, 10);
  const requests = [
    request("a", { question: "Can Contractors  take leave?", status: "answered", resolvedAt, unseen: true, messageId: "m-a" }),
    request("b"),
    request("c", { status: "declined", resolvedAt: Date.UTC(2026, 11, 2) }),
  ];
  const tab = () => screen.getByRole("tab", { name: /Your requests/ });
  const pick = () => fireEvent.mouseDown(tab(), { button: 0 });
  const libraryLink = () => screen.getByRole("link", { name: /^Library/ });

  it("shows each request with its outcome, keeps the tab in the URL, and clears both dots once it's shown", async () => {
    markOutcomesSeenAction.mockResolvedValue(actionSuccess(null));
    render(inShell(<LibraryClient documents={documents} requests={requests} />, member, resolvedAt));
    expect(libraryLink()).toHaveAccessibleName(/New outcome/);
    expect(tab()).toHaveAccessibleName(/New outcome.*Your requests/);
    expect(markOutcomesSeenAction).not.toHaveBeenCalled();

    pick();
    const items = within(screen.getByRole("list", { name: "Your requests" })).getAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toEqual([
      "Can Contractors  take leave?Marked answered 3 Dec 2026. Ask again to see what you can read now.AnsweredAsk again",
      "Question b?Requested 1 Dec 2026, waiting for an adminOpen",
      "Question c?Declined by an admin 2 Dec 2026DeclinedAsk again",
    ]);
    expect(window.location.search).toBe("?view=requests");
    await waitFor(() => expect(markOutcomesSeenAction.mock.calls).toEqual([[resolvedAt]]));
    expect(libraryLink()).toHaveAccessibleName("Library");
    expect(tab()).not.toHaveAccessibleName(/New outcome/);
  });

  it("says how long requests are kept while there's a rule, and never that there were none", () => {
    nav.search = "view=requests";
    markOutcomesSeenAction.mockResolvedValue(actionSuccess(null));
    const rule = "Requests are deleted 6 months after they were asked, answered or declined.";
    const view = render(inShell(<LibraryClient documents={documents} requests={requests} />, member, null, 6));
    expect(screen.getByText(rule)).toBeInTheDocument();
    view.rerender(inShell(<LibraryClient documents={documents} requests={[]} />, member, null, 6));
    expect(screen.getByText(new RegExp(rule))).toBeInTheDocument();
    expect(screen.getByText("No requests here now")).toBeInTheDocument();
    expect(screen.queryByText("No requests yet")).toBeNull();
    view.rerender(inShell(<LibraryClient documents={documents} requests={[]} />, member, null, null));
    expect(screen.getByText("No requests yet")).toBeInTheDocument();
    expect(screen.queryByText(new RegExp(rule))).toBeNull();
  });

  it("the dot is back for an outcome newer than the ones shown", () => {
    markOutcomesSeenAction.mockResolvedValue(actionSuccess(null));
    const view = render(inShell(<LibraryClient documents={documents} requests={requests} />, member, resolvedAt));
    pick();
    expect(libraryLink()).toHaveAccessibleName("Library");
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Documents" }), { button: 0 });
    view.rerender(inShell(<LibraryClient documents={documents} requests={requests} />, member, resolvedAt + 1));
    expect(libraryLink()).toHaveAccessibleName(/New outcome/);
  });

  it("Ask again puts the person's own wording in a new chat's field", () => {
    nav.search = "view=requests";
    markOutcomesSeenAction.mockResolvedValue(actionSuccess(null));
    renderLibrary(<LibraryClient documents={documents} requests={requests} />);
    fireEvent.click(screen.getByRole("button", { name: /^Ask again: Can Contractors/ }));
    expect(readDraft(NEW_CHAT)).toBe("Can Contractors  take leave?");
    // Its answer is in another chat, so a new one can't name it.
    expect(draftRepeatOf(NEW_CHAT, "Can Contractors  take leave?")).toBeUndefined();
    expect(push).toHaveBeenCalledWith("/chat");
  });

  it.each([
    ["declined", "asks about that document again", "/chat?scope=doc-1"],
    ["answered", "asks every document: the answer may be in another", "/chat"],
  ] as const)("Ask again on a first question about one document, once %s, %s", (status, _what, href) => {
    nav.search = "view=requests";
    markOutcomesSeenAction.mockResolvedValue(actionSuccess(null));
    const scoped = request("e", { status, resolvedAt, messageId: "m-e", scopeDocumentId: "doc-1" });
    renderLibrary(<LibraryClient documents={documents} requests={[scoped]} />);
    fireEvent.click(screen.getByRole("button", { name: "Ask again: Question e?" }));
    expect(readDraft(NEW_CHAT)).toBe("Question e?");
    expect(push).toHaveBeenCalledWith(href);
  });

  it("Ask again takes a follow-up back to its own chat with the answer it repeats, and leaves a new chat's draft alone", () => {
    nav.search = "view=requests";
    markOutcomesSeenAction.mockResolvedValue(actionSuccess(null));
    writeDraft(NEW_CHAT, "");
    const followUp = request("d", { question: "And for Dublin?", status: "answered", resolvedAt, followUpIn: "conv-1", messageId: "m-d" });
    renderLibrary(<LibraryClient documents={documents} requests={[followUp]} />);
    fireEvent.click(screen.getByRole("button", { name: "Ask again: And for Dublin?" }));
    expect(readDraft("conv-1")).toBe("And for Dublin?");
    expect(draftRepeatOf("conv-1", "And for Dublin?")).toBe("m-d");
    expect(readDraft(NEW_CHAT)).toBe("");
    expect(push).toHaveBeenCalledWith("/chat/conv-1");
  });

  it.each([
    ["declined", { id: "doc-1" }],
    ["answered", undefined],
  ] as const)("Ask again on a follow-up about one document, once %s, brings it along only when that one is asked again", (status, about) => {
    nav.search = "view=requests";
    markOutcomesSeenAction.mockResolvedValue(actionSuccess(null));
    const scoped = request("f", { status, resolvedAt, followUpIn: "conv-1", messageId: "m-f", scopeDocumentId: "doc-1" });
    renderLibrary(<LibraryClient documents={documents} requests={[scoped]} />);
    fireEvent.click(screen.getByRole("button", { name: "Ask again: Question f?" }));
    expect(draftAbout("conv-1")).toEqual(about);
  });

  it.each([
    ["on a follow-up", "conv-1", "declined", undefined],
    ["on an answered follow-up", "conv-1", "answered", "m-g"],
    ["on a first question", null, "declined", undefined],
  ] as const)("Ask again %s about a document the person can't read now asks every document", (_what, followUpIn, status, repeats) => {
    nav.search = "view=requests";
    markOutcomesSeenAction.mockResolvedValue(actionSuccess(null));
    const scoped = request("g", { status, resolvedAt, followUpIn, messageId: "m-g", scopeHidden: "lost" });
    renderLibrary(<LibraryClient documents={documents} requests={[scoped]} />);
    fireEvent.click(screen.getByRole("button", { name: "Ask again: Question g?" }));
    const chat = followUpIn ?? NEW_CHAT;
    expect(readDraft(chat)).toBe("Question g?");
    expect(draftAbout(chat)).toBeUndefined();
    // Brain asks a repeated question about its own document, unless its request was answered.
    expect(draftRepeatOf(chat, "Question g?")).toBe(repeats);
    expect(push).toHaveBeenCalledWith(followUpIn ? "/chat/conv-1" : "/chat");
  });

  it("Ask again says when the question's document couldn't be checked, and asks nothing wider", () => {
    nav.search = "view=requests";
    markOutcomesSeenAction.mockResolvedValue(actionSuccess(null));
    const scoped = request("h", { status: "declined", resolvedAt, followUpIn: "conv-h", messageId: "m-h", scopeHidden: "unchecked" });
    renderLibrary(<LibraryClient documents={documents} requests={[scoped]} />);
    fireEvent.click(screen.getByRole("button", { name: "Ask again: Question h?" }));
    expect(screen.getByText("Couldn't check the document this question was about. Try again in a moment.")).toBeInTheDocument();
    expect(readDraft("conv-h")).toBe("");
    expect(push).not.toHaveBeenCalled();
  });

  it("says when there are none, and offers Retry when they couldn't load while the documents still show", () => {
    const view = renderLibrary(<LibraryClient documents={documents} requests={[]} />);
    pick();
    expect(screen.getByText("No requests yet")).toBeInTheDocument();
    view.rerender(inShell(<LibraryClient documents={documents} requests={null} />));
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load your requests.");
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Documents" }), { button: 0 });
    expect(documentRows()).toHaveLength(3);
  });
});

describe("LibraryClient search inside documents", () => {
  const hit = (id: string, section: string | null = "Leave", text = "Carry five days over.") => ({
    id,
    section,
    snippet: { text, matches: [] },
  });
  const answer = (documents: ReturnType<typeof hit>[]) => new Response(JSON.stringify({ documents }));
  const type = (value: string) =>
    fireEvent.change(screen.getByLabelText("Search documents"), { target: { value } });
  const settle = () => act(() => vi.advanceTimersByTimeAsync(250));
  let fetched: ReturnType<typeof vi.fn<typeof fetch>>;

  beforeEach(() => {
    vi.useFakeTimers();
    fetched = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetched);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("only narrows the rows the page holds, whatever ids the server returns", async () => {
    fetched.mockImplementation(async () => answer([hit("d2"), hit("not-on-this-page")]));
    renderLibrary(<LibraryClient documents={documents} requests={[]} />);
    type("carry over");
    await settle();
    expect(rowTitles()).toEqual(["On-Call Rotation"]);
    expect(screen.getByRole("radio", { name: /^All/ })).toHaveTextContent("1");
    expect(fetched.mock.calls[0][0]).toBe("/api/search?q=carry%20over&for=library");
  });

  it("shows title matches at once, then orders everything by best match with why", async () => {
    fetched.mockImplementation(async () => answer([hit("d3"), hit("d1")]));
    renderLibrary(<LibraryClient documents={documents} requests={[]} />);
    type("leave policy");
    expect(rowTitles()).toEqual(["Leave Policy"]);
    await settle();
    expect(rowTitles()).toEqual(["Leave Policy", "Employee Handbook"]);
    expect(screen.getByRole("button", { name: "Employee Handbook" })).toHaveAccessibleDescription(
      "Leave · Carry five days over.",
    );
    expect(screen.getByRole("button", { name: "Leave Policy" })).toHaveAccessibleDescription("");
    expect(screen.getByText("2 documents")).toHaveAttribute("role", "status");
  });

  it("puts the best match first, keeps focus on a row that moves, and gives back the person's order", async () => {
    fetched.mockImplementation(async () => answer([hit("d2"), hit("d3"), hit("d1")]));
    renderLibrary(<LibraryClient documents={documents} requests={[]} />);
    const header = () => screen.getByRole("columnheader", { name: "Document" });
    fireEvent.click(screen.getByRole("button", { name: "Document" }));
    expect(rowTitles()).toEqual(["On-Call Rotation", "Leave Policy", "Employee Handbook"]);
    fireEvent.click(screen.getByRole("button", { name: "Document" }));
    type("leave");
    expect(rowTitles()).toEqual(["Employee Handbook", "Leave Policy"]);
    screen.getByRole("button", { name: "Leave Policy" }).focus();
    await settle();
    expect(rowTitles()).toEqual(["On-Call Rotation", "Leave Policy", "Employee Handbook"]);
    expect(screen.getByRole("button", { name: "Leave Policy" })).toHaveFocus();
    expect(header()).toHaveAttribute("aria-sort", "none");

    fireEvent.click(screen.getByRole("button", { name: "Document" }));
    expect(rowTitles()).toEqual(["Employee Handbook", "Leave Policy", "On-Call Rotation"]);
    expect(header()).toHaveAttribute("aria-sort", "ascending");
    fireEvent.click(screen.getByRole("button", { name: "Document" }));
    expect(header()).toHaveAttribute("aria-sort", "descending");

    type("");
    expect(rowTitles()).toEqual(["Employee Handbook", "Leave Policy", "On-Call Rotation"]);
    expect(header()).toHaveAttribute("aria-sort", "ascending");
    type("leave");
    await settle();
    expect(header()).toHaveAttribute("aria-sort", "none");
  });

  it("doesn't say nothing was found while the server is still looking", async () => {
    fetched.mockImplementation(async () => answer([]));
    renderLibrary(<LibraryClient documents={documents} requests={[]} />);
    type("zeppelin");
    expect(screen.getByText("Searching inside documents…")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Request this document" })).toBeNull();
    await settle();
    expect(screen.getByRole("button", { name: "Request this document" })).toBeInTheDocument();
  });

  it("never lets an older answer replace a newer one", async () => {
    const pending: Array<(response: Response) => void> = [];
    fetched.mockImplementation(() => new Promise<Response>((resolve) => pending.push(resolve)));
    renderLibrary(<LibraryClient documents={documents} requests={[]} />);
    type("carry");
    await settle();
    type("carry over");
    await settle();
    await act(async () => pending[1](answer([hit("d2")])));
    await act(async () => pending[0](answer([hit("d1")])));
    expect(rowTitles()).toEqual(["On-Call Rotation"]);
  });

  it("keeps the title matches and offers Retry when the server search fails", async () => {
    fetched.mockImplementationOnce(async () => new Response("", { status: 500 }));
    fetched.mockImplementation(async () => answer([hit("d1"), hit("d2")]));
    renderLibrary(<LibraryClient documents={documents} requests={[]} />);
    type("handbook");
    await settle();
    expect(rowTitles()).toEqual(["Employee Handbook"]);
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't search inside documents.");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await settle();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(rowTitles()).toEqual(["Employee Handbook", "On-Call Rotation"]);
  });

  it("offers no request when the search failed and nothing matches by title", async () => {
    fetched.mockImplementation(async () => new Response("", { status: 401 }));
    renderLibrary(<LibraryClient documents={documents} requests={[]} />);
    type("zeppelin");
    await settle();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Request this document" })).toBeNull();
  });

  it("works with the department filter and opens a content match at its section", async () => {
    fetched.mockImplementation(async () => answer([hit("d1", "Leave"), hit("d2", "Paging")]));
    loadDocumentAction.mockResolvedValue(actionSuccess(handbook));
    renderLibrary(<LibraryClient documents={documents} requests={[]} />);
    type("carry over");
    await settle();
    fireEvent.click(screen.getByRole("radio", { name: /^HR/ }));
    expect(rowTitles()).toEqual(["Employee Handbook"]);
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled;
    fireEvent.click(screen.getByRole("button", { name: "Employee Handbook" }));
    await settle();
    expect(scrolled.mock.contexts.map((element) => (element as HTMLElement).textContent)).toContainEqual(
      expect.stringContaining("Leave is booked in PeopleDesk."),
    );
    Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  });

  it("sends one search for a word typed letter by letter, and none for one letter", async () => {
    fetched.mockImplementation(async () => answer([]));
    renderLibrary(<LibraryClient documents={documents} requests={[]} />);
    type("c");
    await settle();
    expect(fetched).not.toHaveBeenCalled();
    for (const value of ["ca", "car", "carr", "carry"]) {
      type(value);
      await act(() => vi.advanceTimersByTimeAsync(50));
    }
    await settle();
    expect(fetched.mock.calls.map(([url]) => url)).toEqual(["/api/search?q=carry&for=library"]);
  });

  it("forgets the old matches once the search is cleared", async () => {
    fetched.mockImplementationOnce(async () => answer([hit("d2")]));
    fetched.mockImplementation(() => new Promise<Response>(() => {}));
    renderLibrary(<LibraryClient documents={documents} requests={[]} />);
    type("carry over");
    await settle();
    type("");
    type("zeppelin");
    expect(screen.queryByRole("table", { name: "Documents" })).toBeNull();
    expect(screen.getByText("Searching inside documents…")).toBeInTheDocument();
    type("");
    type("carry over");
    expect(screen.getByText("Searching inside documents…")).toBeInTheDocument();
  });

  it("still gets an answer when an emoji straddles the 200th character", async () => {
    fetched.mockImplementation(async () => answer([]));
    renderLibrary(<LibraryClient documents={documents} requests={[]} />);
    type(`${"a".repeat(199)}\u{1F600}`);
    await settle();
    expect(screen.queryByText("Searching inside documents…")).toBeNull();
    expect(fetched.mock.calls[0][0]).toBe(`/api/search?q=${"a".repeat(199)}&for=library`);
  });

  it("keeps focus in the search field through Retry", async () => {
    fetched.mockImplementation(async () => new Response("", { status: 500 }));
    renderLibrary(<LibraryClient documents={documents} requests={[]} />);
    type("handbook");
    await settle();
    const retry = screen.getByRole("button", { name: "Retry" });
    retry.focus();
    fireEvent.click(retry);
    expect(screen.getByLabelText("Search documents")).toHaveFocus();
  });
});
