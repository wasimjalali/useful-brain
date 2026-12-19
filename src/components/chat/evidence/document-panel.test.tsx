// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

import { AppShell } from "@/components/shell/app-shell";
import { admin, clearViewport, member, setViewport } from "@/components/shell/test-support";
import { actionSuccess } from "@/lib/rag/app-errors";
import { emptyEmbeddingStorageStatus } from "@/lib/rag/storage-records";
import { DEFAULT_WORKSPACE_BRANDING } from "@/lib/workspace-branding";

import { DocumentPanel } from "./document-panel";

const handbook: DocumentResponse = {
  id: "d1",
  title: "Employee Handbook",
  version: "3.1",
  effectiveDate: "2026-01-01",
  ownerDepartment: "hr",
  readers: { kind: "everyone", names: [] },
  sections: [{ heading: "Working hours", text: "Core hours run from ten to four." }],
};

function renderPanel(identity = member, onClose = vi.fn()) {
  render(
    <AppShell
      deleteConversationAction={async () => actionSuccess(null)}
      embeddingStorageStatus={emptyEmbeddingStorageStatus}
      identity={identity}
      initialConversations={[]}
      retrievalMode="keyword"
      retrievalReady
      workspace={DEFAULT_WORKSPACE_BRANDING}
    >
      <DocumentPanel documentId="d1" onClose={onClose} title="Employee Handbook" />
    </AppShell>,
  );
  return { onClose, reader: () => screen.getByRole("complementary", { name: "Document" }) };
}

beforeEach(() => setViewport(1440));
afterEach(() => {
  cleanup();
  clearViewport();
  nav.push.mockClear();
  loadDocumentAction.mockReset();
});

describe("DocumentPanel", () => {
  it("shows the title while it loads, then the document read with the viewer's rights", async () => {
    let resolve: (value: unknown) => void = () => {};
    loadDocumentAction.mockReturnValue(new Promise((r) => (resolve = r)));
    const { reader } = renderPanel();
    expect(within(reader()).getAllByText("Employee Handbook").length).toBeGreaterThan(0);
    expect(loadDocumentAction).toHaveBeenCalledWith({ documentId: "d1" });
    resolve(actionSuccess(handbook));
    expect(await within(reader()).findByText("Core hours run from ten to four.")).toBeInTheDocument();
  });

  it("says a document the viewer can't read isn't available", async () => {
    loadDocumentAction.mockResolvedValue({ ok: false, error: { code: "NOT_FOUND", message: "x", retryable: false } });
    const { reader } = renderPanel(admin);
    expect(await within(reader()).findByText("This document isn't available")).toBeInTheDocument();
  });

  it("says so when the load fails", async () => {
    loadDocumentAction.mockRejectedValue(new Error("offline"));
    const { reader } = renderPanel();
    expect(await within(reader()).findByText("The document could not be loaded")).toBeInTheDocument();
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

  it("gives an admin the Index", async () => {
    loadDocumentAction.mockResolvedValue(actionSuccess(handbook));
    const { reader } = renderPanel(admin);
    await within(reader()).findByText("Core hours run from ten to four.");
    fireEvent.click(within(reader()).getByRole("button", { name: "Expand" }));
    expect(within(reader()).getByRole("button", { name: /^Index/ })).toBeInTheDocument();
  });
});
