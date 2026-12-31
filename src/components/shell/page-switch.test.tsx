import { readdirSync } from "node:fs";
import path from "node:path";

import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => import("./test-router"));
vi.mock("next/dynamic", () => import("next/dist/api/app-dynamic"));
const fullLoad = vi.hoisted(() => vi.fn());
vi.mock("@/lib/full-load", () => ({ fullLoad }));
vi.mock("@/lib/theme", () => ({ useTheme: () => ({ choice: "system", resolved: "light", setChoice: vi.fn() }) }));

import { recallChat, rememberChat } from "@/components/chat/chat-memory";
import { actionSuccess } from "@/lib/rag/app-errors";
import { emptyEmbeddingStorageStatus } from "@/lib/rag/storage-records";
import { SAMPLE_WORKSPACE_BRANDING } from "@/lib/workspace-branding";

import { AppShell, SLOW_PAGE_MS } from "./app-shell";
import { markPagesChanged, takeRefresh } from "./page-freshness";
import { useShell } from "./shell-context";
import { refreshed, TestApp, travel } from "./test-router";
import { admin, clearViewport, member, pickInChatMenu } from "./test-support";

const chats = [{ id: "c1", title: "Parental leave", createdAt: Date.now(), updatedAt: Date.now() }];

function shellOf(identity: typeof member | null = member) {
  const Shell = (children: ReactNode) => (
    <AppShell
      canInvite={false}
      connectedApps={null}
      deleteConversation={async () => actionSuccess(null)}
      embeddingStorageStatus={emptyEmbeddingStorageStatus}
      identity={identity}
      initialConversations={chats}
      retrievalMode="keyword"
      retrievalReady
      workspace={SAMPLE_WORKSPACE_BRANDING}
    >
      {children}
    </AppShell>
  );
  return Shell;
}

const rail = () => document.querySelector("#app-rail") as HTMLElement;
const open = (name: string | RegExp) => act(async () => void fireEvent.click(within(rail()).getByRole("link", { name })));

beforeEach(() => {
  takeRefresh("/nowhere");
  window.sessionStorage.clear();
  refreshed.mockClear();
  fullLoad.mockClear();
  clearViewport();
});
afterEach(() => vi.useRealTimers());

describe("switching pages", () => {
  it("has no loading.tsx over or under the workspace: its fallback paints first and delays the page by 300 ms", () => {
    const files = readdirSync(path.join(process.cwd(), "src/app/(app)"), { recursive: true }).map(String);
    expect(files.filter((file) => path.basename(file) === "loading.tsx")).toEqual([]);
    expect(readdirSync(path.join(process.cwd(), "src/app"))).not.toContain("loading.tsx");
  });

  it("keeps the page being left whole until the next one is ready, and never paints a loading state", async () => {
    vi.useFakeTimers();
    let arrive: (page: ReactNode) => void = () => {};
    const library = new Promise<ReactNode>((resolve) => (arrive = resolve));
    render(<TestApp pages={(href) => (href === "/library" ? library : <p>the chat</p>)} shell={shellOf()} start="/chat" />);

    const busy = vi.fn();
    const observer = new MutationObserver(() => document.querySelector("[aria-busy]") && busy());
    observer.observe(document.body, { attributes: true, childList: true, subtree: true });

    await open("Library");
    expect(screen.getByText("the chat")).toBeVisible();
    // The rail answers the click before the page does.
    expect(within(rail()).getByRole("link", { name: "Library" })).toHaveAttribute("aria-current", "page");
    await act(async () => vi.advanceTimersByTime(SLOW_PAGE_MS - 50));
    expect(screen.getByText("the chat")).toBeVisible();
    await act(async () => arrive(<p>the library</p>));
    expect(screen.getByText("the library")).toBeVisible();
    expect(screen.queryByText("the chat")).toBeNull();
    await act(async () => vi.advanceTimersByTime(SLOW_PAGE_MS * 2));
    observer.disconnect();
    expect(busy).not.toHaveBeenCalled();
  });

  it("shows the next page's skeleton once a switch is slow, then the page", async () => {
    vi.useFakeTimers();
    let arrive: (page: ReactNode) => void = () => {};
    const library = new Promise<ReactNode>((resolve) => (arrive = resolve));
    render(<TestApp pages={(href) => (href === "/library" ? library : <p>the chat</p>)} shell={shellOf()} start="/chat" />);
    await open("Library");
    await act(async () => vi.advanceTimersByTime(SLOW_PAGE_MS));
    expect(document.querySelector(".ub-stage [aria-busy]")).toBeInTheDocument();
    expect(screen.getByText("the chat").closest(".ub-page")).toHaveAttribute("data-replaced");
    await act(async () => arrive(<p>the library</p>));
    expect(document.querySelector(".ub-stage [aria-busy]")).toBeNull();
    expect(screen.getByText("the library").closest(".ub-page")).not.toHaveAttribute("data-replaced");
  });

  it("never covers the blank chat New chat already shows, however slow its page is", async () => {
    vi.useFakeTimers();
    const pages = (href: string) => (href === "/chat" ? new Promise<ReactNode>(() => {}) : <p>the chat</p>);
    render(<TestApp pages={pages} shell={shellOf()} start="/chat/c1" />);
    await open(/New chat/);
    await act(async () => vi.advanceTimersByTime(SLOW_PAGE_MS * 2));
    expect(document.querySelector(".ub-stage [aria-busy]")).toBeNull();
    expect(screen.getByText("the chat").closest(".ub-page")).not.toHaveAttribute("data-replaced");
  });

  it("shows the skeleton for a chat picked while New chat's blank page is still on its way", async () => {
    vi.useFakeTimers();
    // Opened at another query of the chat, so its row's bare address isn't a page the router kept.
    const pages = (href: string) => (href === "/chat/c1?doc=d1" ? <p>the chat</p> : new Promise<ReactNode>(() => {}));
    render(<TestApp pages={pages} shell={shellOf()} start="/chat/c1?doc=d1" />);
    await open(/New chat/);
    await open("Parental leave");
    await act(async () => vi.advanceTimersByTime(SLOW_PAGE_MS));
    expect(document.querySelector(".ub-stage [aria-busy]")).toBeInTheDocument();
  });

  it("reads a page again on its next visit after this tab changed something, once", async () => {
    let version = 0;
    const pages = vi.fn((href: string) => (href === "/library" ? <p>library v{(version += 1)}</p> : <p>the chat</p>));
    render(<TestApp pages={pages} shell={shellOf()} start="/chat" />);
    await open("Library");
    expect(screen.getByText("library v1")).toBeInTheDocument();
    await open(/New chat/);
    await open("Library");
    expect(screen.getByText("library v1")).toBeInTheDocument();
    expect(refreshed).not.toHaveBeenCalled();

    await open(/New chat/);
    markPagesChanged();
    await open("Library");
    expect(await screen.findByText("library v2")).toBeInTheDocument();
    expect(refreshed).toHaveBeenCalledOnce();
  });
});

it("Back and Forward each bring their own page", async () => {
  render(<TestApp pages={(href) => <p>page {href}</p>} shell={shellOf()} start="/chat/c1" />);
  await open("Library");
  await travel("back");
  expect(screen.getByText("page /chat/c1")).toBeVisible();
  await travel("forward");
  expect(screen.getByText("page /library")).toBeVisible();
});

describe("back to the chat just left, before the new chat's page arrives", () => {
  // What the chat page asks before it blanks itself (chat-view.tsx).
  function Chat() {
    return <p>{useShell().newChatChosen ? "blank chat" : "saved chat"}</p>;
  }
  const never = new Promise<ReactNode>(() => {});
  const mount = () => render(<TestApp pages={(href) => (href === "/chat" ? never : <Chat />)} shell={shellOf()} start="/chat/c1" />);

  it("shows it again when its row is clicked", async () => {
    mount();
    await open(/New chat/);
    expect(screen.getByText("blank chat")).toBeVisible();
    await open("Parental leave");
    expect(screen.getByText("saved chat")).toBeVisible();
    expect(window.location.pathname).toBe("/chat/c1");
    expect(within(rail()).getByRole("link", { name: "Parental leave" })).toHaveAttribute("aria-current", "page");
  });

  it("shows it again on the browser's Back", async () => {
    mount();
    await open(/New chat/);
    expect(screen.getByText("blank chat")).toBeVisible();
    expect(window.location.pathname).toBe("/chat");
    await travel("back");
    expect(window.location.pathname).toBe("/chat/c1");
    expect(screen.getByText("saved chat")).toBeVisible();
    expect(within(rail()).getByRole("link", { name: "Parental leave" })).toHaveAttribute("aria-current", "page");
  });

  it("shows it again when its delete is undone", async () => {
    mount();
    pickInChatMenu("Parental leave", "Delete");
    await act(async () => {});
    expect(screen.getByText("blank chat")).toBeVisible();
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Undo" })));
    expect(screen.getByText("saved chat")).toBeVisible();
    expect(window.location.pathname).toBe("/chat/c1");
  });
});

describe("what a tab remembers", () => {
  const remember = () => rememberChat({ id: "c1", turns: [], running: null });

  it("goes when the person's access changes", async () => {
    const pages = () => <p>page</p>;
    const view = render(<TestApp pages={pages} shell={shellOf(member)} start="/chat" />);
    remember();
    view.rerender(<TestApp pages={pages} shell={shellOf({ ...member })} start="/chat" />);
    expect(recallChat("c1")).not.toBeNull();
    view.rerender(<TestApp pages={pages} shell={shellOf({ ...member, roles: ["hr_admin"] })} start="/chat" />);
    expect(recallChat("c1")).toBeNull();
    remember();
    view.rerender(<TestApp pages={pages} shell={shellOf(admin)} start="/chat" />);
    expect(recallChat("c1")).toBeNull();
  });

  it("loads a new document when someone else signed in from another tab, not when the same person's access changes", () => {
    const pages = () => <p>page</p>;
    const view = render(<TestApp pages={pages} shell={shellOf(member)} start="/library?q=leave" />);
    view.rerender(<TestApp pages={pages} shell={shellOf({ ...member, roles: ["hr_admin"] })} start="/library?q=leave" />);
    // Brain can't say who it is for a moment.
    view.rerender(<TestApp pages={pages} shell={shellOf(null)} start="/library?q=leave" />);
    expect(fullLoad).not.toHaveBeenCalled();
    view.rerender(<TestApp pages={pages} shell={shellOf(admin)} start="/library?q=leave" />);
    expect(fullLoad).toHaveBeenCalledExactlyOnceWith("/library?q=leave");
  });

  it("reads Activity and Overview again once a chat is deleted for good", async () => {
    render(<TestApp pages={() => <p>page</p>} shell={shellOf()} start="/chat" />);
    pickInChatMenu("Parental leave", "Delete");
    await act(async () => {});
    expect(takeRefresh("/admin/activity")).toBe(false);
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Dismiss" })));
    expect(takeRefresh("/admin/activity")).toBe(true);
  });

  it("goes, with every kept page, when View as starts and when it ends", async () => {
    render(<TestApp pages={() => <p>page</p>} shell={shellOf(admin)} start="/chat" />);
    remember();
    await act(async () => window.history.pushState(null, "", "/chat?viewAs=p1"));
    expect(recallChat("c1")).toBeNull();
    expect(refreshed).toHaveBeenCalledTimes(1);
    remember();
    await act(async () => window.history.replaceState(null, "", "/chat"));
    expect(recallChat("c1")).toBeNull();
    expect(refreshed).toHaveBeenCalledTimes(2);
  });

  it("goes for a deleted chat", async () => {
    render(<TestApp pages={() => <p>page</p>} shell={shellOf()} start="/library" />);
    remember();
    pickInChatMenu("Parental leave", "Delete");
    await act(async () => {});
    expect(recallChat("c1")).toBeNull();
  });
});
