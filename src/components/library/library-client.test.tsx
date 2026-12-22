// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { DocumentResponse, LibraryDocument } from "@/lib/contracts/library";

const nav = vi.hoisted(() => ({ search: "", push: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/library",
  useSearchParams: () => new URLSearchParams(nav.search),
  useRouter: () => ({ push: nav.push, replace: vi.fn(), refresh: vi.fn() }),
  useParams: () => ({}),
}));
const requestDocumentByQuestionAction = vi.fn();
vi.mock("@/app/library-actions", () => ({
  requestDocumentByQuestionAction: (question: string) => requestDocumentByQuestionAction(question),
}));
const loadDocumentAction = vi.fn();
vi.mock("@/app/chat-actions", () => ({
  loadDocumentAction: (input: { documentId: string }) => loadDocumentAction(input),
}));

import { AppShell } from "@/components/shell/app-shell";
import { admin, clearViewport, member, setViewport } from "@/components/shell/test-support";
import { actionSuccess } from "@/lib/rag/app-errors";
import { emptyEmbeddingStorageStatus } from "@/lib/rag/storage-records";
import { DEFAULT_WORKSPACE_BRANDING } from "@/lib/workspace-branding";

import { LibraryClient } from "./library-client";

const push = nav.push;

function inShell(ui: ReactElement, identity = member) {
  return (
    <AppShell
      deleteConversation={async () => actionSuccess(null)}
      embeddingStorageStatus={emptyEmbeddingStorageStatus}
      identity={identity}
      initialConversations={[]}
      retrievalMode="keyword"
      retrievalReady
      workspace={DEFAULT_WORKSPACE_BRANDING}
    >
      {ui}
    </AppShell>
  );
}

const renderLibrary = (ui: ReactElement, identity = member) => render(inShell(ui, identity));

beforeEach(() => {
  setViewport(1440);
  window.history.replaceState(null, "", "/library");
});

afterEach(() => {
  cleanup();
  clearViewport();
  nav.search = "";
  push.mockClear();
  requestDocumentByQuestionAction.mockReset();
  loadDocumentAction.mockReset();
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

const documentRows = () =>
  within(screen.getByRole("table", { name: "Documents" })).getAllByRole("row").slice(1);

describe("LibraryClient", () => {
  it("lists the returned documents with counts on the chips", () => {
    renderLibrary(<LibraryClient documents={documents} />);
    expect(documentRows()).toHaveLength(3);
    expect(screen.getByRole("radio", { name: /^All/ })).toHaveTextContent("3");
    expect(screen.getByRole("radio", { name: /^HR/ })).toHaveTextContent("2");
  });

  it("recomputes chip counts from the query and hides zero chips", () => {
    renderLibrary(<LibraryClient documents={documents} />);
    fireEvent.change(screen.getByLabelText("Search titles and sections"), { target: { value: "paging" } });
    expect(screen.getByRole("radio", { name: /^All/ })).toHaveTextContent("1");
    expect(screen.getByRole("radio", { name: /Engineering/ })).toHaveTextContent("1");
    expect(screen.queryByRole("radio", { name: /^HR/ })).toBeNull();
  });

  it("filters rows by department", () => {
    renderLibrary(<LibraryClient documents={documents} />);
    fireEvent.click(screen.getByRole("radio", { name: /^HR/ }));
    expect(documentRows()).toHaveLength(2);
    expect(screen.queryByText("On-Call Rotation")).toBeNull();
  });

  it("requests a missing document once and shows Requested", async () => {
    requestDocumentByQuestionAction.mockResolvedValue({ ok: true, data: { requested: true } });
    renderLibrary(<LibraryClient documents={documents} />);
    fireEvent.change(screen.getByLabelText("Search titles and sections"), { target: { value: "zzz" } });
    expect(screen.getByText("Nothing you can read matches “zzz”")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Request this document" }));
    await waitFor(() => expect(screen.getByText("Requested")).toBeInTheDocument());
    expect(requestDocumentByQuestionAction).toHaveBeenCalledWith("zzz");
    expect(screen.queryByRole("button", { name: "Request this document" })).toBeNull();
  });

  it("keeps the request button when the request fails", async () => {
    requestDocumentByQuestionAction.mockResolvedValue({ ok: false, error: { code: "INTERNAL_ERROR", message: "x", retryable: true } });
    renderLibrary(<LibraryClient documents={documents} />);
    fireEvent.change(screen.getByLabelText("Search titles and sections"), { target: { value: "zzz" } });
    fireEvent.click(screen.getByRole("button", { name: "Request this document" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Couldn't send the request. Try again."));
    expect(screen.getByRole("button", { name: "Request this document" })).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "Clear search" }).at(-1)!);
    expect(documentRows()).toHaveLength(3);
  });

  it("opens a row's document in the reader beside the list, and the link keeps it", async () => {
    loadDocumentAction.mockResolvedValue(actionSuccess(handbook));
    renderLibrary(<LibraryClient documents={documents} />);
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
    renderLibrary(<LibraryClient documents={documents} />);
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

  it("beside a docked reader the table keeps its title column and lets Who can read go first", () => {
    renderLibrary(<LibraryClient documents={documents} />);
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
    renderLibrary(<LibraryClient documents={documents} />);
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
    renderLibrary(<LibraryClient documents={documents} />);
    const reader = screen.getByRole("complementary", { name: "Document" });
    expect(await within(reader).findByRole("heading", { level: 2, name: "Employee Handbook" })).toBeInTheDocument();
  });

  it("closes the reader when the URL stops naming the document", async () => {
    nav.search = "doc=d1";
    loadDocumentAction.mockResolvedValue(actionSuccess(handbook));
    const view = renderLibrary(<LibraryClient documents={documents} />);
    const reader = screen.getByRole("complementary", { name: "Document" });
    await within(reader).findByRole("heading", { level: 2, name: "Employee Handbook" });
    // The rail's Library link goes to a bare /library on the same page.
    nav.search = "";
    view.rerender(inShell(<LibraryClient documents={documents} />));
    expect(screen.queryByRole("complementary", { name: "Document" })).toBeNull();
  });

  it("the loading skeleton neither opens the linked document nor drops it from the URL", () => {
    nav.search = "doc=d1";
    window.history.replaceState(null, "", "/library?doc=d1");
    renderLibrary(<LibraryClient documents={[]} loading />);
    expect(screen.queryByRole("complementary", { name: "Document" })).toBeNull();
    expect(loadDocumentAction).not.toHaveBeenCalled();
    expect(window.location.search).toBe("?doc=d1");
  });

  it("expanded, the reader shows the details and asks about the document in a new chat beside it", async () => {
    loadDocumentAction.mockResolvedValue(actionSuccess(handbook));
    renderLibrary(<LibraryClient documents={documents} />);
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
    renderLibrary(<LibraryClient documents={documents} />);
    fireEvent.click(screen.getByRole("button", { name: "Leave Policy" }));
    const reader = screen.getByRole("complementary", { name: "Document" });
    expect(await within(reader).findByText("This document isn't available")).toBeInTheDocument();
  });

  it("shows the admin Index only to an admin", async () => {
    loadDocumentAction.mockResolvedValue(actionSuccess(handbook));
    renderLibrary(<LibraryClient documents={documents} />, admin);
    fireEvent.click(screen.getByRole("button", { name: "Employee Handbook" }));
    const reader = screen.getByRole("complementary", { name: "Document" });
    await within(reader).findByRole("heading", { level: 2, name: "Employee Handbook" });
    fireEvent.click(within(reader).getByRole("button", { name: "Expand" }));
    expect(within(reader).getByRole("button", { name: /^Index/ })).toBeInTheDocument();
  });

  it("renders the loading skeleton", () => {
    renderLibrary(<LibraryClient documents={[]} loading />);
    expect(screen.getByText("Loading documents")).toBeInTheDocument();
  });

  it("formats lowercase wire values for department and readers", () => {
    renderLibrary(
      <LibraryClient
        documents={[
          { id: "w1", title: "Payroll", department: "hr", readers: { kind: "roles", names: ["hr_manager", "manager"] }, effectiveDate: null, reviewBy: null, headings: [] },
        ]}
      />,
    );
    expect(screen.getByRole("radio", { name: /^HR/ })).toBeInTheDocument();
    expect(screen.getByText("HR managers, Managers")).toBeInTheDocument();
  });

  it("falls back to All when the selected department chip disappears", () => {
    renderLibrary(<LibraryClient documents={documents} />);
    fireEvent.click(screen.getByRole("radio", { name: /^HR/ }));
    fireEvent.change(screen.getByLabelText("Search titles and sections"), { target: { value: "paging" } });
    expect(screen.getByText("On-Call Rotation")).toBeInTheDocument();
    expect(screen.queryByText(/Nothing you can read matches/)).toBeNull();
  });

  it("shows a request failure only under the query that failed", async () => {
    requestDocumentByQuestionAction.mockResolvedValue({ ok: false, error: { code: "INTERNAL_ERROR", message: "x", retryable: true } });
    renderLibrary(<LibraryClient documents={documents} />);
    const search = screen.getByLabelText("Search titles and sections");
    fireEvent.change(search, { target: { value: "zzz" } });
    fireEvent.click(screen.getByRole("button", { name: "Request this document" }));
    await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());
    fireEvent.change(search, { target: { value: "yyy" } });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("offers no request for an empty library", () => {
    renderLibrary(<LibraryClient documents={[]} />);
    expect(screen.queryByRole("button", { name: "Request this document" })).toBeNull();
    expect(screen.queryByText(/matches/)).toBeNull();
  });
});
