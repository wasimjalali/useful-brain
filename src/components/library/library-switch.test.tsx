import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => import("@/components/shell/test-router"));
vi.mock("@/app/library-actions", () => ({ markOutcomesSeenAction: vi.fn(), requestDocumentByQuestionAction: vi.fn() }));
vi.mock("@/app/chat-actions", () => ({ loadDocumentAction: () => new Promise(() => {}) }));

import { AppShell } from "@/components/shell/app-shell";
import { TestApp } from "@/components/shell/test-router";
import { clearViewport, member } from "@/components/shell/test-support";
import type { LibraryDocument } from "@/lib/contracts/library";
import { emptyEmbeddingStorageStatus } from "@/lib/rag/storage-records";
import { actionSuccess } from "@/lib/rag/app-errors";
import { SAMPLE_WORKSPACE_BRANDING } from "@/lib/workspace-branding";

import { LibraryClient } from "./library-client";

const document_ = (id: string, title: string): LibraryDocument => ({
  id,
  title,
  department: "HR",
  headings: [],
  effectiveDate: "2026-02-01",
  reviewBy: null,
  readers: { kind: "everyone", names: [] },
});

beforeEach(clearViewport);

it("opening another document doesn't cancel the page on its way", async () => {
  let arrive: (page: ReactNode) => void = () => {};
  const chat = new Promise<ReactNode>((resolve) => (arrive = resolve));
  const documents = [document_("d1", "Handbook"), document_("d2", "Travel policy")];
  render(
    <TestApp
      pages={(href) => (href.startsWith("/chat") ? chat : <LibraryClient documents={documents} requests={[]} />)}
      shell={(children) => (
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
          {children}
        </AppShell>
      )}
      start="/library?doc=d1"
    />,
  );
  await act(async () => void fireEvent.click(screen.getByRole("link", { name: /New chat/ })));
  await act(async () => void fireEvent.click(screen.getByRole("button", { name: /Travel policy/ })));
  await act(async () => arrive(<p>the new chat</p>));
  expect(screen.getByText("the new chat")).toBeInTheDocument();
  expect(`${window.location.pathname}${window.location.search}`).toBe("/chat");
});
