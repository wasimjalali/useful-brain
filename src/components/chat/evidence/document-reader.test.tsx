import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { focusAs } from "@/test/focus";
import { AppShell } from "@/components/shell/app-shell";
import { ShellPanel } from "@/components/shell/shell-context";
import { member } from "@/components/shell/test-support";
import { actionSuccess } from "@/lib/rag/app-errors";
import { emptyEmbeddingStorageStatus } from "@/lib/rag/storage-records";
import { DEFAULT_WORKSPACE_BRANDING } from "@/lib/workspace-branding";
import type { ReaderDocumentView } from "@/lib/contracts/chat-view";

import { DocumentReader } from "./document-reader";

vi.mock("next/navigation", () => ({
  usePathname: () => "/sources",
  useSearchParams: () => new URLSearchParams(""),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useParams: () => ({}),
}));
vi.mock("next/dynamic", () => import("next/dist/api/app-dynamic"));
vi.mock("@/lib/theme", () => ({ useTheme: () => ({ choice: "system", resolved: "light", setChoice: vi.fn() }) }));

/** A window below 1200px, where the reader is the sheet. */
beforeEach(() => {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: (query: string) => {
      const max = /max-width:\s*(\d+)px/.exec(query);
      const min = /min-width:\s*(\d+)px/.exec(query);
      return {
        matches: (max ? 1100 <= Number(max[1]) : true) && (min ? 1100 >= Number(min[1]) : true),
        addEventListener() {},
        removeEventListener() {},
      };
    },
  });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  Reflect.deleteProperty(window, "matchMedia");
  vi.unstubAllGlobals();
});

const doc: ReaderDocumentView = {
  title: "Onboarding Guide",
  fileName: "onboarding.md",
  readableBy: { label: "Everyone", everyone: true },
  owner: "HR",
  version: "3",
  effective: "Jan 2026",
  reviewBy: "Not set",
  reviewOverdue: false,
  sections: [
    { heading: "First day", text: "Collect your badge.", marks: [] },
    { heading: "First week", text: "Meet your team.", marks: [] },
  ],
};

function Reader({ onAsk }: { onAsk: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)} type="button">
        Open reader
      </button>
      <ShellPanel label="Document" onClose={() => setOpen(false)} open={open}>
        <DocumentReader activeN={null} doc={doc} onAsk={onAsk} onClose={() => setOpen(false)} />
      </ShellPanel>
    </>
  );
}

async function openSheet(onAsk = () => {}) {
  render(
    <AppShell
      deleteConversation={async () => actionSuccess(null)}
      embeddingStorageStatus={emptyEmbeddingStorageStatus}
      identity={member}
      initialConversations={[]}
      retrievalMode="keyword"
      retrievalReady
      workspace={DEFAULT_WORKSPACE_BRANDING}
    >
      <Reader onAsk={onAsk} />
    </AppShell>,
  );
  const opener = screen.getByRole("button", { name: "Open reader" });
  opener.focus();
  await act(async () => fireEvent.click(opener));
  return screen.getByRole("dialog", { name: "Document" });
}

describe("the reader as a sheet, below 1200px", () => {
  it("offers Ask about this", async () => {
    const onAsk = vi.fn();
    const sheet = await openSheet(onAsk);
    fireEvent.click(within(sheet).getByRole("button", { name: "Ask about this" }));
    expect(onAsk).toHaveBeenCalledOnce();
  });

  it("opens on the text with no hint showing, and one Escape closes it", async () => {
    const sheet = await openSheet();
    expect(within(sheet).getByRole("article")).toHaveFocus();
    expect(screen.queryByRole("tooltip")).toBeNull();
    await act(async () => fireEvent.keyDown(document.activeElement!, { key: "Escape" }));
    expect(screen.queryByRole("dialog", { name: "Document" })).toBeNull();
  });

  it("says what each header button does", async () => {
    const sheet = await openSheet();
    for (const name of ["Ask about this", "Contents", "Close document"]) {
      focusAs("keyboard", within(sheet).getByRole("button", { name }));
      expect(screen.getByRole("tooltip")).toHaveTextContent(name);
    }
  });
});
