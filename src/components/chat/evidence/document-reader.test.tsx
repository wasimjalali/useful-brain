import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { focusAs } from "@/test/focus";
import { AppShell } from "@/components/shell/app-shell";
import { ShellPanel } from "@/components/shell/shell-context";
import { member } from "@/components/shell/test-support";
import { actionSuccess } from "@/lib/rag/app-errors";
import { emptyEmbeddingStorageStatus } from "@/lib/rag/storage-records";
import { SAMPLE_WORKSPACE_BRANDING } from "@/lib/workspace-branding";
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
        <DocumentReader activeN={null} doc={doc} onCopyLink={() => {}} onAsk={onAsk} onClose={() => setOpen(false)} />
      </ShellPanel>
    </>
  );
}

async function openSheet(onAsk = () => {}) {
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
      <Reader onAsk={onAsk} />
    </AppShell>,
  );
  const opener = screen.getByRole("button", { name: "Open reader" });
  opener.focus();
  await act(async () => fireEvent.click(opener));
  return screen.getByRole("dialog", { name: "Document" });
}

// Radix starts listening for outside presses, and settles a press, on a timer.
const tick = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

/** A mouse press with every event Radix's outside-press check reads. */
async function press(element: Element) {
  await tick();
  await act(async () => {
    fireEvent.pointerDown(element, { button: 0, pointerType: "mouse" });
    fireEvent.mouseDown(element);
    fireEvent.pointerUp(element);
    fireEvent.mouseUp(element);
    fireEvent.click(element);
  });
  await tick();
}

describe("the reader as a sheet, below 1200px", () => {
  it("stays open through a mouse pick in More and Contents, and a press on the scrim closes it", async () => {
    const sheet = await openSheet();
    await press(within(sheet).getByRole("button", { name: "More" }));
    await press(screen.getByRole("menuitem", { name: "Copy link" }));
    expect(screen.queryByRole("menu")).toBeNull();
    expect(sheet).toBeInTheDocument();

    await press(within(sheet).getByRole("button", { name: "Contents" }));
    await press(within(screen.getByRole("dialog", { name: "Contents" })).getByRole("button", { name: "First week" }));
    expect(screen.queryByRole("dialog", { name: "Contents" })).toBeNull();
    expect(sheet).toBeInTheDocument();

    await press(document.querySelector('[data-slot="sheet-overlay"]')!);
    expect(screen.queryByRole("dialog", { name: "Document" })).toBeNull();
  });

  it.each(["More", "Contents"])("shows no hint when Escape closes %s after a mouse open, so one more closes the sheet", async (name) => {
    const sheet = await openSheet();
    const button = within(sheet).getByRole("button", { name });
    // Chrome calls the focus a menu hands back visible, even after a mouse open.
    const matches = button.matches.bind(button);
    button.matches = ((selector: string) => selector === ":focus-visible" || matches(selector)) as typeof button.matches;
    await press(button);
    const escape = async () => {
      await act(async () => fireEvent.keyDown(document.activeElement!, { key: "Escape" }));
      await tick();
    };
    await escape();
    expect(button).toHaveFocus();
    expect(screen.queryByRole("tooltip")).toBeNull();
    await escape();
    expect(screen.queryByRole("dialog", { name: "Document" })).toBeNull();
  });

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
