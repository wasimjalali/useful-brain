import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StrictMode } from "react";

import { actionFailure, actionSuccess, type ActionResult } from "@/lib/rag/app-errors";
import { deriveConversationTitle } from "@/lib/rag/chat-history";
import { deriveServerConversationTitle } from "@/lib/store/conversations";
import { emptyEmbeddingStorageStatus } from "@/lib/rag/storage-records";
import { DEFAULT_WORKSPACE_BRANDING, SAMPLE_WORKSPACE_BRANDING, type WorkspaceBranding } from "@/lib/workspace-branding";

const nav = vi.hoisted(() => ({
  pathname: "/chat",
  search: "",
  push: vi.fn(),
  replace: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(nav.search),
  useRouter: () => ({ push: nav.push, replace: nav.replace, refresh: vi.fn() }),
  useParams: () => ({}),
}));

// The app router's next/dynamic (React.lazy), as Next aliases it for app/ code; plain `next/dynamic` in Vitest is
// the pages-router loader, which never throws a failed load to an error boundary.
vi.mock("next/dynamic", () => import("next/dist/api/app-dynamic"));

// Search reads the theme for its theme action; jsdom has no matchMedia for the system theme.
vi.mock("@/lib/theme", () => ({ useTheme: () => ({ choice: "system", resolved: "light", setChoice: vi.fn() }) }));

const signOutAction = vi.hoisted(() => vi.fn());
vi.mock("@/app/settings-actions", async (original) => ({
  ...(await original<object>()),
  loadConnectedAppsAction: async () => ({ ok: true, data: { access: null } }),
  loadAdminSettingsAction: () => new Promise(() => {}),
  saveWorkspaceAction: async () => ({ ok: false, error: { code: "AUTH_REQUIRED", message: "Sign in to continue.", retryable: false } }),
}));
vi.mock("@/app/actions", async (original) => ({ ...(await original<object>()), signOutAction }));

import { ChatComposer } from "@/components/chat/chat-composer";
// The shell loads these on first use. Compiled here, so a busy machine doesn't spend a test's waits on it.
import "@/components/search/search-host";
import "./account-menu";
import "./chat-menu";
import "./settings-host";

import { AppShell, type AppShellProps } from "./app-shell";
import { deleteChat } from "./chat-requests";
import { ShellPanel, useShell } from "./shell-context";
import { admin, clearViewport, member, pickInAccountMenu, pickInChatMenu, setViewport } from "./test-support";

const conversation = {
  id: "c1",
  title: "Parental leave",
  createdAt: Date.now(),
  updatedAt: Date.now(),
};

type ShellOptions = {
  canInvite?: boolean;
  connectedApps?: string[] | null;
  identity?: typeof member;
  children?: React.ReactNode;
  deleteConversation?: (id: string) => Promise<ReturnType<typeof actionSuccess<null>>>;
  renameConversation?: AppShellProps["renameConversation"];
  initialConversations?: (typeof conversation)[];
  workspace?: WorkspaceBranding;
};

function shellElement(options: ShellOptions = {}) {
  return (
    <AppShell
      canInvite={options.canInvite ?? false}
      connectedApps={options.connectedApps ?? null}
      deleteConversation={options.deleteConversation ?? (async () => actionSuccess(null))}
      embeddingStorageStatus={emptyEmbeddingStorageStatus}
      identity={options.identity ?? member}
      initialConversations={options.initialConversations ?? [conversation]}
      renameConversation={options.renameConversation}
      retrievalMode="keyword"
      retrievalReady
      workspace={options.workspace ?? SAMPLE_WORKSPACE_BRANDING}
    >
      {options.children ?? <p>page content</p>}
    </AppShell>
  );
}

function renderShell(options: ShellOptions = {}) {
  return render(shellElement(options));
}

/** Search's field once its code has loaded: the loading window shown before it has the same name but no field. */
async function searchField() {
  const input = await screen.findByRole("combobox");
  expect(screen.getByRole("dialog", { name: "Search" })).toContainElement(input);
  return input;
}

function press(key: string, init: KeyboardEventInit = {}, target: Element = document.body) {
  const event = new KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
}

beforeEach(() => {
  window.sessionStorage.clear();
  window.history.replaceState(null, "", "/chat");
  nav.pathname = "/chat";
  nav.search = "";
  nav.push.mockClear();
  nav.replace.mockClear();
  clearViewport();
});

afterEach(() => {
  clearViewport();
  vi.unstubAllGlobals();
});

describe("global shortcuts", () => {
  it("opens search on Ctrl+K off the Mac and starts a new chat on Ctrl+N", async () => {
    renderShell();
    const search = press("k", { ctrlKey: true });
    expect(search.defaultPrevented).toBe(true);
    await searchField();
    fireEvent.keyDown(document, { key: "Escape" });

    press("n", { ctrlKey: true });
    expect(nav.push).toHaveBeenCalledWith("/chat");
  });

  it("uses ⌘ on a Mac and ignores Ctrl there", async () => {
    vi.stubGlobal("navigator", { ...navigator, platform: "MacIntel" });
    renderShell();
    expect(press("k", { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(screen.queryByRole("dialog", { name: "Search" })).toBeNull();
    press("k", { metaKey: true });
    expect(await screen.findByRole("dialog", { name: "Search" })).toBeInTheDocument();
  });

  it("opens search from any text field but leaves Ctrl+N to it", async () => {
    renderShell({ children: <input aria-label="Other field" /> });
    const input = screen.getByLabelText("Other field");
    expect(press("n", { ctrlKey: true }, input).defaultPrevented).toBe(false);
    expect(nav.push).not.toHaveBeenCalled();
    const event = press("k", { ctrlKey: true }, input);
    expect(event.defaultPrevented).toBe(true);
    expect(await screen.findByRole("dialog", { name: "Search" })).toBeInTheDocument();
  });

  it("closes search with Ctrl+K pressed again", async () => {
    renderShell();
    press("k", { ctrlKey: true });
    const input = await searchField();
    expect(press("k", { ctrlKey: true }, input).defaultPrevented).toBe(true);
    expect(screen.queryByRole("dialog", { name: "Search" })).toBeNull();
  });

  it("still works inside the composer", async () => {
    renderShell({
      children: (
        <ChatComposer onChange={() => {}} onSend={() => {}} pending={false} placeholder="Ask" value="" />
      ),
    });
    const event = press("k", { ctrlKey: true }, screen.getByLabelText("Question"));
    expect(event.defaultPrevented).toBe(true);
    expect(await screen.findByRole("dialog", { name: "Search" })).toBeInTheDocument();
  });

  it("ignores extra modifiers and unrelated keys", () => {
    renderShell();
    for (const [key, init] of [
      ["k", { ctrlKey: true, shiftKey: true }],
      ["k", { ctrlKey: true, altKey: true }],
      ["j", { ctrlKey: true }],
      ["k", {}],
    ] as const) {
      expect(press(key, init).defaultPrevented).toBe(false);
    }
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(nav.push).not.toHaveBeenCalled();
  });

  it("stays quiet while a dialog is already open", async () => {
    renderShell();
    press("k", { ctrlKey: true });
    await screen.findByRole("dialog", { name: "Search" });
    press("n", { ctrlKey: true });
    expect(nav.push).not.toHaveBeenCalled();
  });
});

describe("rail", () => {
  it("stays docked beside the page at every desktop width", () => {
    for (const width of [1024, 1440]) {
      setViewport(width);
      const { unmount } = renderShell();
      expect(screen.getByRole("complementary", { name: "Workspace" })).toBeInTheDocument();
            expect(screen.queryByRole("dialog")).toBeNull();
      unmount();
    }
  });
});

describe("the menu on a phone", () => {
  /** Opens the menu from its button, as the keyboard does. */
  function openMenu() {
    const button = screen.getByRole("button", { name: "Open menu" });
    button.focus();
    fireEvent.click(button);
    return { button, menu: screen.getByRole("dialog", { name: "Menu" }) };
  }
  beforeEach(() => setViewport(390));

  it("holds the rail, admin pages included, and takes focus until Escape gives it back to the button", async () => {
    renderShell({ identity: admin });
    expect(screen.queryByRole("complementary", { name: "Workspace" })).toBeNull();
    const { button, menu } = openMenu();
    const rail = within(menu).getByRole("complementary", { name: "Workspace" });
    for (const name of ["Library", "Overview", "To fix", "Sources", "People", "Evals", "Activity", "Parental leave"]) {
      expect(within(rail).getByRole("link", { name })).toBeInTheDocument();
    }
    expect(menu).toContainElement(document.activeElement as HTMLElement);
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(button).toHaveFocus());
  });

  it.each(["New chat", "Library", "Parental leave"])("closes when %s is picked", (name) => {
    renderShell();
    const { menu } = openMenu();
    fireEvent.click(within(menu).getByRole("link", { name }));
    expect(nav.push).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("closes on the browser's Back", () => {
    renderShell();
    openMenu();
    act(() => void window.dispatchEvent(new PopStateEvent("popstate")));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("gives way to Search, whose close gives focus to the menu button", async () => {
    renderShell();
    const { button, menu } = openMenu();
    fireEvent.click(within(menu).getByRole("button", { name: "Search" }));
    await searchField();
    expect(screen.queryByRole("dialog", { name: "Menu" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Close search" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(button).toHaveFocus();
  });

  it("stays open while a deleted chat is brought back", () => {
    renderShell();
    nav.pathname = "/library";
    const { menu } = openMenu();
    pickInChatMenu("Parental leave", "Delete");
    expect(within(menu).queryByRole("link", { name: "Parental leave" })).toBeNull();
    const undo = screen.getByRole("button", { name: "Undo" });
    fireEvent.pointerDown(undo);
    fireEvent.click(undo);
    expect(within(menu).getByRole("link", { name: "Parental leave" })).toHaveFocus();
  });
});

describe("a chat change that fails on a phone", () => {
  beforeEach(() => setViewport(390));
  const failed = async () => actionFailure(new Error("offline"));
  const openMenu = () => fireEvent.click(screen.getByRole("button", { name: "Open menu" }));

  it("says so over the page when the menu is closed after a delete", async () => {
    renderShell({ deleteConversation: failed });
    nav.pathname = "/library";
    openMenu();
    pickInChatMenu("Parental leave", "Delete");
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Dismiss" })));
    expect(screen.getByRole("alert")).toHaveTextContent(/\w/);
    openMenu();
    expect(screen.getByRole("link", { name: "Parental leave" })).toBeInTheDocument();
    // Said once, not in the menu as well.
    expect(screen.getAllByRole("alert", { hidden: true })).toHaveLength(1);
  });

  it("says so when a rename fails, and Escape in the name field cancels only the rename", async () => {
    renderShell({ renameConversation: failed });
    openMenu();
    pickInChatMenu("Parental leave", "Rename");
    const field = () => screen.getByRole("textbox", { name: "Rename Parental leave" });
    fireEvent.keyDown(field(), { key: "Escape" });
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByRole("dialog", { name: "Menu" })).toBeInTheDocument();

    pickInChatMenu("Parental leave", "Rename");
    fireEvent.change(field(), { target: { value: "Leave in Lisbon" } });
    await act(async () => void fireEvent.keyDown(field(), { key: "Enter" }));
    expect(screen.getByRole("alert", { hidden: true })).toHaveTextContent(/\w/);
  });
});

describe("layers", () => {
  it("gives focus back to the rail's Search button when search closes", async () => {
    renderShell();
    const trigger = screen.getByRole("button", { name: /Search/ });
    trigger.focus();
    fireEvent.click(trigger);
    await searchField();
    const search = screen.getByRole("dialog", { name: "Search" });
    expect(search).toContainElement(document.activeElement as HTMLElement);
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Search" })).toBeNull();
    expect(trigger).toHaveFocus();
  });
});

describe("evidence slot", () => {
  function PanelPage({ open = true }: { open?: boolean }) {
    return (
      <ShellPanel label="Evidence" onClose={onClosePanel} open={open}>
        <button type="button">Panel action</button>
      </ShellPanel>
    );
  }
  const onClosePanel = vi.fn();
  beforeEach(() => onClosePanel.mockClear());

  it("is a 380px second stage beside the page at 1200px and wider", () => {
    setViewport(1440);
    renderShell({ children: <PanelPage /> });
    const panel = document.querySelector(".ub-panel") as HTMLElement;
    expect(panel).not.toBeNull();
    expect(within(panel).getByRole("button", { name: "Panel action" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Evidence" })).toBeNull();
  });

  it("closes the side panel on Escape", () => {
    setViewport(1440);
    renderShell({ children: <PanelPage /> });
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClosePanel).toHaveBeenCalledOnce();
  });

  it("gives focus back to what opened the panel without scrolling the page to it", () => {
    setViewport(1440);
    const opener = document.body.appendChild(document.createElement("button"));
    const { rerender } = render(shellElement({ children: <PanelPage open={false} /> }));
    opener.focus();
    rerender(shellElement({ children: <PanelPage /> }));
    // A click on a blank area of the chat drops the focus.
    opener.blur();
    const focus = vi.spyOn(opener, "focus");
    rerender(shellElement({ children: <PanelPage open={false} /> }));
    expect(opener).toHaveFocus();
    expect(focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
    opener.remove();
  });

  it("closes the side panel only after the search above it, one Escape each", async () => {
    setViewport(1440);
    renderShell({ children: <PanelPage /> });
    press("k", { ctrlKey: true });
    const input = await searchField();
    expect(input).toHaveFocus();

    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Search" })).toBeNull();
    expect(onClosePanel).not.toHaveBeenCalled();

    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onClosePanel).toHaveBeenCalledOnce();
  });

  it("is a right sheet below 1200px that takes focus and closes on Escape", () => {
    setViewport(1000);
    renderShell({ children: <PanelPage /> });
    const sheet = screen.getByRole("dialog", { name: "Evidence" });
    expect(sheet).toHaveClass("ub-sheet-right");
    const action = within(sheet).getByRole("button", { name: "Panel action" });
    expect(action).toHaveFocus();
    fireEvent.keyDown(action, { key: "Escape" });
    expect(onClosePanel).toHaveBeenCalledOnce();
  });

  it("keeps Cmd+K closed while the sheet is open", () => {
    setViewport(1000);
    renderShell({ children: <PanelPage /> });
    const event = press("k", { ctrlKey: true });
    expect(event.defaultPrevented).toBe(false);
    expect(screen.queryByRole("dialog", { name: "Search" })).toBeNull();
  });

  it("mounts only one evidence view and nothing when closed", () => {
    setViewport(1000);
    const { unmount } = renderShell({ children: <PanelPage /> });
    expect(screen.getAllByRole("button", { name: "Panel action" })).toHaveLength(1);
    unmount();
    renderShell({ children: <PanelPage open={false} /> });
    expect(screen.queryByRole("button", { name: "Panel action" })).toBeNull();
    expect(document.querySelector(".ub-panel, .ub-sheet-right")).toBeNull();
  });
});

describe("settings and chats", () => {
  it("opens the settings dialog from ?settings=1 and closes by dropping the param", async () => {
    setViewport(1400);
    nav.search = "settings=1";
    window.history.replaceState(null, "", "/chat?settings=1");
    renderShell();
    expect(await screen.findByRole("dialog", { name: "Settings" })).toBeInTheDocument();
    const replaceState = vi.spyOn(window.history, "replaceState");
    fireEvent.click(await screen.findByRole("button", { name: "Close settings" }));
    expect(replaceState).toHaveBeenCalledWith(null, "", "/chat");
    expect(nav.replace).not.toHaveBeenCalled();
    replaceState.mockRestore();
  });

  it("opens straight on a connector from ?settings=google-drive, and closes by dropping it", async () => {
    setViewport(1400);
    nav.search = "settings=google-drive";
    window.history.replaceState(null, "", "/admin/overview?settings=google-drive");
    renderShell({ identity: admin });
    expect(await screen.findByRole("button", { name: "Connectors", current: "page" })).toBeInTheDocument();
    const replaceState = vi.spyOn(window.history, "replaceState");
    fireEvent.click(await screen.findByRole("button", { name: "Close settings" }));
    expect(replaceState).toHaveBeenCalledWith(null, "", "/admin/overview");
    replaceState.mockRestore();
    window.history.replaceState(null, "", "/chat");
  });

  it("says a sign-out failed, readable while the settings window is still open", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    signOutAction.mockRejectedValueOnce(new Error("network down"));
    setViewport(1400);
    nav.search = "settings=1";
    renderShell();
    fireEvent.click(await screen.findByRole("button", { name: "Account" }));
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't sign out. Try again.");
  });

  it("offers Sign in when the session ended before the names were saved", async () => {
    setViewport(1400);
    nav.search = "settings=1";
    renderShell({ identity: admin });
    fireEvent.click(await screen.findByRole("button", { name: "Workspace" }));
    fireEvent.change(screen.getByLabelText("Company name"), { target: { value: "Acme Corp" } });
    fireEvent.click(screen.getByRole("button", { name: "Save names" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Your session has ended. Sign in to continue.");
    expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
  });

  it("finishes a delete still offering Undo before it signs out, while Brain still knows who asked", async () => {
    let finish: () => void = () => {};
    const deleteConversation = vi.fn(() => new Promise<ActionResult<null>>((resolve) => (finish = () => resolve(actionSuccess(null)))));
    signOutAction.mockClear();
    setViewport(1400);
    const { rerender } = render(shellElement({ deleteConversation }));
    pickInChatMenu("Parental leave", "Delete");
    nav.search = "settings=1";
    rerender(shellElement({ deleteConversation }));
    fireEvent.click(await screen.findByRole("button", { name: "Account" }));
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Sign out" })));
    expect(deleteConversation).toHaveBeenCalledExactlyOnceWith("c1");
    expect(signOutAction).not.toHaveBeenCalled();
    await act(async () => finish());
    expect(signOutAction).toHaveBeenCalledOnce();
  });

  it("signs out from the account menu the way Settings does: a delete still offering Undo first, and it says a failure", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    signOutAction.mockReset().mockRejectedValueOnce(new Error("network down"));
    const deleteConversation = vi.fn(async () => {
      expect(signOutAction).not.toHaveBeenCalled();
      return actionSuccess(null);
    });
    setViewport(1400);
    renderShell({ deleteConversation });
    pickInChatMenu("Parental leave", "Delete");
    pickInAccountMenu("Sign out");
    await act(async () => {});
    expect(deleteConversation).toHaveBeenCalledExactlyOnceWith("c1");
    expect(signOutAction).toHaveBeenCalledOnce();
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't sign out. Try again.");
  });

  it("goes to Your requests, the invite window and the person's connected apps from the account menu", async () => {
    setViewport(1400);
    const options = { identity: admin, canInvite: true, connectedApps: ["Claude"] };
    const { rerender } = render(shellElement(options));
    pickInAccountMenu("Your requests");
    expect(nav.push).toHaveBeenLastCalledWith("/library?view=requests");
    pickInAccountMenu("Invite people");
    expect(nav.push).toHaveBeenLastCalledWith("/admin/people?invite=1");
    pickInAccountMenu("Connected apps Claude");
    nav.search = "settings=1";
    rerender(shellElement(options));
    expect(await screen.findByRole("button", { name: "Account" })).toHaveAttribute("aria-current");
  });

  it("on a phone the menu sheet closes first, then Settings opens", async () => {
    setViewport(390);
    renderShell();
    const pushState = vi.spyOn(window.history, "pushState");
    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    pickInAccountMenu("Settings");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Menu" })).toBeNull());
    await waitFor(() => expect(pushState).toHaveBeenCalledWith(null, "", "/chat?settings=1"));
    pushState.mockRestore();
  });

  it("opens settings from the account menu by adding ?settings=1", () => {
    const pushState = vi.spyOn(window.history, "pushState");
    renderShell();
    pickInAccountMenu("Settings");
    // No router navigation: it would remount the chat and drop an in-flight answer.
    expect(pushState).toHaveBeenCalledWith(null, "", "/chat?settings=1");
    expect(nav.push).not.toHaveBeenCalled();
    pushState.mockRestore();
  });

  it("Name your company opens Settings on Workspace, and the next open after the browser's Back is on General", async () => {
    setViewport(1400);
    window.history.replaceState(null, "", "/chat");
    const shell = () => shellElement({ identity: admin, workspace: DEFAULT_WORKSPACE_BRANDING });
    const { rerender } = render(shell());
    // What Next does with the address the shell wrote, or the one Back returned to.
    const follow = (query: string) => {
      nav.search = query;
      window.history.replaceState(null, "", query ? `/chat?${query}` : "/chat");
      rerender(shell());
    };
    fireEvent.click(screen.getByRole("button", { name: "Name your company" }));
    follow("settings=1");
    expect(await screen.findByRole("button", { name: "Workspace" })).toHaveAttribute("aria-current");
    follow("");
    expect(screen.queryByRole("dialog", { name: "Settings" })).toBeNull();
    pickInAccountMenu("Settings");
    follow("settings=1");
    expect(await screen.findByRole("button", { name: "General" })).toHaveAttribute("aria-current");
  });

  it("deletes a chat with Undo: it leaves the rail and its page at once, and Brain deletes it when the toast is dismissed", async () => {
    nav.pathname = "/chat/c1";
    const deleteConversation = vi.fn(async () => actionSuccess(null));
    renderShell({ deleteConversation });
    pickInChatMenu("Parental leave", "Delete");
    expect(screen.queryByRole("link", { name: "Parental leave" })).toBeNull();
    expect(nav.push).toHaveBeenCalledWith("/chat");
    expect(deleteConversation).not.toHaveBeenCalled();
    const toasts = screen.getByRole("status");
    expect(toasts).toHaveAttribute("aria-live", "polite");
    expect(toasts).toHaveTextContent("Chat deleted.");
    await act(async () => {
      fireEvent.click(within(toasts).getByRole("button", { name: "Dismiss" }));
    });
    expect(deleteConversation).toHaveBeenCalledWith("c1");
    expect(toasts).not.toHaveTextContent("Chat deleted.");
  });

  it("deletes a chat waiting on its toast when the page goes away (reload or tab close)", async () => {
    const deleteConversation = vi.fn(async () => actionSuccess(null));
    renderShell({ deleteConversation });
    pickInChatMenu("Parental leave", "Delete");
    expect(deleteConversation).not.toHaveBeenCalled();
    await act(async () => {
      window.dispatchEvent(new Event("pagehide"));
    });
    expect(deleteConversation).toHaveBeenCalledOnce();
    expect(deleteConversation).toHaveBeenCalledWith("c1");
    expect(screen.getByRole("status")).not.toHaveTextContent("Chat deleted.");
  });

  it("sends that delete with keepalive, so it outlives the tab", async () => {
    const fetchMock = vi.fn(async () => Response.json(actionSuccess(null)));
    vi.stubGlobal("fetch", fetchMock);
    renderShell({ deleteConversation: deleteChat });
    pickInChatMenu("Parental leave", "Delete");
    await act(async () => void window.dispatchEvent(new Event("pagehide")));
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      "/api/conversations/c1",
      expect.objectContaining({ method: "DELETE", keepalive: true, headers: { "content-type": "application/json" } }),
    );
  });

  it("leaves a chat it just sent for deletion out of the list a reload brings back, for a short while", async () => {
    vi.useFakeTimers();
    const first = renderShell();
    pickInChatMenu("Parental leave", "Delete");
    await act(async () => void window.dispatchEvent(new Event("pagehide")));
    first.unmount();

    // The reloaded page's list was read before the delete landed.
    const reloaded = renderShell();
    expect(screen.queryByRole("link", { name: "Parental leave" })).toBeNull();
    reloaded.unmount();

    // A list read well after it is believed again: the delete must have failed.
    await act(async () => vi.advanceTimersByTime(16_000));
    renderShell();
    expect(screen.getByRole("link", { name: "Parental leave" })).toBeInTheDocument();
    vi.useRealTimers();
  });

  it("doesn't hide a chat after a reload when its delete failed before it", async () => {
    const first = renderShell({ deleteConversation: async () => actionFailure(new Error("Couldn't delete.")) });
    pickInChatMenu("Parental leave", "Delete");
    await act(async () => void window.dispatchEvent(new Event("pagehide")));
    first.unmount();

    renderShell();
    expect(screen.getByRole("link", { name: "Parental leave" })).toBeInTheDocument();
  });

  it("names a new chat at once as it will be stored, so a reload doesn't change it", () => {
    const question = "How many weeks of paid parental leave does a Brightwell employee get after one year there?";
    expect(question.length).toBeGreaterThan(60);
    function Ask() {
      const { upsertConversation } = useShell();
      return <button onClick={() => upsertConversation("c2", deriveConversationTitle(question))}>Ask it</button>;
    }
    renderShell({ children: <Ask /> });
    fireEvent.click(screen.getByRole("button", { name: "Ask it" }));
    expect(screen.getByRole("link", { name: deriveServerConversationTitle(question) })).toBeInTheDocument();
  });

  it("an unmount alone (StrictMode remounts in development) deletes nothing", async () => {
    const deleteConversation = vi.fn(async () => actionSuccess(null));
    const { unmount } = render(<StrictMode>{shellElement({ deleteConversation })}</StrictMode>);
    pickInChatMenu("Parental leave", "Delete");
    unmount();
    await act(async () => {
      window.dispatchEvent(new Event("pagehide"));
    });
    expect(deleteConversation).not.toHaveBeenCalled();
  });

  it("Undo puts the chat back and reopens it, and Brain never deletes it", async () => {
    vi.useFakeTimers();
    nav.pathname = "/chat/c1";
    const deleteConversation = vi.fn(async () => actionSuccess(null));
    renderShell({ deleteConversation });
    pickInChatMenu("Parental leave", "Delete");
    fireEvent.click(within(screen.getByRole("status")).getByRole("button", { name: "Undo" }));
    expect(screen.getByRole("link", { name: "Parental leave" })).toBeInTheDocument();
    expect(nav.push).toHaveBeenLastCalledWith("/chat/c1");
    await act(async () => vi.advanceTimersByTime(60_000));
    expect(deleteConversation).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("deletes when the toast runs out, and a pointer over the toast pauses the countdown", async () => {
    vi.useFakeTimers();
    const deleteConversation = vi.fn(async () => actionSuccess(null));
    renderShell({ deleteConversation });
    pickInChatMenu("Parental leave", "Delete");
    const toast = screen.getByText("Chat deleted.").closest("[data-toast]") as HTMLElement;
    await act(async () => vi.advanceTimersByTime(3_000));
    fireEvent.pointerEnter(toast);
    await act(async () => vi.advanceTimersByTime(30_000));
    expect(deleteConversation).not.toHaveBeenCalled();
    fireEvent.pointerLeave(toast);
    await act(async () => vi.advanceTimersByTime(3_900));
    expect(deleteConversation).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTime(200));
    expect(deleteConversation).toHaveBeenCalledWith("c1");
    vi.useRealTimers();
  });

  describe("from the keyboard", () => {
    const three = ["One", "Two", "Three"].map((title, index) => ({
      id: `k${index + 1}`,
      title,
      createdAt: Date.now() - index,
      updatedAt: Date.now() - index,
    }));
    const rail = () => document.querySelector("#app-rail") as HTMLElement;
    const link = (name: string | RegExp) => within(rail()).getByRole("link", { name });
    const remove = async (title: string) => {
      pickInChatMenu(title, "Delete");
      // Radix gives focus back a moment after its menu closes; the menu's row is gone, so it mustn't take it.
      await act(async () => void (await new Promise((done) => setTimeout(done, 0))));
    };

    it("moves focus to the next chat after a delete, and to New chat after the last one", async () => {
      renderShell({ initialConversations: three });
      await remove("Two");
      expect(link("Three")).toHaveFocus();
      await remove("Three");
      expect(link(/New chat/)).toHaveFocus();
    });

    it("Ctrl+Z undoes the newest delete first and lands on the chat it brought back", async () => {
      const deleteConversation = vi.fn(async () => actionSuccess(null));
      renderShell({ deleteConversation, initialConversations: three });
      await remove("One");
      await remove("Two");
      const [older, newer] = screen.getAllByRole("button", { name: "Undo" });
      expect(older).not.toHaveAttribute("aria-keyshortcuts");
      expect(newer).toHaveAttribute("aria-keyshortcuts", "Control+Z");
      expect(press("z", { ctrlKey: true }, link("Three")).defaultPrevented).toBe(true);
      expect(link("Two")).toHaveFocus();
      expect(within(rail()).queryByRole("link", { name: "One" })).toBeNull();
      press("z", { ctrlKey: true }, link("Two"));
      expect(link("One")).toHaveFocus();
      // Nothing left to undo: the key is the browser's again.
      expect(press("z", { ctrlKey: true }, link("One")).defaultPrevented).toBe(false);
      expect(deleteConversation).not.toHaveBeenCalled();
    });

    it("leaves Ctrl+Z to a text field, the composer included, and ignores a held key", async () => {
      renderShell({
        children: (
          <ChatComposer onChange={() => {}} onSend={() => {}} pending={false} placeholder="Ask" value="typed" />
        ),
      });
      await remove("Parental leave");
      expect(press("z", { ctrlKey: true }, screen.getByLabelText("Question")).defaultPrevented).toBe(false);
      press("z", { ctrlKey: true, repeat: true });
      expect(within(rail()).queryByRole("link", { name: "Parental leave" })).toBeNull();
    });

    it("Undo leaves focus alone for someone already back in the page", async () => {
      renderShell({ children: <button>in the page</button> });
      await remove("Parental leave");
      const button = screen.getByRole("button", { name: "in the page" });
      button.focus();
      press("z", { ctrlKey: true }, button);
      expect(link("Parental leave")).toBeInTheDocument();
      expect(button).toHaveFocus();
    });
  });

  it("closes a crashed panel with a toast and keeps the page", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const onClose = vi.fn();
    function Boom(): React.ReactNode {
      throw new Error("render failed");
    }
    renderShell({
      children: (
        <>
          <p>page content</p>
          <ShellPanel label="Evidence" onClose={onClose} open>
            <Boom />
          </ShellPanel>
        </>
      ),
    });
    expect(onClose).toHaveBeenCalled();
    // An error toast is its own alert (assertive), outside the polite status region.
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't open the evidence panel. Reload and try again.");
    expect(screen.getByRole("status")).not.toHaveTextContent("Couldn't open the evidence panel.");
    expect(screen.getByText("page content")).toBeInTheDocument();
  });

  it("shows the workspace's saved product name in the rail", () => {
    renderShell({ workspace: { companyName: "Acme Corp", productName: "Acme Brain", sample: false } });
    expect(within(document.querySelector("#app-rail") as HTMLElement).getByText("Acme Brain")).toBeInTheDocument();
  });

  it("makes New chat the active row, and no conversation, once New chat is chosen", () => {
    nav.pathname = "/chat/c1";
    renderShell();
    const rail = () => document.querySelector("#app-rail") as HTMLElement;
    expect(within(rail()).getByRole("link", { name: "Parental leave" })).toHaveAttribute("aria-current", "page");
    expect(within(rail()).getByRole("link", { name: /New chat/ })).not.toHaveAttribute("aria-current");

    window.history.replaceState(null, "", "/chat/c1");
    fireEvent.click(within(rail()).getByRole("link", { name: /New chat/ }));
    expect(within(rail()).getByRole("link", { name: "Parental leave" })).not.toHaveAttribute("aria-current");
    expect(within(rail()).getByRole("link", { name: /New chat/ })).toHaveAttribute("aria-current", "page");
    // The address bar says /chat too, so a reload opens the blank chat.
    expect(window.location.pathname).toBe("/chat");
  });

  it("skips the /chat history entry when the caller navigates itself", () => {
    nav.pathname = "/chat/c1";
    const push = vi.spyOn(window.history, "pushState");
    window.history.replaceState(null, "", "/chat/c1");
    function Ask() {
      const { newChat } = useShell();
      return <button onClick={() => newChat({ pushUrl: false })}>ask</button>;
    }
    renderShell({ children: <Ask /> });
    fireEvent.click(screen.getByRole("button", { name: "ask" }));
    expect(push).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe("/chat/c1");
    push.mockRestore();
  });

  it("follows the conversation again when the user opens it from elsewhere", () => {
    nav.pathname = "/chat/c1";
    const view = renderShell();
    const rail = () => document.querySelector("#app-rail") as HTMLElement;
    fireEvent.click(within(rail()).getByRole("link", { name: /New chat/ }));
    nav.pathname = "/library";
    view.rerender(shellElement());
    nav.pathname = "/chat/c1";
    view.rerender(shellElement());
    expect(within(rail()).getByRole("link", { name: "Parental leave" })).toHaveAttribute("aria-current", "page");
  });

  it("puts the chat back and shows the error when the delete fails", async () => {
    const deleteConversation = vi.fn(async () => ({
      ok: false as const,
      error: { code: "INTERNAL_ERROR" as const, message: "Could not delete.", retryable: true },
    }));
    renderShell({
      deleteConversation: deleteConversation as never,
    });
    pickInChatMenu("Parental leave", "Delete");
    await act(async () => {
      fireEvent.click(within(screen.getByRole("status")).getByRole("button", { name: "Dismiss" }));
    });
    expect(screen.getByRole("link", { name: "Parental leave" })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Could not delete.");
  });

  describe("renaming a chat", () => {
    const rename = async (title: string) => {
      pickInChatMenu("Parental leave", "Rename");
      const field = screen.getByRole("textbox", { name: "Rename Parental leave" });
      fireEvent.change(field, { target: { value: title } });
      await act(async () => void fireEvent.keyDown(field, { key: "Enter" }));
    };

    it("shows the cleaned name at once, keeps it through a later answer, and doesn't send an unchanged or empty one", async () => {
      const renameConversation = vi.fn(async (_id: string, title: string) => actionSuccess({ title }));
      function Answer() {
        const { upsertConversation } = useShell();
        return <button onClick={() => upsertConversation("c1", "Named after its question")}>answer</button>;
      }
      renderShell({ renameConversation, children: <Answer /> });
      await rename("  ");
      await rename("Parental leave");
      expect(renameConversation).not.toHaveBeenCalled();
      await rename(" Leave  in Lisbon ");
      expect(renameConversation).toHaveBeenCalledExactlyOnceWith("c1", "Leave in Lisbon");
      fireEvent.click(screen.getByRole("button", { name: "answer" }));
      expect(screen.getByRole("link", { name: "Leave in Lisbon" })).toBeInTheDocument();
    });

    it("puts the old name back and says why when it fails", async () => {
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      renderShell({ renameConversation: vi.fn(async () => Promise.reject(new Error("offline"))) });
      await rename("Leave in Lisbon");
      expect(screen.getByRole("link", { name: "Parental leave" })).toBeInTheDocument();
      expect(screen.getByRole("alert")).toHaveTextContent("Couldn't rename the chat. Try again.");
      error.mockRestore();
    });
  });

  it("shows the admin group to an admin only", () => {
    const { unmount } = renderShell({ identity: admin });
    expect(screen.getByRole("link", { name: "Activity" })).toBeInTheDocument();
    unmount();
    renderShell();
    expect(screen.queryByRole("link", { name: "Activity" })).toBeNull();
  });
});
