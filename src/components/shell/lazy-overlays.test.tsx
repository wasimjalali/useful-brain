import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { actionSuccess } from "@/lib/rag/app-errors";
import { emptyEmbeddingStorageStatus } from "@/lib/rag/storage-records";
import { SAMPLE_WORKSPACE_BRANDING } from "@/lib/workspace-branding";

const nav = vi.hoisted(() => ({ pathname: "/chat", search: "", push: vi.fn() }));

vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(nav.search),
  useRouter: () => ({ push: nav.push, replace: vi.fn(), refresh: vi.fn() }),
  useParams: () => ({}),
}));

// The app router's next/dynamic (React.lazy), as Next aliases it for app/ code; plain `next/dynamic` in Vitest is
// the pages-router loader, which never throws a failed load to an error boundary.
vi.mock("next/dynamic", () => import("next/dist/api/app-dynamic"));

vi.mock("@/lib/theme", () => ({ useTheme: () => ({ choice: "system", resolved: "light", setChoice: vi.fn() }) }));

// The overlays' code arrives only when a test lets it: search's import waits on a gate, settings' import fails while
// `settingsFails` is set. That is the chunk fetch next/dynamic makes in the browser.
const chunks = vi.hoisted(() => {
  let release!: () => void;
  const search = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { search, releaseSearch: () => release(), settingsFails: 0 };
});

vi.mock("@/components/search/search-host", async (importOriginal) => {
  await chunks.search;
  return importOriginal();
});

vi.mock("./settings-host", async (importOriginal) => {
  if (chunks.settingsFails > 0) {
    chunks.settingsFails -= 1;
    throw new Error("Loading chunk settings-host failed.");
  }
  return importOriginal();
});

import { ChatComposer } from "@/components/chat/chat-composer";

import { AppShell } from "./app-shell";
import { prefetchSettings } from "./lazy-overlays";
import { modalLayerOpen } from "./shortcuts";
import { member } from "./test-support";

const onSend = vi.fn();

function shell() {
  return (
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
      <ChatComposer onChange={() => {}} onSend={onSend} pending={false} placeholder="Ask" value="Draft question" />
    </AppShell>
  );
}

function press(key: string, init: KeyboardEventInit, target: Element) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
}

/** The loading window search opens as before its code arrives. */
function pendingSearch() {
  const dialog = screen.getByRole("dialog", { name: "Search" });
  expect(dialog).toHaveTextContent("Loading");
  expect(screen.queryByRole("combobox")).toBeNull();
  return dialog;
}

beforeEach(() => {
  nav.search = "";
  nav.push.mockClear();
  onSend.mockClear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

// In order: the search chunk stays pending until the last search test releases it.
describe("search while its code is loading", () => {
  it("opens at once on Ctrl+K and takes the keyboard from the composer", () => {
    render(shell());
    const composer = screen.getByLabelText("Question");
    composer.focus();
    expect(press("k", { ctrlKey: true }, composer).defaultPrevented).toBe(true);

    const dialog = pendingSearch();
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
    expect(modalLayerOpen()).toBe(true);

    // Typing goes to the focused window, not the composer: Enter sends nothing, and Ctrl+N (a modal is open) does nothing.
    press("a", {}, document.activeElement as Element);
    press("Enter", {}, document.activeElement as Element);
    press("n", { ctrlKey: true }, document.activeElement as Element);
    expect(composer).not.toHaveFocus();
    expect(onSend).not.toHaveBeenCalled();
    expect(nav.push).not.toHaveBeenCalled();
  });

  it("closes on Escape and gives focus back to the opener", () => {
    render(shell());
    const trigger = screen.getByRole("button", { name: /Search/ });
    trigger.focus();
    fireEvent.click(trigger);
    pendingSearch();

    fireEvent.keyDown(document.activeElement as HTMLElement, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Search" })).toBeNull();
    expect(trigger).toHaveFocus();
  });

  it("closes on Ctrl+K pressed again", () => {
    render(shell());
    const composer = screen.getByLabelText("Question");
    composer.focus();
    press("k", { ctrlKey: true }, composer);
    pendingSearch();

    expect(press("k", { ctrlKey: true }, document.activeElement as Element).defaultPrevented).toBe(true);
    expect(screen.queryByRole("dialog", { name: "Search" })).toBeNull();
    expect(composer).toHaveFocus();
  });

  it("becomes the real search when the code arrives, with focus in its field", async () => {
    render(shell());
    const trigger = screen.getByRole("button", { name: /Search/ });
    trigger.focus();
    fireEvent.click(trigger);
    pendingSearch();

    chunks.releaseSearch();
    const field = await screen.findByRole("combobox");
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(screen.getByRole("dialog", { name: "Search" })).toContainElement(field);
    expect(field).toHaveFocus();

    fireEvent.keyDown(field, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Search" })).toBeNull();
    expect(trigger).toHaveFocus();
  });
});

describe("settings after a failed load", () => {
  it("drops a failed prefetch with a warning instead of an unhandled rejection", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    chunks.settingsFails = 1;
    prefetchSettings();
    await vi.waitFor(() => expect(warn).toHaveBeenCalledOnce());
    expect(String(warn.mock.calls[0][0])).toContain("prefetching settings failed");
    expect(chunks.settingsFails).toBe(0);
  });

  it("loads again on the next open after the first load fails", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(window.history, "replaceState").mockImplementation(() => {});
    chunks.settingsFails = 1;
    nav.search = "settings=1";
    const view = render(shell());
    expect(screen.getByRole("dialog", { name: "Settings" })).toHaveTextContent("Loading");

    // The failed load closes the overlay through its OverlayBoundary and says so.
    expect(await screen.findByText("Couldn't open settings. Reload and try again.")).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Settings" })).toBeNull();
    expect(error).toHaveBeenCalledWith("Useful Brain: settings crashed and was closed.", expect.any(Error));

    nav.search = "";
    view.rerender(shell());
    nav.search = "settings=1";
    view.rerender(shell());
    expect(await screen.findByRole("button", { name: "Close settings" })).toBeInTheDocument();
    expect(chunks.settingsFails).toBe(0);
  });
});
