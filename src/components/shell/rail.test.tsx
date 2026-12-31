import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SidebarProvider } from "@/components/ui/sidebar";

import { clearAnswering, markAnswering, resetAnswering } from "../chat/answering-store";

import { prefetchSettings } from "./lazy-overlays";
import { WorkspaceBrandingProvider } from "./workspace-branding";
import { SAMPLE_WORKSPACE_BRANDING } from "@/lib/workspace-branding";
import { Rail, type RailProps } from "./rail";
import { admin, clearViewport, member, pickInAccountMenu, pickInChatMenu, setViewport } from "./test-support";

vi.mock("./lazy-overlays", () => ({ prefetchSettings: vi.fn() }));

// The account menu reads the theme, which asks for the device's.
beforeEach(() => setViewport(1400));
afterEach(clearViewport);

// Local-time constructor so grouping holds in any timezone.
const NOW = new Date(2026, 9, 8, 15, 30).getTime();
const at = (day: number, hour = 9) => new Date(2026, 9, day, hour).getTime();

const chat = (id: string, title: string, updatedAt: number) => ({
  id,
  title,
  createdAt: updatedAt,
  updatedAt,
});

// The rail is a base Sidebar: it needs the provider AppShell mounts, with the same switches.
function Provider({ children }: { children: ReactNode }) {
  return (
    <SidebarProvider cookieName={null} keyboardShortcut={null} mobileBreakpoint={null}>
      <WorkspaceBrandingProvider value={SAMPLE_WORKSPACE_BRANDING}>{children}</WorkspaceBrandingProvider>
    </SidebarProvider>
  );
}

function renderRail(props: Partial<RailProps> = {}) {
  const handlers = {
    onConnectedApps: vi.fn(),
    onDeleteConversation: vi.fn(),
    onNavigate: vi.fn(),
    onMenuFailed: vi.fn(),
    onNameCompany: vi.fn(),
    onNewChat: vi.fn(),
    onRenameConversation: vi.fn(),
    onSearch: vi.fn(),
    onSettings: vi.fn(),
    onSignOutFailed: vi.fn(),
  };
  render(
    <Rail
      beforeSignOut={async () => {}}
      canInvite={false}
      connectedApps={null}
      conversations={[]}
      identity={member}
      now={NOW}
      pathname="/chat"
      {...handlers}
      {...props}
    />,
    { wrapper: Provider },
  );
  return handlers;
}

describe("Rail", () => {
  it("says how long chats are kept under them, and nothing while they're kept until deleted", () => {
    renderRail({ keepChats: 6 });
    expect(within(screen.getByRole("region", { name: "Chats" })).getByText("Chats are deleted 6 months after their last message, document requests after their last change.")).toBeInTheDocument();
    cleanup();
    renderRail();
    expect(screen.queryByText(/Chats are deleted/)).toBeNull();
  });

  it("hydrates over the server's HTML when the browser's calendar day isn't the server's", async () => {
    // 00:27 in Berlin is 23:27 UTC the day before: a chat from that UTC afternoon is Today on the server (UTC) and
    // Previous 7 days in the browser. The first client render must match the server's, or React throws away the HTML.
    const now = Date.UTC(2026, 11, 19, 23, 27);
    const conversations = [
      chat("c1", "Asked just now", Date.UTC(2026, 11, 19, 23, 10)),
      chat("c2", "Asked this afternoon", Date.UTC(2026, 11, 19, 14, 0)),
      chat("c3", "Asked last month", Date.UTC(2026, 10, 2, 9, 0)),
    ];
    const tree = (
      <Provider>
        <Rail
          beforeSignOut={async () => {}}
          canInvite={false}
          connectedApps={null}
          conversations={conversations}
          identity={member}
          now={now}
          onConnectedApps={vi.fn()}
          onDeleteConversation={vi.fn()}
          onNavigate={vi.fn()}
          onMenuFailed={vi.fn()}
          onNameCompany={vi.fn()}
          onNewChat={vi.fn()}
          onRenameConversation={vi.fn()}
          onSearch={vi.fn()}
          onSettings={vi.fn()}
          onSignOutFailed={vi.fn()}
          pathname="/chat"
        />
      </Provider>
    );
    const zone = process.env.TZ;
    const container = document.createElement("div");
    const errors: unknown[] = [];
    let root: Root | undefined;
    try {
      process.env.TZ = "UTC";
      container.innerHTML = renderToString(tree);
      document.body.append(container);
      process.env.TZ = "Europe/Berlin";
      await act(async () => {
        root = hydrateRoot(container, tree, { onRecoverableError: (error) => errors.push(error) });
      });
      expect(errors).toEqual([]);
      // Once hydrated, the groups follow the browser's own day.
      const previous = within(container).getByRole("region", { name: "Previous 7 days" });
      expect(within(previous).getByText("Asked this afternoon")).toBeInTheDocument();
    } finally {
      act(() => root?.unmount());
      // An unset TZ must stay unset: the string "undefined" would pin the rest of the file to UTC.
      if (zone === undefined) delete process.env.TZ;
      else process.env.TZ = zone;
      container.remove();
    }
  });

  it("shows the account name in the profile row, and the subject when there is none", () => {
    renderRail({ identity: { ...member, subject: "maya.chen@brightwell.example", name: "Maya R. Chen" } });
    expect(screen.getByText("Maya R. Chen")).toBeInTheDocument();
    cleanup();
    renderRail({ identity: { ...member, subject: "dev@localhost", name: null } });
    expect(screen.getByText("dev@localhost")).toBeInTheDocument();
  });

  it("lists New chat, Search and Library in a fixed order for a member", () => {
    renderRail();
    const primary = screen.getByRole("navigation", { name: "Primary" });
    const labels = Array.from(primary.querySelectorAll("a, button")).map(
      (element) => element.querySelector(".ub-row-label")?.textContent,
    );
    expect(labels).toEqual(["New chat", "Search", "Library"]);
    expect(screen.getByRole("link", { name: /New chat/ })).toHaveAttribute("href", "/chat");
    expect(screen.getByRole("link", { name: /Library/ })).toHaveAttribute("href", "/library");
  });

  it("hides the whole Admin group from a member", () => {
    renderRail();
    expect(screen.queryByRole("navigation", { name: "Admin" })).toBeNull();
    for (const name of ["Overview", "To fix", "Sources", "People", "Evals", "Activity"]) {
      expect(screen.queryByRole("link", { name })).toBeNull();
    }
  });

  it("shows Overview, To fix, Sources, People, Evals and Activity to an admin, in order", () => {
    renderRail({ identity: admin });
    const group = screen.getByRole("navigation", { name: "Admin" });
    expect(within(group).getByText("Admin")).toBeInTheDocument();
    const links = within(group).getAllByRole("link");
    expect(links.map((link) => link.textContent)).toEqual([
      "Overview",
      "To fix",
      "Sources",
      "People",
      "Evals",
      "Activity",
    ]);
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/admin/overview",
      "/admin/to-fix",
      "/admin/sources",
      "/admin/people",
      "/admin/evals",
      "/admin/activity",
    ]);
  });

  it("groups chats into Today and Previous 7 days and keeps older ones reachable", () => {
    renderRail({
      conversations: [
        chat("a", "Parental leave", at(8, 10)),
        chat("b", "Refund window", at(3)),
        chat("c", "Halvorsen sync", at(5)),
        chat("d", "Old onboarding", at(1) - 20 * 86_400_000),
      ],
    });
    const today = screen.getByRole("region", { name: "Today" });
    expect(within(today).getAllByRole("link").map((link) => link.textContent)).toEqual([
      "Parental leave",
    ]);
    const week = screen.getByRole("region", { name: "Previous 7 days" });
    expect(within(week).getAllByRole("link").map((link) => link.textContent)).toEqual([
      "Halvorsen sync",
      "Refund window",
    ]);
    const older = screen.getByRole("region", { name: "Older" });
    expect(within(older).getByRole("link", { name: "Old onboarding" })).toHaveAttribute(
      "href",
      "/chat/d",
    );
  });

  it("shows the first-visit empty state and no group labels without chats", () => {
    renderRail();
    expect(screen.getByText("Questions you ask show up here.")).toBeInTheDocument();
    expect(screen.queryByText("Today")).toBeNull();
  });

  it("puts a dot on chats still answering, named for screen readers, and takes it off when the turn ends", () => {
    renderRail({
      conversations: [chat("a", "Parental leave", at(8)), chat("b", "Refund window", at(8, 8))],
    });
    const row = (title: string) => screen.getByRole("link", { name: new RegExp(`^${title}`) });
    expect(document.querySelector("[data-answering]")).toBeNull();
    act(() => markAnswering("b", "r-1"));
    expect(row("Refund window")).toHaveAccessibleName("Refund window, answering");
    expect(row("Refund window").querySelector("[data-answering]")).not.toBeNull();
    expect(row("Parental leave").querySelector("[data-answering]")).toBeNull();
    // Only the turn that set the dot clears it.
    act(() => clearAnswering("b", "r-0"));
    expect(row("Refund window").querySelector("[data-answering]")).not.toBeNull();
    act(() => clearAnswering("b", "r-1"));
    expect(document.querySelector("[data-answering]")).toBeNull();
    resetAnswering();
  });

  it("marks only the active row with aria-current", () => {
    renderRail({
      conversations: [chat("a", "Parental leave", at(8)), chat("b", "Refund window", at(8, 8))],
      identity: admin,
      pathname: "/chat/b",
    });
    const current = document.querySelectorAll('[aria-current="page"]');
    expect(current).toHaveLength(1);
    expect(current[0]).toHaveTextContent("Refund window");
    // The base menu button's active state follows the same row.
    expect(document.querySelectorAll('[data-active="true"]')).toHaveLength(1);
    expect(current[0]).toHaveAttribute("data-active", "true");
  });

  it("marks New chat on /chat, Library on /library and Sources on /admin/sources", () => {
    const { unmount } = render(
      <Rail
        beforeSignOut={async () => {}}
        canInvite={false}
        connectedApps={null}
        conversations={[]}
        identity={admin}
        now={NOW}
        onConnectedApps={vi.fn()}
        onDeleteConversation={vi.fn()}
        onNavigate={vi.fn()}
        onMenuFailed={vi.fn()}
        onNameCompany={vi.fn()}
        onNewChat={vi.fn()}
        onRenameConversation={vi.fn()}
        onSearch={vi.fn()}
        onSettings={vi.fn()}
        onSignOutFailed={vi.fn()}
        pathname="/chat"
      />,
      { wrapper: Provider },
    );
    expect(screen.getByRole("link", { name: /New chat/ })).toHaveAttribute("aria-current", "page");
    unmount();
    renderRail({ identity: admin, pathname: "/admin/sources" });
    expect(screen.getByRole("link", { name: "Sources" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: /New chat/ })).not.toHaveAttribute("aria-current");
  });

  it("shows the profile row with department, or Admin for an admin", () => {
    const { unmount } = render(
      <Rail
        beforeSignOut={async () => {}}
        canInvite={false}
        connectedApps={null}
        conversations={[]}
        identity={member}
        now={NOW}
        onConnectedApps={vi.fn()}
        onDeleteConversation={vi.fn()}
        onNavigate={vi.fn()}
        onMenuFailed={vi.fn()}
        onNameCompany={vi.fn()}
        onNewChat={vi.fn()}
        onRenameConversation={vi.fn()}
        onSearch={vi.fn()}
        onSettings={vi.fn()}
        onSignOutFailed={vi.fn()}
        pathname="/chat"
      />,
      { wrapper: Provider },
    );
    expect(screen.getByText("Maya Chen")).toBeInTheDocument();
    expect(screen.getByText("Support")).toBeInTheDocument();
    expect(screen.getByText("MC")).toBeInTheDocument();
    unmount();
    renderRail({ identity: admin });
    expect(screen.getByText("Jordan Ellis")).toBeInTheDocument();
    expect(screen.getByText("Admin", { selector: ".ub-profile-role" })).toBeInTheDocument();
  });

  it("wires Search, Settings, New chat and chat delete", () => {
    const handlers = renderRail({ conversations: [chat("a", "Parental leave", at(8))] });
    fireEvent.click(screen.getByRole("button", { name: /Search/ }));
    pickInAccountMenu("Settings");
    fireEvent.click(screen.getByRole("link", { name: /New chat/ }));
    pickInChatMenu("Parental leave", "Delete");
    expect(handlers.onSearch).toHaveBeenCalledOnce();
    expect(handlers.onSettings).toHaveBeenCalledOnce();
    expect(handlers.onNewChat).toHaveBeenCalledOnce();
    expect(handlers.onDeleteConversation).toHaveBeenCalledWith("a");
  });

  describe("renaming a chat", () => {
    const start = () => {
      const handlers = renderRail({ conversations: [chat("a", "Parental leave", at(8)), chat("b", "Refunds", at(8))] });
      pickInChatMenu("Parental leave", "Rename");
      return { handlers, field: screen.getByRole("textbox", { name: "Rename Parental leave" }) as HTMLInputElement };
    };

    it("edits the name in its row, all selected, and saves on Enter with focus back on the row", () => {
      const { handlers, field } = start();
      expect(field).toHaveFocus();
      expect(field.value.slice(field.selectionStart!, field.selectionEnd!)).toBe("Parental leave");
      expect(field).toHaveAttribute("maxLength", "80");
      fireEvent.change(field, { target: { value: "Leave in Lisbon" } });
      fireEvent.keyDown(field, { key: "Enter", isComposing: true });
      expect(handlers.onRenameConversation).not.toHaveBeenCalled();
      fireEvent.keyDown(field, { key: "Enter" });
      expect(handlers.onRenameConversation).toHaveBeenCalledExactlyOnceWith("a", "Leave in Lisbon");
      expect(screen.getByRole("link", { name: "Parental leave" })).toHaveFocus();
    });

    it("Escape keeps the old name, and is the field's own", () => {
      const { handlers, field } = start();
      fireEvent.change(field, { target: { value: "Something else" } });
      expect(fireEvent.keyDown(field, { key: "Escape" })).toBe(false);
      expect(handlers.onRenameConversation).not.toHaveBeenCalled();
      expect(screen.getByRole("link", { name: "Parental leave" })).toHaveFocus();
    });

    it("saves when the field is left, without taking focus back", () => {
      const { handlers, field } = start();
      fireEvent.change(field, { target: { value: "Leave" } });
      act(() => screen.getByRole("link", { name: "Refunds" }).focus());
      expect(handlers.onRenameConversation).toHaveBeenCalledExactlyOnceWith("a", "Leave");
      expect(screen.getByRole("link", { name: "Refunds" })).toHaveFocus();
    });
  });

  it("a new outcome marks Library and the menu's Your requests", () => {
    renderRail({ newOutcome: true });
    expect(screen.getByRole("link", { name: /Library/ })).toContainElement(screen.getByRole("img", { name: "New outcome in Your requests" }));
    fireEvent.click(screen.getByRole("button", { name: /^Account menu/ }));
    expect(screen.getByRole("menuitem", { name: "Your requests New outcome" })).toBeInTheDocument();
  });

  it("fetches the Settings code when the account menu opens, not before", () => {
    renderRail();
    const row = screen.getByRole("button", { name: "Account menu, Maya Chen Support" });
    vi.mocked(prefetchSettings).mockClear();
    act(() => row.focus());
    expect(prefetchSettings).not.toHaveBeenCalled();
    fireEvent.click(row);
    expect(prefetchSettings).toHaveBeenCalledOnce();
  });

  it("puts every control in the Tab order in reading order, as native links and buttons", () => {
    renderRail({ conversations: [chat("a", "Parental leave", at(8))], identity: admin });
    const rail = screen.getByRole("complementary", { name: "Workspace" });
    const controls = Array.from(rail.querySelectorAll<HTMLElement>("a[href], button"));
    // Native elements: Enter and Space work without a script, and nothing is taken out of the Tab order.
    expect(controls.every((element) => element.tabIndex === 0 && !element.hasAttribute("disabled"))).toBe(true);
    expect(controls.map((element) => element.querySelector(".ub-row-label, .ub-profile-name")?.textContent ?? element.getAttribute("aria-label"))).toEqual([
      "New chat",
      "Search",
      "Library",
      "Overview",
      "To fix",
      "Sources",
      "People",
      "Evals",
      "Activity",
      "Parental leave",
      "More for Parental leave",
      "Jordan Ellis",
    ]);
    expect(screen.getByRole("link", { name: /New chat/ })).toHaveAttribute("aria-keyshortcuts", "Control+N");
    expect(screen.getByRole("button", { name: /Search/ })).toHaveAttribute("aria-keyshortcuts", "Control+K");
  });

  it("shows each shortcut as separate key caps beside its row", () => {
    renderRail();
    const caps = (name: RegExp) =>
      Array.from(screen.getByRole("link", { name }).querySelectorAll("kbd[data-slot=kbd]")).map((k) => k.textContent);
    expect(caps(/New chat/)).toEqual(["Ctrl", "N"]);
    expect(Array.from(screen.getByRole("button", { name: /Search/ }).querySelectorAll("kbd[data-slot=kbd]")).map((k) => k.textContent)).toEqual(["Ctrl", "K"]);
    // The caps are decoration: the row's name stays the label, the shortcut is announced by aria-keyshortcuts.
    expect(screen.getByRole("link", { name: /New chat/ })).toHaveAccessibleName("New chat");
  });

  it("is a docked rail, never a dialog", () => {
    renderRail();
    expect(screen.getByRole("complementary", { name: "Workspace" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
