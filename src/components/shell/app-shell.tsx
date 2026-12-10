"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";

import type { WorkspaceIdentity } from "@/app/actions";
import { SearchHost } from "@/components/search/search-host";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { useMediaQuery } from "@/lib/use-media-query";
import type { ActionResult } from "@/lib/rag/app-errors";
import type { EmbeddingStorageStatus } from "@/lib/rag/storage-records";
import type { KnowledgeInventory } from "@/lib/store/knowledge-inventory";

import { conversationIdFromPath, routeFamily } from "./nav";
import { Rail } from "./rail";
import { SettingsHost } from "./settings-host";
import {
  ShellContext,
  type ConversationSummary,
  type PanelRegistration,
  type ShellContextValue,
} from "./shell-context";
import { GlobalShortcuts, modalLayerOpen } from "./shortcuts";

import "./shell.css";

export type AppShellProps = {
  children: ReactNode;
  deleteConversationAction: (conversationId: string) => Promise<ActionResult<null>>;
  embeddingStorageStatus: EmbeddingStorageStatus;
  identity: WorkspaceIdentity | null;
  initialConversations: ConversationSummary[];
  retrievalMode: KnowledgeInventory["retrievalMode"];
  retrievalReady: boolean;
};

export function AppShell({
  children,
  deleteConversationAction,
  identity,
  initialConversations,
  retrievalReady,
}: AppShellProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const [conversations, setConversations] = useState(initialConversations);
  const [conversationError, setConversationError] = useState<string | null>(null);
  const [newChatNonce, setNewChatNonce] = useState(0);
  const [searchOpen, setSearchOpen] = useState(false);
  const [now] = useState(() => Date.now());

  // Desktop only (decision 0004): the rail is always docked. From 1200px the evidence panel is a 380px second
  // stage; narrower, it's a right sheet over the page. Desktop is the default until the client reads the viewport.
  const narrow = useMediaQuery("(max-width: 1199px)");

  const [panel, setPanel] = useState<PanelRegistration | null>(null);
  const [panelHost, setPanelHost] = useState<HTMLElement | null>(null);

  // Escape closes the side panel. A Radix layer above it (a dialog, a menu) takes Escape first and marks it handled.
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
    // that conversation one Back away; Next syncs usePathname without a navigation.
    if (options?.pushUrl !== false && window.location.pathname !== "/chat") {
      window.history.pushState(null, "", "/chat");
    }
  }, [pathname]);
  const openSearch = useCallback(() => setSearchOpen(true), []);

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

  const removeConversation = useCallback(
    async (id: string) => {
      setConversationError(null);
      const result = await deleteConversationAction(id);
      if (!result.ok) {
        setConversationError(result.error.message);
        return result.error.message;
      }
      setConversations((current) => current.filter((conversation) => conversation.id !== id));
      if (conversationIdFromPath(pathname) === id) {
        newChat();
        router.push("/chat");
      }
      return null;
    },
    [deleteConversationAction, newChat, pathname, router],
  );

  const registerPanel = useCallback(
    (registration: PanelRegistration | null) => setPanel(registration),
    [],
  );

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
      registerPanel,
    }),
    [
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
      <SidebarProvider
        className="ub-shell"
        cookieName={null}
        keyboardShortcut={null}
        mobileBreakpoint={null}
        onClick={onShellClick}
      >
        <Rail
          conversationError={conversationError}
          conversations={conversations}
          identity={identity}
          now={now}
          onDeleteConversation={(id) => void removeConversation(id)}
          onNewChat={newChat}
          onSearch={openSearch}
          onSettings={openSettings}
          pathname={activePath}
        />
        <SidebarInset className="ub-stage">
          <div
            className="ub-page"
            data-leaving={leavingFrom === family ? "true" : undefined}
            key={family}
          >
            {children}
          </div>
        </SidebarInset>
        {panel && !narrow ? (
          <div className="ub-panel">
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
        <SearchHost onClose={() => setSearchOpen(false)} />
      ) : null}
      {settingsOpen ? (
        <SettingsHost identity={identity} onClose={closeSettings} />
      ) : null}
    </ShellContext.Provider>
  );
}
