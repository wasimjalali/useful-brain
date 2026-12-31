import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { actionSuccess } from "@/lib/rag/app-errors";
import { emptyEmbeddingStorageStatus } from "@/lib/rag/storage-records";
import { SAMPLE_WORKSPACE_BRANDING } from "@/lib/workspace-branding";
import type { ReaderDocumentView } from "@/lib/contracts/chat-view";

vi.mock("next/navigation", () => ({
  usePathname: () => "/sources",
  useSearchParams: () => new URLSearchParams(""),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useParams: () => ({}),
}));
vi.mock("next/dynamic", () => import("next/dist/api/app-dynamic"));
vi.mock("@/lib/theme", () => ({ useTheme: () => ({ choice: "system", resolved: "light", setChoice: vi.fn() }) }));

import { DocumentReader } from "@/components/chat/evidence/document-reader";

import { AppShell } from "./app-shell";
import { ShellPanel, useShell } from "./shell-context";
import { member } from "./test-support";

/** A window that can be resized: matchMedia answers for the current width and tells its listeners. */
let windowWidth: number;
const listeners = new Set<() => void>();
function resizeWindow(to: number) {
  windowWidth = to;
  act(() => listeners.forEach((listener) => listener()));
}

/** A layout jsdom doesn't have: sections are twice as tall in the sheet as in the docked panel. */
const VIEW_HEIGHT = 800;
const scrolled = new WeakMap<Element, number>();
const textWidth = () => (windowWidth >= 1200 ? 400 : 200);
const height = () => 400_000 / textWidth();
const scroller = () => document.querySelector("[data-section]")!.closest<HTMLElement>("[data-slot='scroll-area-viewport']")!;
const sectionTop = (part: number) => screen.getByText(`Words of part ${part}.`).getBoundingClientRect().top;

beforeEach(() => {
  windowWidth = 1500;
  activeN = null;
  listeners.clear();
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: (query: string) => ({
      get matches() {
        const max = /max-width:\s*(\d+)px/.exec(query);
        const min = /min-width:\s*(\d+)px/.exec(query);
        return (max ? windowWidth <= Number(max[1]) : true) && (min ? windowWidth >= Number(min[1]) : true);
      },
      addEventListener: (_: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
    }),
  });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.spyOn(Element.prototype, "clientWidth", "get").mockImplementation(textWidth);
  vi.spyOn(Element.prototype, "clientHeight", "get").mockImplementation(() => VIEW_HEIGHT);
  vi.spyOn(Element.prototype, "scrollTop", "get").mockImplementation(function (this: Element) {
    return scrolled.get(this) ?? 0;
  });
  vi.spyOn(Element.prototype, "scrollTop", "set").mockImplementation(function (this: Element, to: number) {
    scrolled.set(this, Math.max(0, to));
  });
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const view = this.closest("[data-slot='scroll-area-viewport']");
    const by = view?.scrollTop ?? 0;
    const section = this.closest<HTMLElement>("[data-section]");
    if (this === view) return new DOMRect(0, 0, textWidth(), VIEW_HEIGHT);
    if (!section) return new DOMRect(0, -by, textWidth(), 0);
    return new DOMRect(0, Number(section.dataset.section) * height() - by, textWidth(), height());
  });
});
afterEach(() => {
  Reflect.deleteProperty(window, "matchMedia");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

let activeN: number | null = null;
const doc: ReaderDocumentView = {
  title: "Onboarding Guide",
  fileName: "onboarding.md",
  readableBy: { label: "Everyone", everyone: true },
  owner: "HR",
  version: "3",
  effective: "Jan 2026",
  reviewBy: "Not set",
  reviewOverdue: false,
  sections: Array.from({ length: 10 }, (_, index) => ({
    heading: `Part ${index}`,
    text: `Words of part ${index}.`,
    marks: index === 6 ? [{ start: 0, end: 5, citation: 1 }] : [],
  })),
};

function Reader() {
  const shell = useShell();
  const [open, setOpen] = useState(true);
  return (
    <>
      <button onClick={() => setOpen((value) => !value)} type="button">
        Toggle reader
      </button>
      <ShellPanel label="Document" onClose={() => setOpen(false)} open={open}>
        <DocumentReader
          activeN={activeN}
          doc={doc}
          onClose={() => setOpen(false)}
          onExpandedChange={shell.panelDocked ? () => {} : undefined}
        />
      </ShellPanel>
    </>
  );
}

function renderReader() {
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
      <Reader />
    </AppShell>,
  );
}
function scrollTo(top: number) {
  scroller().scrollTop = top;
  fireEvent.scroll(scroller());
}
const panel = () => document.querySelector<HTMLElement>(".ub-panel");

describe("the side panel when the window crosses 1200px", () => {
  it("shows the reader again after the window is narrowed and widened", () => {
    renderReader();
    resizeWindow(900);
    expect(within(screen.getByRole("dialog", { name: "Document" })).getByText("Words of part 2.")).toBeInTheDocument();
    resizeWindow(1500);
    expect(screen.queryByRole("dialog", { name: "Document" })).toBeNull();
    expect(within(panel()!).getByRole("button", { name: "Close document" })).toBeInTheDocument();
    expect(within(panel()!).getByText("Words of part 2.")).toBeInTheDocument();
  });

  it("keeps the text being read where it was, narrower and back", () => {
    renderReader();
    // Halfway through part 2.
    scrollTo(2_500);
    expect(sectionTop(2)).toBe(-500);
    resizeWindow(900);
    expect(sectionTop(2)).toBe(-1_000);
    resizeWindow(1500);
    expect(sectionTop(2)).toBe(-500);
  });

  it("keeps the text being read in a cited document scrolled away from its citation", () => {
    activeN = 1;
    renderReader();
    scrollTo(2_500);
    resizeWindow(900);
    expect(sectionTop(2)).toBe(-1_000);
    resizeWindow(1500);
    expect(sectionTop(2)).toBe(-500);
  });

  it("opens a reopened document at its start", () => {
    renderReader();
    scrollTo(2_500);
    fireEvent.click(screen.getByRole("button", { name: "Toggle reader" }));
    fireEvent.click(screen.getByRole("button", { name: "Toggle reader" }));
    expect(scroller().scrollTop).toBe(0);
  });
});
