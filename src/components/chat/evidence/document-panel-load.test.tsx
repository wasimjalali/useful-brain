// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  usePathname: () => "/admin/sources",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useParams: () => ({}),
}));
vi.mock("@/app/chat-actions", () => ({ loadDocumentAction: () => new Promise(() => {}) }));
// The reader's code can't be fetched (offline, a deploy).
vi.mock("./document-reader", () => {
  throw new Error("Loading chunk document-reader failed.");
});

import { AppShell } from "@/components/shell/app-shell";
import { member } from "@/components/shell/test-support";
import { actionSuccess } from "@/lib/rag/app-errors";
import { emptyEmbeddingStorageStatus } from "@/lib/rag/storage-records";
import { SAMPLE_WORKSPACE_BRANDING } from "@/lib/workspace-branding";

import { DocumentPanel } from "./document-panel";

afterEach(cleanup);

it("closes only the panel, with a toast, when the reader's code can't be fetched", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const onClose = vi.fn();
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
      <p>The page beside it</p>
      <DocumentPanel documentId="d1" onClose={onClose} title="Employee Handbook" />
    </AppShell>,
  );
  expect(await screen.findByText("Couldn't open the document panel. Reload and try again.")).toBeInTheDocument();
  expect(onClose).toHaveBeenCalled();
  expect(screen.getByText("The page beside it")).toBeInTheDocument();
});
