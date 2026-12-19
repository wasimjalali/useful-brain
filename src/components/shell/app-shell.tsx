"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";

import type { WorkspaceIdentity } from "@/app/actions";
import { saveWorkspaceAction } from "@/app/settings-actions";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { useMediaQuery } from "@/lib/use-media-query";
import type { ActionResult } from "@/lib/rag/app-errors";
import type { EmbeddingStorageStatus } from "@/lib/rag/storage-records";
import type { KnowledgeInventory } from "@/lib/store/knowledge-inventory";
import type { WorkspaceBranding } from "@/lib/workspace-branding";

import { prefetchSearch, SearchHost, SettingsHost } from "./lazy-overlays";
import { conversationIdFromPath, routeFamily } from "./nav";
import { OverlayBoundary } from "./overlay-boundary";
import { clampPanel, PANEL_DEFAULT, PanelGrip, panelMax } from "./panel-grip";
import { Rail } from "./rail";
import {
  ShellContext,
  type ConversationSummary,
  type PanelRegistration,
  type ShellContextValue,
} from "./shell-context";
import { GlobalShortcuts, modalLayerOpen } from "./shortcuts";
import { Toasts, useToastStack } from "./toasts";
import { WorkspaceBrandingProvider } from "./workspace-branding";

import "./shell.css";

/** The docked rail's width (shell.css sets --sidebar-width) plus the stage's margin beside it. */
const RAIL_WIDTH = 258;

export type AppShellProps = {
  children: ReactNode;
  deleteConversationAction: (conversationId: string) => Promise<ActionResult<null>>;
  embeddingStorageStatus: EmbeddingStorageStatus;
  identity: WorkspaceIdentity | null;
  initialConversations: ConversationSummary[];
  retrievalMode: KnowledgeInventory["retrievalMode"];
  retrievalReady: boolean;
  workspace: WorkspaceBranding;
};

export function AppShell({
  children,
  deleteConversationAction,
  identity,
  initialConversations,
  retrievalMode,
  retrievalReady,
  workspace: initialWorkspace,
}: AppShellProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const [conversations, setConversations] = useState(initialConversations);
  const [conversationError, setConversationError] = useState<string | null>(null);
  const [newChatNonce, setNewChatNonce] = useState(0);
  const [searchOpen, setSearchOpen] = useState(false);
  const [now] = useState(() => Date.now());
  const [workspace, setWorkspace] = useState(initialWorkspace);
  const toastStack = useToastStack();
  const showToast = toastStack.show;

  // Desktop only (decision 0004): the rail is always docked. From 1200px the evidence panel is a 380px second
  // stage; narrower, it's a right sheet over the page. Desktop is the default until the client reads the viewport.
  const narrow = useMediaQuery("(max-width: 1199px)");

  const [panel, setPanel] = useState<PanelRegistration | null>(null);
  const [panelHost, setPanelHost] = useState<HTMLElement | null>(null);
  // The docked panel's width, set by its grip. It never passes 62% of the space beside the rail nor leaves the page
  // under 400px, so it follows the window: a narrower window shows it narrower without forgetting the picked width.
  const [panelWidth, setPanelWidth] = useState(PANEL_DEFAULT);
  const [windowWidth, setWindowWidth] = useState<number | null>(null);
  useEffect(() => {
    const read = () => setWindowWidth(window.innerWidth);
    read();
    window.addEventListener("resize", read);
    return () => window.removeEventListener("resize", read);
  }, []);
  const maxPanel = windowWidth === null ? PANEL_DEFAULT : panelMax(windowWidth, RAIL_WIDTH);
  const shownPanelWidth = clampPanel(panelWidth, maxPanel);
  const panelMode = !panel || narrow ? undefined : panel.expanded ? "expanded" : "docked";

  // Escape closes the side panel, unless a layer above it owns the key: an open dialog, alert dialog, sheet or popover
  // (modalLayerOpen checks their dialog roles), or any layer that already handled it (defaultPrevented). Menus aren't
  // among the roles modalLayerOpen checks.
  useEffect(() => {
    if (!panel || narrow) {
      return;
    }
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented || modalLayerOpen()) {
        return;
      }
      panel?.onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [panel, narrow]);

  // New chat from a saved conversation leaves the URL where it was (the blank
  // chat remounts in place), so the active rail row follows this marker: the
  // path New chat was chosen on, valid until the path changes.
  const [freshFromPath, setFreshFromPath] = useState<string | null>(null);
  if (freshFromPath !== null && freshFromPath !== pathname) {
    setFreshFromPath(null);
  }
  const activePath = freshFromPath !== null ? "/chat" : pathname;
  const newChat = useCallback((options?: { pushUrl?: boolean }) => {
    setNewChatNonce((value) => value + 1);
    setFreshFromPath(pathname);
    // The URL must say /chat too, so a reload or a shared link opens the blank
    // chat rather than the conversation that was on screen. pushState keeps
    // that conversation one Back away; Next syncs usePathname without a navigation. A blank chat's query (a scope,
    // an open reader) belongs to the chat being left, so it goes too, replaced in place: a blank chat has nothing
    // to go Back to. View as carries over: the new chat still asks as that person.
    if (options?.pushUrl !== false) {
      const viewAs = new URLSearchParams(window.location.search).get("viewAs");
      const target = viewAs ? `/chat?viewAs=${encodeURIComponent(viewAs)}` : "/chat";
      if (`${window.location.pathname}${window.location.search}` !== target) {
        if (window.location.pathname === "/chat") window.history.replaceState(null, "", target);
        else window.history.pushState(null, "", target);
      }
    }
  }, [pathname]);
  const openSearch = useCallback(() => setSearchOpen(true), []);
  // ⌘K has no hover to prefetch on, so search's chunk loads once the shell is up: typing right after ⌘K must reach
  // the search field, not the page underneath.
  useEffect(() => {
    void prefetchSearch();
  }, []);

  const withSettings = useCallback(
    (open: boolean) => {
      const params = new URLSearchParams(searchParams?.toString() ?? "");
      if (open) {
        params.set("settings", "1");
      } else {
        params.delete("settings");
      }
      const query = params.toString();
      return query ? `${pathname}?${query}` : pathname;
    },
    [pathname, searchParams],
  );
  const settingsOpen = searchParams?.get("settings") === "1";
  // history.pushState/replaceState, not the router: Next folds them into
  // useSearchParams without navigating, so a mounted chat and its in-flight
  // answer survive opening Settings.
  const openSettings = useCallback(
    () => window.history.pushState(null, "", withSettings(true)),
    [withSettings],
  );
  const closeSettings = useCallback(
    () => window.history.replaceState(null, "", withSettings(false)),
    [withSettings],
  );

  const upsertConversation = useCallback((id: string, title: string) => {
    setConversations((current) => {
      const existing = current.find((conversation) => conversation.id === id);
      const stamp = Date.now();
      return [
        {
          id,
          title: existing?.title ?? title,
          createdAt: existing?.createdAt ?? stamp,
          updatedAt: stamp,
        },
        ...current.filter((conversation) => conversation.id !== id),
      ];
    });
  }, []);

  // Delete with Undo: the chat leaves the rail (and its page) at once, and Brain deletes it only once the toast ends
  // (it times out or is dismissed). Undo puts it back where it was. A failed delete puts it back and says why.
  const removeConversation = useCallback(
    (id: string) => {
      const index = conversations.findIndex((conversation) => conversation.id === id);
      if (index < 0) {
        return;
      }
      const removed = conversations[index];
      const wasOpen = conversationIdFromPath(pathname) === id;
      const restore = () =>
        setConversations((current) =>
          current.some((conversation) => conversation.id === id)
            ? current
            : [...current.slice(0, index), removed, ...current.slice(index)],
        );
      setConversationError(null);
      setConversations((current) => current.filter((conversation) => conversation.id !== id));
      if (wasOpen) {
        newChat();
        router.push("/chat");
      }
      const fail = (message: string) => {
        restore();
        setConversationError(message);
      };
      showToast({
        key: `chat-delete-${id}`,
        text: "Chat deleted.",
        onUndo: () => {
          restore();
          // Back to the chat only from the blank chat the delete left; elsewhere, Undo doesn't move anyone.
          if (wasOpen && window.location.pathname === "/chat") router.push(`/chat/${id}`);
        },
        onDone: () => {
          deleteConversationAction(id).then(
            (result) => {
              if (!result.ok) fail(result.error.message);
            },
            () => fail("Couldn't delete the chat. Try again."),
          );
        },
      });
    },
    [conversations, deleteConversationAction, newChat, pathname, router, showToast],
  );

  const saveWorkspace = useCallback(
    async (branding: WorkspaceBranding) => {
      const result = await saveWorkspaceAction(branding);
      if (!result.ok) {
        return result.error.message;
      }
      setWorkspace(result.data);
      showToast({ key: "workspace-saved", text: "Names saved." });
      return null;
    },
    [showToast],
  );

  // Closing the side panel returns focus to what opened it, as a dialog does: the focused control leaves with the
  // panel. The opener is the element focused outside the panel when one registers (a panel's own Expand re-registers
  // from inside it, and keeps the opener). Focus moves only if it was lost, and only once the page is no longer inert.
  const panelOpener = useRef<HTMLElement | null>(null);
  const registerPanel = useCallback((registration: PanelRegistration | null) => {
    const active = document.activeElement;
    if (registration && active instanceof HTMLElement && active !== document.body && !active.closest(".ub-panel-body")) {
      panelOpener.current = active;
    }
    setPanel(registration);
  }, []);
  const panelOpen = panel !== null;
  useEffect(() => {
    if (panelOpen) return;
    const opener = panelOpener.current;
    panelOpener.current = null;
    const active = document.activeElement;
    if (opener?.isConnected && (active === null || active === document.body)) opener.focus();
  }, [panelOpen]);

  const context = useMemo<ShellContextValue>(
    () => ({
      identity,
      conversations,
      retrievalReady,
      upsertConversation,
      removeConversation,
      conversationError,
      newChatNonce,
      newChat,
      openSearch,
      openSettings,
      panelHost,
      panelDocked: !narrow,
      registerPanel,
      retrievalMode,
      showToast,
    }),
    [
      narrow,
      retrievalMode,
      conversationError,
      conversations,
      identity,
      newChat,
      newChatNonce,
      openSearch,
      openSettings,
      panelHost,
      registerPanel,
      removeConversation,
      retrievalReady,
      showToast,
      upsertConversation,
    ],
  );

  // Page change is two beats: the old page fades out on the click, the new
  // one rises in once the route family changes.
  const family = routeFamily(pathname);
  const [leavingFrom, setLeavingFrom] = useState<string | null>(null);
  useEffect(() => {
    if (!leavingFrom) {
      return;
    }
    const timer = setTimeout(() => setLeavingFrom(null), 700);
    return () => clearTimeout(timer);
  }, [leavingFrom]);
  function onShellClick(event: MouseEvent<HTMLDivElement>) {
    const link = (event.target as HTMLElement).closest<HTMLAnchorElement>("a[data-nav]");
    if (!link || event.metaKey || event.ctrlKey || event.shiftKey) {
      return;
    }
    const href = link.getAttribute("href") ?? "";
    if (routeFamily(href.split("?")[0]) !== family) {
      setLeavingFrom(family);
    }
  }

  return (
    <ShellContext.Provider value={context}>
      <WorkspaceBrandingProvider value={workspace}>
        <SidebarProvider
          className="ub-shell"
          cookieName={null}
          data-panel={panelMode}
          keyboardShortcut={null}
          mobileBreakpoint={null}
          onClick={onShellClick}
        >
          <Rail
            conversationError={conversationError}
            conversations={conversations}
            identity={identity}
            now={now}
            onDeleteConversation={removeConversation}
            onNewChat={newChat}
            onSearch={openSearch}
            onSettings={openSettings}
            pathname={activePath}
          />
          {/* Expanded, the panel takes the stage's place: the page beside it is hidden and out of the tab order. */}
          <SidebarInset aria-hidden={panelMode === "expanded" || undefined} className="ub-stage" inert={panelMode === "expanded"}>
            <div
              className="ub-page"
              data-leaving={leavingFrom === family ? "true" : undefined}
              key={family}
            >
              {children}
            </div>
          </SidebarInset>
          {panelMode === "docked" ? (
            <PanelGrip max={maxPanel} onResize={setPanelWidth} width={shownPanelWidth} />
          ) : null}
          {panelMode ? (
            // The width is the grip's, so it's computed, not a static style.
            <div className="ub-panel" style={{ flexBasis: shownPanelWidth }}>
              <div className="ub-panel-body" ref={setPanelHost} />
            </div>
          ) : null}
        </SidebarProvider>

        <Sheet
          onOpenChange={(open) => {
            if (!open) panel?.onClose();
          }}
          open={panel !== null && narrow}
        >
          <SheetContent aria-describedby={undefined} className="ub-sheet-right" showCloseButton={false} side="right">
            <SheetTitle className="sr-only">{panel?.label}</SheetTitle>
            <div className="ub-panel-body" ref={setPanelHost} />
          </SheetContent>
        </Sheet>

        <GlobalShortcuts
          onNewChat={() => {
            newChat();
            router.push("/chat");
          }}
          onSearch={openSearch}
        />

        {searchOpen ? (
          <OverlayBoundary
            onCrash={(message) => {
              setSearchOpen(false);
              showToast({ key: "search-crashed", text: message, tone: "error" });
            }}
            what="search"
          >
            <SearchHost onClose={() => setSearchOpen(false)} />
          </OverlayBoundary>
        ) : null}
        {settingsOpen ? (
          <OverlayBoundary
            onCrash={(message) => {
              closeSettings();
              showToast({ key: "settings-crashed", text: message, tone: "error" });
            }}
            what="settings"
          >
            <SettingsHost identity={identity} onClose={closeSettings} onSaveWorkspace={saveWorkspace} />
          </OverlayBoundary>
        ) : null}
        <Toasts onDismiss={toastStack.dismiss} onUndo={toastStack.undo} toasts={toastStack.toasts} />
      </WorkspaceBrandingProvider>
    </ShellContext.Provider>
  );
}
