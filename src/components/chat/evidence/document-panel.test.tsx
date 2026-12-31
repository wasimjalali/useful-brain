// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState, type ComponentProps } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { DocumentResponse } from "@/lib/contracts/library";

const nav = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/admin/sources",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: nav.push, replace: vi.fn(), refresh: vi.fn() }),
  useParams: () => ({}),
}));
const loadDocumentAction = vi.fn();
vi.mock("@/app/chat-actions", () => ({
  loadDocumentAction: (input: { documentId: string }) => loadDocumentAction(input),
}));

import { fetchDocumentReader, fetchReaderIndex } from "@/components/chat/late-parts";
import { AppShell } from "@/components/shell/app-shell";
import { admin, clearViewport, member, setViewport } from "@/components/shell/test-support";
import { actionSuccess } from "@/lib/rag/app-errors";
import { emptyEmbeddingStorageStatus } from "@/lib/rag/storage-records";
import { SAMPLE_WORKSPACE_BRANDING } from "@/lib/workspace-branding";

import { DocumentPanel } from "./document-panel";

const handbook: DocumentResponse = {
  id: "d1",
  title: "Employee Handbook",
  version: "3.1",
  effectiveDate: "2026-01-01",
  reviewBy: null,
  ownerDepartment: "hr",
  fileName: "employee-handbook.md",
  readers: { kind: "everyone", names: [] },
  hasOriginal: false,
  sections: [{ heading: "Working hours", text: "Core hours run from ten to four." }],
};

function renderPanel(identity = member, onClose = vi.fn(), readDraft?: ComponentProps<typeof DocumentPanel>["readDraft"]) {
  render(
    <AppShell
      canInvite={false}
      connectedApps={null}
      deleteConversation={async () => actionSuccess(null)}
      embeddingStorageStatus={emptyEmbeddingStorageStatus}
      identity={identity}
      initialConversations={[]}
      retrievalMode="keyword"
      retrievalReady
      workspace={SAMPLE_WORKSPACE_BRANDING}
    >
      <DocumentPanel documentId="d1" onClose={onClose} readDraft={readDraft} title="Employee Handbook" />
    </AppShell>,
  );
  return { onClose, reader: () => screen.getByRole("complementary", { name: "Document" }) };
}

/** A page with a button that opens the panel, as a Sources row title does. */
function Opener() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)} type="button">
        Open handbook
      </button>
      {open ? <DocumentPanel documentId="d1" onClose={() => setOpen(false)} title="Employee Handbook" /> : null}
    </>
  );
}

function renderOpener() {
  render(
    <AppShell
      canInvite={false}
      connectedApps={null}
      deleteConversation={async () => actionSuccess(null)}
      embeddingStorageStatus={emptyEmbeddingStorageStatus}
      identity={member}
      initialConversations={[]}
      retrievalMode="keyword"
      retrievalReady
      workspace={SAMPLE_WORKSPACE_BRANDING}
    >
      <Opener />
    </AppShell>,
  );
  const opener = screen.getByRole("button", { name: "Open handbook" });
  opener.focus();
  fireEvent.click(opener);
  return opener;
}

beforeEach(() => setViewport(1440));
afterEach(() => {
  cleanup();
  clearViewport();
  nav.push.mockClear();
  loadDocumentAction.mockReset();
});

// The panel's reader is a late part. Fetched first, it draws with the panel, as on a page that has warmed it.
beforeAll(() => Promise.all([fetchDocumentReader(), fetchReaderIndex()]));

describe("DocumentPanel", () => {
  it("shows the title while it loads, then the document read with the viewer's rights", async () => {
    let resolve: (value: unknown) => void = () => {};
    loadDocumentAction.mockReturnValue(new Promise((r) => (resolve = r)));
    const { reader } = renderPanel();
    expect(within(reader()).getAllByText("Employee Handbook").length).toBeGreaterThan(0);
    expect(loadDocumentAction).toHaveBeenCalledWith({ documentId: "d1" });
    resolve(actionSuccess(handbook));
    expect(await within(reader()).findByText("Core hours run from ten to four.")).toBeInTheDocument();
    // With no citations to tab to, the text itself takes focus so the keyboard can scroll it.
    expect(within(reader()).getByRole("article", { name: "Employee Handbook" })).toHaveAttribute("tabindex", "0");
  });

  it("says a document the viewer can't read isn't available", async () => {
    loadDocumentAction.mockResolvedValue({ ok: false, error: { code: "NOT_FOUND", message: "x", retryable: false } });
    const { reader } = renderPanel(admin);
    expect(await within(reader()).findByText("This document isn't available")).toBeInTheDocument();
    expect(within(reader()).getAllByRole("button").map((button) => button.getAttribute("aria-label"))).toEqual(["Close document"]);
    expect(within(reader()).getByRole("article")).toHaveAttribute("tabindex", "-1");
  });

  it("can still be collapsed when it was expanded before it turned out unavailable", async () => {
    let refuse: (value: unknown) => void = () => {};
    loadDocumentAction.mockReturnValue(new Promise((r) => (refuse = r)));
    const { reader } = renderPanel();
    fireEvent.click(within(reader()).getByRole("button", { name: "Expand" }));
    refuse({ ok: false, error: { code: "NOT_FOUND", message: "x", retryable: false } });
    await within(reader()).findByText("This document isn't available");
    fireEvent.click(within(reader()).getByRole("button", { name: "Collapse" }));
    expect(within(reader()).getAllByRole("button")).toHaveLength(1);
  });

  it("in a sheet the text has focus without a ring until focus comes back to it", async () => {
    setViewport(1100);
    loadDocumentAction.mockResolvedValue(actionSuccess(handbook));
    renderPanel();
    const text = within(await screen.findByRole("dialog")).getByRole("article");
    expect(text).toHaveFocus();
    // The ring's class, and what holds it back (reader.css).
    expect(text).toHaveClass("ub-ring-inset");
    expect(text).toHaveAttribute("data-opened");
    fireEvent.blur(text);
    expect(text).not.toHaveAttribute("data-opened");
  });

  it("says so when the load fails", async () => {
    loadDocumentAction.mockRejectedValue(new Error("offline"));
    const { reader } = renderPanel();
    expect(await within(reader()).findByText("The document could not be loaded")).toBeInTheDocument();
  });

  it("reads again on Retry", async () => {
    loadDocumentAction.mockResolvedValueOnce({ ok: false, error: { code: "INTERNAL_ERROR", message: "x", retryable: true } });
    loadDocumentAction.mockResolvedValueOnce(actionSuccess(handbook));
    const { reader } = renderPanel();
    const retry = await within(reader()).findByRole("button", { name: "Retry" });
    retry.focus();
    fireEvent.click(retry);
    // The button is gone, so focus stays in the reader, not the page body.
    expect(reader()).toContainElement(document.activeElement as HTMLElement);
    expect(await within(reader()).findByText("Core hours run from ten to four.")).toBeInTheDocument();
  });

  it("offers Sign in when the session ended", async () => {
    loadDocumentAction.mockResolvedValue({ ok: false, error: { code: "AUTH_REQUIRED", message: "x", retryable: false } });
    const { reader } = renderPanel();
    expect(await within(reader()).findByRole("button", { name: "Sign in" })).toBeInTheDocument();
    expect(reader()).toHaveTextContent("Your session has ended. Sign in to continue.");
  });

  it("expands to its details, asks about it in a new chat and closes", async () => {
    loadDocumentAction.mockResolvedValue(actionSuccess(handbook));
    const { reader, onClose } = renderPanel();
    await within(reader()).findByText("Core hours run from ten to four.");
    fireEvent.click(within(reader()).getByRole("button", { name: "Expand" }));
    expect(within(reader()).getByRole("complementary", { name: "About this document" })).toHaveTextContent("1 Jan 2026");
    // Members get no Index.
    expect(within(reader()).queryByRole("button", { name: /^Index/ })).toBeNull();
    fireEvent.click(within(reader()).getByRole("button", { name: "Ask about this" }));
    expect(nav.push).toHaveBeenCalledWith("/chat?scope=d1");
    fireEvent.click(within(reader()).getByRole("button", { name: "Close document" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("shows a draft's copy, with the text as text, and offers no chat about it", async () => {
    const text = "Read from a scan <img src=x onerror=alert(1)>";
    const readDraft = vi.fn(async () =>
      actionSuccess({ readable: true as const, document: { ...handbook, sections: [{ heading: "Page 1", text }, { heading: "Fire exits", text: "" }] } }),
    );
    const { reader } = renderPanel(admin, vi.fn(), readDraft);
    expect(await within(reader()).findByText(/Read from a scan/)).toBeInTheDocument();
    expect(reader().querySelector("img")).toBeNull();
    // Only the heading with nothing under it says so.
    expect(within(reader()).getByText("Not searched").closest("section")).toHaveTextContent("Fire exits");
    expect(readDraft).toHaveBeenCalledOnce();
    expect(loadDocumentAction).not.toHaveBeenCalled();
    fireEvent.click(within(reader()).getByRole("button", { name: "Expand" }));
    expect(within(reader()).queryByRole("button", { name: "Ask about this" })).toBeNull();
  });

  it("says a draft's text is only for the file's readers", async () => {
    const { reader } = renderPanel(admin, vi.fn(), async () => actionSuccess({ readable: false as const }));
    expect(await within(reader()).findByText("The text is only shown to this file's readers")).toBeInTheDocument();
  });

  it("gives an admin the Index", async () => {
    loadDocumentAction.mockResolvedValue(actionSuccess(handbook));
    const { reader } = renderPanel(admin);
    await within(reader()).findByText("Core hours run from ten to four.");
    fireEvent.click(within(reader()).getByRole("button", { name: "Expand" }));
    expect(within(reader()).getByRole("button", { name: /^Index/ })).toBeInTheDocument();
  });

  it("returns focus to its opener when Close takes the focused control away, docked or expanded", async () => {
    loadDocumentAction.mockResolvedValue(actionSuccess(handbook));
    const opener = renderOpener();
    const reader = () => screen.getByRole("complementary", { name: "Document" });
    await within(reader()).findByText("Core hours run from ten to four.");
    const close = within(reader()).getByRole("button", { name: "Close document" });
    close.focus();
    fireEvent.click(close);
    await waitFor(() => expect(opener).toHaveFocus());

    fireEvent.click(opener);
    await within(reader()).findByText("Core hours run from ten to four.");
    // Expanding re-registers the panel from inside it: the opener stays the row's button.
    const expand = within(reader()).getByRole("button", { name: "Expand" });
    expand.focus();
    fireEvent.click(expand);
    await within(reader()).findByRole("complementary", { name: "About this document" });
    within(reader()).getByRole("button", { name: "Close document" }).focus();
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("complementary", { name: "Document" })).toBeNull());
    expect(opener).toHaveFocus();
  });
});
