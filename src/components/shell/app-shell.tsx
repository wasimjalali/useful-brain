"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  useTransition,
  type ReactNode,
} from "react";

import type { ChatRetention } from "@/lib/contracts/chat-retention";
import type { WorkspaceIdentity } from "@/app/actions";
import { saveWorkspaceAction } from "@/app/settings-actions";
import { problemText } from "@/components/auth/sign-in-again";
import { MenuIcon } from "@/components/icons";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { useMediaQuery } from "@/lib/use-media-query";
import { cleanChatTitle } from "@/lib/chat/chat-title";
import type { ConversationTitle } from "@/lib/contracts/chat";
import { isConnectorPanel } from "@/lib/contracts/settings-view";
import type { ActionResult } from "@/lib/rag/app-errors";
import type { EmbeddingStorageStatus } from "@/lib/rag/storage-records";
import type { KnowledgeInventory } from "@/lib/store/knowledge-inventory";
import { forgetTitles } from "@/lib/dictation/title-list";
import { fullLoad } from "@/lib/full-load";
import type { WorkspaceBranding, WorkspaceNames } from "@/lib/workspace-branding";

import { forgetNewChatFile } from "../chat/chat-file-link";
import { forgetChat, forgetChats } from "../chat/chat-memory";
import { draftAbout, NEW_CHAT, readDraft, unsentThen, writeDraft, type AboutDocument } from "../chat/drafts";

import { prefetchSearch, SearchHost, SettingsHost } from "./lazy-overlays";
import { deleteChat, renameChat } from "./chat-requests";
import { conversationIdFromPath, routeFamily } from "./nav";
import { OverlayBoundary } from "./overlay-boundary";
import { markPagesChanged, takeRefresh } from "./page-freshness";
import { PageSkeleton } from "./page-skeleton";
import { clampPanel, PANEL_DEFAULT, PanelGrip, panelMax } from "./panel-grip";
import { Rail } from "./rail";
import { SidebarInset, SidebarProvider } from "./rail-parts";
import {
  ShellContext,
  type ConversationSummary,
  type PanelRegistration,
  type SettingsPlace,
  type ShellContextValue,
  useAddressWrite,
  opensSettings,
} from "./shell-context";
import { GlobalShortcuts, modalLayerOpen } from "./shortcuts";
import { signOut } from "./sign-out";
import { Toasts, useToastStack } from "./toasts";
import { WorkspaceBrandingProvider } from "./workspace-branding";

import "./shell.css";

/** The docked rail's width (shell.css sets --sidebar-width) plus the stage's margin beside it. */
const RAIL_WIDTH = 258;

/** How long a switch may take before a skeleton replaces the page being left. Most switches never get here. */
export const SLOW_PAGE_MS = 400;

/** How long after a delete is sent a reload leaves the chat out: its list may have been read before the delete landed. */
const DELETE_SETTLE_MS = 15_000;
const SENT_DELETES = "ub-sent-chat-deletes";

/** The chats this tab sent for deletion a moment ago, each with when. */
function sentDeletes(): { id: string; at: number }[] {
  try {
    const stored: { id: string; at: number }[] = JSON.parse(window.sessionStorage.getItem(SENT_DELETES) ?? "[]");
    return stored.filter((item) => Date.now() - item.at < DELETE_SETTLE_MS);
  } catch (error) {
    console.error("sent_deletes_read_failed", error);
    return [];
  }
}

/** Remembers a chat as just sent for deletion, or forgets it. Storage being off never stops the delete. */
function noteSentDelete(id: string, sent: boolean): void {
  const others = sentDeletes().filter((item) => item.id !== id);
  try {
    window.sessionStorage.setItem(SENT_DELETES, JSON.stringify(sent ? [...others, { id, at: Date.now() }] : others));
  } catch (error) {
    console.error("sent_deletes_write_failed", error);
  }
}

const noSubscription = () => () => {};

const railLinks = () => [...document.querySelectorAll<HTMLElement>("#app-rail a")];

/** Only a press on the scrim dismisses a sheet. */
function keepUnlessScrim(event: CustomEvent<{ originalEvent: PointerEvent }>) {
  const target = event.detail.originalEvent.target as Element;
  if (!target.closest('[data-slot="sheet-overlay"]')) event.preventDefault();
}

export type AppShellProps = {
  /** The person can invite people. Left out, they can't. */
  canInvite?: boolean;
  /** The person can add a file to a chat. Left out, they can't. */
  chatFiles?: boolean;
  children: ReactNode;
  /** The names of the person's own connected apps. Null while that's off here. */
  connectedApps?: string[] | null;
  /** Defaults to DELETE /api/conversations/<id>. */
  deleteConversation?: (id: string) => Promise<ActionResult<null>>;
  embeddingStorageStatus: EmbeddingStorageStatus;
  identity: WorkspaceIdentity | null;
  initialConversations: ConversationSummary[];
  /** How long chats are kept after their last message: a line under them says so. */
  keepChats?: ChatRetention;
  /** Defaults to PATCH /api/conversations/<id>. */
  renameConversation?: (id: string, title: string) => Promise<ActionResult<ConversationTitle>>;
  retrievalMode: KnowledgeInventory["retrievalMode"];
  retrievalReady: boolean;
  /** When the person's newest unseen request outcome was set: Library gets a dot. */
  unseenOutcomeAt?: number | null;
  workspace: WorkspaceBranding;
};

export function AppShell({
  canInvite = false,
  chatFiles = false,
  children,
  connectedApps = null,
  deleteConversation = deleteChat,
  embeddingStorageStatus,
  identity,
  initialConversations,
  keepChats = null,
  renameConversation = renameChat,
  retrievalMode,
  retrievalReady,
  unseenOutcomeAt = null,
  workspace: initialWorkspace,
}: AppShellProps) {
  // Ready with none stored is a library emptied by deletes.
  const documentsLive = identity?.isAdmin === true && retrievalReady && embeddingStorageStatus.storedDocuments > 0;
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const [conversations, setConversations] = useState(initialConversations);
  const [conversationError, setConversationError] = useState<string | null>(null);
  // A reload sends a waiting delete (toasts.tsx) while the new page reads the list, so the list can still hold the
  // chat. It's dropped once, in the browser: the server renders without this tab's storage.
  const inBrowser = useSyncExternalStore(noSubscription, () => true, () => false);
  const [droppedSent, setDroppedSent] = useState(false);
  if (inBrowser && !droppedSent) {
    setDroppedSent(true);
    const gone = new Set(sentDeletes().map((item) => item.id));
    if (gone.size > 0) setConversations((current) => current.filter((conversation) => !gone.has(conversation.id)));
  }
  const [newChatNonce, setNewChatNonce] = useState(0);
  // Search while it's open, and the question it opened to look for, if any.
  const [search, setSearch] = useState<{ documentsFor?: string } | null>(null);
  const [now] = useState(() => Date.now());
  const [workspace, setWorkspace] = useState(initialWorkspace);
  // Compared by time, not cleared: a refresh that brings a newer outcome shows the dot again.
  const [outcomesSeenThrough, setOutcomesSeenThrough] = useState(0);
  const markOutcomesSeen = useCallback(
    (through: number) => setOutcomesSeenThrough((current) => Math.max(current, through)),
    [],
  );
  const toastStack = useToastStack();
  const showToast = toastStack.show;
  /** Chat deletes on their way to Brain. */
  const deleting = useRef(new Set<Promise<void>>());

  // From 1200px the evidence panel is a second stage; narrower, it's a right sheet over the page. Desktop is the
  // default until the client reads the viewport.
  const narrow = useMediaQuery("(max-width: 1199px)");

  // Under 768px the rail doesn't fit beside the page (decision 0027): it's a left sheet behind the bar's menu button.
  // Until the client reads the viewport, shell.css hides the docked rail there and shows the bar.
  const phone = useMediaQuery("(max-width: 767px)");
  const [menuOpen, setMenuOpen] = useState(false);
  if (menuOpen && !phone) setMenuOpen(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  // Search or Settings, picked in the menu: it opens once the menu is gone, so closing it gives focus to the button.
  const afterMenu = useRef<(() => void) | null>(null);

  const [panel, setPanel] = useState<PanelRegistration | null>(null);
  const [panelHost, setPanelHost] = useState<HTMLElement | null>(null);
  // The docked panel and the sheet both offer a host. The one going away (a closing sheet is last) takes only itself.
  const attachPanelHost = useCallback((node: HTMLDivElement) => {
    setPanelHost(node);
    return () => setPanelHost((host) => (host === node ? null : host));
  }, []);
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
  // The browser's Back before /chat arrives returns to that same path, so the path never changes here either.
  useEffect(() => {
    const onPopState = () => {
      setMenuOpen(false);
      if (window.location.pathname !== "/chat") setFreshFromPath(null);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  // A switch is a transition: the page being left stays up, whole, until the next one is ready, so no loading fallback
  // ever paints (React would hold the finished page back until 300 ms after it). The rail follows the click at once,
  // and only a page still missing after SLOW_PAGE_MS shows its skeleton, drawn here and not as a Suspense fallback.
  const [switching, startSwitch] = useTransition();
  const [target, setTarget] = useState("");
  const [slowTarget, setSlowTarget] = useState<string | null>(null);
  const navigate = useCallback(
    (href: string) => {
      setTarget(href);
      setSlowTarget(null);
      setMenuOpen(false);
      startSwitch(() => {
        // Back to the same chat before /chat arrives (Undo, or its row): the path never changes, so the marker goes here.
        if (href.split("?")[0] !== "/chat") setFreshFromPath(null);
        router.push(href);
      });
    },
    [router],
  );
  useEffect(() => {
    if (!switching) return;
    const timer = setTimeout(() => setSlowTarget(target), SLOW_PAGE_MS);
    return () => clearTimeout(timer);
  }, [switching, target]);
  // A held question whose page never came (the person went elsewhere, or Back) is the blank chat's unsent one again.
  const [heldQuestion, setHeldQuestion] = useState<ShellContextValue["heldQuestion"]>(null);
  const holdQuestion = useCallback(
    (text: string | null, about?: AboutDocument) => setHeldQuestion(text === null ? null : { text, to: target, about }),
    [target],
  );
  useEffect(() => {
    if (heldQuestion === null || switching || pathname === "/chat") return;
    writeDraft(NEW_CHAT, unsentThen(heldQuestion.text, readDraft(NEW_CHAT)), undefined, draftAbout(NEW_CHAT) ?? heldQuestion.about);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setHeldQuestion(null);
  }, [heldQuestion, pathname, switching]);
  const targetPath = target.split("?")[0];
  const newChatComing = switching && freshFromPath !== null && targetPath === "/chat";
  // New chat blanks an open chat before /chat arrives, so there a skeleton would cover the composer in use.
  const alreadyBlank = targetPath === "/chat" && routeFamily(pathname) === "/chat";
  // Nor over the page a switch stays on (a filter or period in the address): it keeps its place until the next one.
  // After New chat the path hasn't moved either, but what's up is the blank chat, so another page gets its skeleton.
  const slowPath = switching && slowTarget === target && !alreadyBlank && (targetPath !== pathname || freshFromPath !== null) ? targetPath : null;

  const [landedOn] = useState(pathname);
  const [navigated, setNavigated] = useState(false);
  if (!navigated && pathname !== landedOn) {
    setNavigated(true);
  }

  const activePath = switching ? targetPath : freshFromPath !== null ? "/chat" : pathname;
  const newChat = useCallback((options?: { chosen?: boolean; pushUrl?: boolean }) => {
    // Coming from anywhere else, New chat brings back the question left in the blank chat. View as shows no draft, so
    // it counts as elsewhere.
    const { pathname: at, search } = window.location;
    if (options?.chosen && at === "/chat" && !new URLSearchParams(search).has("viewAs")) {
      writeDraft(NEW_CHAT, "");
      forgetNewChatFile();
    } else if (!options?.chosen && options?.pushUrl === false) {
      // Ask about this brings its own document, which takes the place of one picked earlier.
      writeDraft(NEW_CHAT, readDraft(NEW_CHAT));
    }
    setNewChatNonce((value) => value + 1);
    setFreshFromPath(pathname);
    // The URL must say /chat too, so a reload or a shared link opens the blank
    // chat rather than the conversation that was on screen. pushState keeps
    // that conversation one Back away; Next syncs usePathname without a navigation. A blank chat's query (a scope,
    // an open reader, View as) belongs to the chat being left, so it goes too, replaced in place: a blank chat has
    // nothing to go Back to. The rail's New chat link and Cmd+N then navigate to the same bare /chat.
    // From any other page there's no chat to blank in place: the caller's navigation brings the blank chat.
    if (options?.pushUrl !== false && routeFamily(pathname) === "/chat" && `${window.location.pathname}${window.location.search}` !== "/chat") {
      if (window.location.pathname === "/chat") window.history.replaceState(null, "", "/chat");
      else window.history.pushState(null, "", "/chat");
    }
  }, [pathname]);
  const openSearch = useCallback(() => setSearch({}), []);
  const searchDocuments = useCallback((question: string) => setSearch({ documentsFor: question }), []);
  // ⌘K has no hover to prefetch on, so search's chunk loads once the shell is up: typing right after ⌘K must reach
  // the search field, not the page underneath.
  useEffect(() => {
    void prefetchSearch();
  }, []);

  const settingsParam = searchParams?.get("settings");
  const settingsOpen = opensSettings(settingsParam);
  // history.pushState/replaceState, not the router: Next folds them into
  // useSearchParams without navigating, so a mounted chat and its in-flight
  // answer survive opening Settings.
  const writeAddress = useAddressWrite(switching);
  /** Where Settings was last opened; General when left out. */
  const [settingsAt, setSettingsAt] = useState<SettingsPlace | undefined>();
  const openSettings = useCallback(
    (place?: SettingsPlace) =>
      writeAddress(() => {
        const params = new URLSearchParams(window.location.search);
        if (opensSettings(params.get("settings"))) return;
        setSettingsAt(place);
        params.set("settings", "1");
        window.history.pushState(null, "", `${window.location.pathname}?${params}`);
      }),
    [writeAddress],
  );
  const closeSettings = useCallback(
    () =>
      writeAddress(() => {
        const params = new URLSearchParams(window.location.search);
        params.delete("settings");
        const query = params.toString();
        window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
      }),
    [writeAddress],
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

  // Pages kept by Next's client cache or a prefetch are read again behind the paint when something this tab did can show
  // on them. Chats read themselves again (use-saved-chat.ts).
  useEffect(() => {
    if (routeFamily(pathname) !== "/chat" && takeRefresh(pathname)) router.refresh();
  }, [pathname, router]);

  // Nothing remembered survives a change of who is asking: another account or access, or View as starting or ending.
  // A new identity only arrives with a refresh, which already emptied Next's cache; View as empties it here.
  const viewAs = searchParams?.get("viewAs") ?? null;
  const access = JSON.stringify(identity && [identity.id, identity.isAdmin, identity.roles, identity.departments, identity.readableDocumentCount]);
  const asker = identity?.id ?? null;
  const lastAsker = useRef({ asker, access, viewAs });
  useEffect(() => {
    const last = lastAsker.current;
    // A failed read of who's asking doesn't forget who it was.
    lastAsker.current = { asker: asker ?? last.asker, access, viewAs };
    // Someone else signed in from another tab. The rail, drafts and everything else here belong to the last person.
    if (last.asker !== null && asker !== null && last.asker !== asker) {
      fullLoad(`${window.location.pathname}${window.location.search}`);
    }
    if (last.access !== access || last.viewAs !== viewAs) {
      forgetChats();
      forgetTitles();
    }
    if (last.viewAs !== viewAs) router.refresh();
  }, [access, asker, router, viewAs]);

  const [deletedChats, setDeletedChats] = useState<ReadonlySet<string>>(new Set());

  // Deleting a chat or undoing it takes the focused control off the page. Focus goes to this rail link once the rail
  // has changed, so the keyboard carries on from there.
  const focusInRail = useRef<string | null>(null);
  useEffect(() => {
    const href = focusInRail.current;
    focusInRail.current = null;
    if (href) railLinks().find((link) => link.getAttribute("href") === href)?.focus();
  }, [conversations]);

  // The rail says what failed. On a phone it's in the menu, usually closed by then, so a toast says it instead.
  const chatChangeFailed = useCallback(
    (message: string) => {
      if (phone) showToast({ key: "chat-change-failed", text: message, tone: "error" });
      else setConversationError(message);
    },
    [phone, showToast],
  );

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
      const restore = () => {
        setDeletedChats((current) => new Set([...current].filter((other) => other !== id)));
        setConversations((current) =>
          current.some((conversation) => conversation.id === id)
            ? current
            : [...current.slice(0, index), removed, ...current.slice(index)],
        );
      };
      if (!wasOpen) {
        // The next chat down, as the rail orders them. Chats are the only links after a chat, so past the last: New
        // chat. The open chat gives way to a new one, whose question field takes the focus (chat-workspace.tsx).
        const links = railLinks().map((link) => link.getAttribute("href"));
        focusInRail.current = links[links.indexOf(`/chat/${id}`) + 1] ?? "/chat";
      }
      forgetChat(id);
      setDeletedChats((current) => new Set(current).add(id));
      setConversationError(null);
      setConversations((current) => current.filter((conversation) => conversation.id !== id));
      if (wasOpen) {
        newChat();
        navigate("/chat");
      }
      const fail = (message: string) => {
        noteSentDelete(id, false);
        restore();
        chatChangeFailed(message);
      };
      showToast({
        key: `chat-delete-${id}`,
        text: "Chat deleted.",
        onUndo: () => {
          // Back to the chat only from the blank chat the delete left; elsewhere, Undo doesn't move anyone.
          const reopen = wasOpen && window.location.pathname === "/chat";
          // Someone already busy in the page or its panel keeps their place, unless that page gives way to the chat.
          const at = document.activeElement;
          if (reopen || !at || at === document.body || at.closest("#app-rail, [data-toast-stack]")) {
            focusInRail.current = `/chat/${id}`;
          }
          restore();
          if (reopen) navigate(`/chat/${id}`);
        },
        onDone: () => {
          noteSentDelete(id, true);
          const sent = deleteConversation(id).then(
            (result) => {
              if (result.ok) markPagesChanged();
              else fail(result.error.message);
            },
            (error: unknown) => {
              console.error("chat_delete_failed", error);
              fail("Couldn't delete the chat. Try again.");
            },
          );
          deleting.current.add(sent);
          void sent.finally(() => deleting.current.delete(sent));
        },
      });
    },
    [chatChangeFailed, conversations, deleteConversation, navigate, newChat, pathname, showToast],
  );

  // The new name shows at once. If Brain refuses it, the old one comes back and the rail says why.
  function rename(id: string, value: string) {
    const title = cleanChatTitle(value);
    const before = conversations.find((conversation) => conversation.id === id)?.title;
    if (!title || before === undefined || title === before) return;
    const show = (next: string, only?: string) =>
      setConversations((current) =>
        current.map((item) => (item.id === id && (only === undefined || item.title === only) ? { ...item, title: next } : item)),
      );
    const fail = (message: string) => {
      show(before, title);
      chatChangeFailed(message);
    };
    setConversationError(null);
    show(title);
    renameConversation(id, title).then(
      (result) => {
        if (!result.ok) fail(result.error.message);
      },
      (error: unknown) => {
        console.error("chat_rename_failed", error);
        fail("Couldn't rename the chat. Try again.");
      },
    );
  }

  const saveWorkspace = useCallback(
    async (names: WorkspaceNames) => {
      const result = await saveWorkspaceAction(names);
      if (!result.ok) {
        return problemText(result.error);
      }
      setWorkspace(result.data);
      markPagesChanged();
      showToast({ key: "workspace-saved", text: "Names saved." });
      return null;
    },
    [showToast],
  );

  // Closing the side panel returns focus to what opened it, as a dialog does: the focused control leaves with the
  // panel. The opener is the element focused outside the panel when one registers (a panel's own Expand re-registers
  // from inside it, and keeps the opener). Focus moves only if it was lost, and only once the page is no longer inert.
  const panelOpener = useRef<HTMLElement | null>(null);
  const fallbackOpener = useRef<PanelRegistration["opener"]>(undefined);
  const registerPanel = useCallback((registration: PanelRegistration | null) => {
    const active = document.activeElement;
    if (registration && active instanceof HTMLElement && active !== document.body && !active.closest(".ub-panel-body")) {
      panelOpener.current = active;
    }
    if (registration) fallbackOpener.current = registration.opener;
    setPanel(registration);
  }, []);
  const panelOpen = panel !== null;
  useEffect(() => {
    if (panelOpen) return;
    const opener = panelOpener.current ?? fallbackOpener.current?.();
    panelOpener.current = null;
    const active = document.activeElement;
    if (opener?.isConnected && (active === null || active === document.body)) opener.focus({ preventScroll: true });
  }, [panelOpen]);

  const context = useMemo<ShellContextValue>(
    () => ({
      chatFiles,
      keepChats,
      identity,
      conversations,
      retrievalReady,
      documentsLive,
      upsertConversation,
      removeConversation,
      deletedChats,
      conversationError,
      newChatNonce,
      newChatChosen: freshFromPath !== null,
      newChatComing,
      newChat,
      navigate,
      switching,
      heldQuestion,
      holdQuestion,
      navigated,
      outcomesSeenThrough,
      markOutcomesSeen,
      openSearch,
      searchDocuments,
      openSettings,
      panelHost,
      panelDocked: !narrow,
      registerPanel,
      retrievalMode,
      showToast,
    }),
    [
      chatFiles,
      keepChats,
      documentsLive,
      freshFromPath,
      newChatComing,
      narrow,
      navigate,
      switching,
      heldQuestion,
      holdQuestion,
      navigated,
      deletedChats,
      retrievalMode,
      conversationError,
      conversations,
      identity,
      newChat,
      newChatNonce,
      outcomesSeenThrough,
      markOutcomesSeen,
      openSearch,
      searchDocuments,
      openSettings,
      panelHost,
      registerPanel,
      removeConversation,
      retrievalReady,
      showToast,
      upsertConversation,
    ],
  );

  const family = routeFamily(pathname);

  function fromRail(open: () => void) {
    if (!menuOpen) return open();
    afterMenu.current = open;
    setMenuOpen(false);
  }
  // A chat still offering Undo is deleted now: after the sign-out Brain wouldn't know who asked.
  async function beforeSignOut() {
    toastStack.endAll();
    await Promise.all(deleting.current);
  }
  const signOutFailed = () =>
    showToast({ key: "sign-out-failed", text: "Couldn't sign out. Try again.", tone: "error" });
  const rail = (
    <Rail
      canInvite={canInvite}
      connectedApps={connectedApps}
      conversationError={conversationError}
      conversations={conversations}
      identity={identity}
      keepChats={keepChats}
      now={now}
      onConnectedApps={() => fromRail(() => openSettings("connected-apps"))}
      onDeleteConversation={removeConversation}
      newOutcome={unseenOutcomeAt !== null && unseenOutcomeAt > outcomesSeenThrough}
      onNavigate={navigate}
      onMenuFailed={() =>
        showToast({ key: "chat-menu-failed", text: "Couldn't open the menu. Try again.", tone: "error" })
      }
      onNameCompany={() => fromRail(() => openSettings("workspace"))}
      onNewChat={() => newChat({ chosen: true })}
      onRenameConversation={rename}
      onSearch={() => fromRail(openSearch)}
      onSettings={() => fromRail(() => openSettings())}
      onSignOut={() => void signOut(beforeSignOut, signOutFailed)}
      pathname={activePath}
    />
  );

  return (
    <ShellContext.Provider value={context}>
      <WorkspaceBrandingProvider value={workspace}>
        <SidebarProvider className="ub-shell" data-panel={panelMode}>
          {phone ? null : rail}
          <header className="ub-bar">
            <button
              aria-expanded={menuOpen}
              aria-haspopup="dialog"
              aria-label="Open menu"
              className="ub-bar-menu ub-ring"
              onClick={() => setMenuOpen(true)}
              ref={menuButton}
              type="button"
            >
              <MenuIcon className="size-5" />
            </button>
            <span className="ub-rail-wordmark">{workspace.productName}</span>
          </header>
          {/* Expanded, the panel takes the stage's place: the page beside it is hidden and out of the tab order. */}
          <SidebarInset aria-hidden={panelMode === "expanded" || undefined} className="ub-stage" inert={panelMode === "expanded"}>
            {slowPath ? <PageSkeleton path={slowPath} /> : null}
            {/* Shows only while a full page load streams in. It sits outside the keyed page so it's never new on a
                switch, which would paint its fallback. */}
            <Suspense fallback={<PageSkeleton path={pathname} />}>
              <div className="ub-page" data-replaced={slowPath ? "" : undefined} key={family}>
                {children}
              </div>
            </Suspense>
          </SidebarInset>
          {panelMode === "docked" ? (
            <PanelGrip max={maxPanel} onResize={setPanelWidth} width={shownPanelWidth} />
          ) : null}
          {panelMode ? (
            // The width is the grip's, so it's computed, not a static style.
            <div className="ub-panel" style={{ flexBasis: shownPanelWidth }}>
              <div className="ub-panel-body" ref={attachPanelHost} />
            </div>
          ) : null}
        </SidebarProvider>

        <Sheet
          onOpenChange={(open) => {
            if (!open) panel?.onClose();
          }}
          open={panel !== null && narrow}
        >
          <SheetContent
            aria-describedby={undefined}
            className="ub-sheet-right"
            // The panel is portaled here from the page's React tree, so Radix takes its menus and popovers for outside
            // the sheet, and a pick in one would close it.
            onPointerDownOutside={keepUnlessScrim}
            onCloseAutoFocus={(event) => {
              const opener = fallbackOpener.current?.();
              if (!opener?.isConnected) return;
              event.preventDefault();
              opener.focus();
            }}
            showCloseButton={false}
            side="right"
          >
            <SheetTitle className="sr-only">{panel?.label}</SheetTitle>
            <div className="ub-panel-body" ref={attachPanelHost} />
          </SheetContent>
        </Sheet>

        <Sheet onOpenChange={setMenuOpen} open={menuOpen && phone}>
          <SheetContent
            aria-describedby={undefined}
            className="ub-menu"
            onCloseAutoFocus={() => {
              menuButton.current?.focus();
              afterMenu.current?.();
              afterMenu.current = null;
            }}
            // In a chat's name field, Escape cancels the rename and leaves the menu open.
            onEscapeKeyDown={(event) => {
              if (event.target instanceof HTMLInputElement) event.preventDefault();
            }}
            // A press on a toast (Undo) isn't a press outside.
            onPointerDownOutside={keepUnlessScrim}
            side="left"
          >
            <SheetTitle className="sr-only">Menu</SheetTitle>
            {rail}
          </SheetContent>
        </Sheet>

        <GlobalShortcuts
          onNewChat={() => {
            newChat({ chosen: true });
            navigate("/chat");
          }}
          onSearch={openSearch}
          onUndo={toastStack.undoNewest}
        />

        {search ? (
          <OverlayBoundary
            onCrash={(message) => {
              setSearch(null);
              showToast({ key: "search-crashed", text: message, tone: "error" });
            }}
            what="search"
          >
            <SearchHost documentsFor={search.documentsFor} onClose={() => setSearch(null)} />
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
            <SettingsHost
              beforeSignOut={beforeSignOut}
              identity={identity}
              initialPanel={isConnectorPanel(settingsParam) ? settingsParam : undefined}
              initialSection={settingsAt}
              onClose={closeSettings}
              onSaveWorkspace={saveWorkspace}
              onSignOutFailed={signOutFailed}
            />
          </OverlayBoundary>
        ) : null}
        <Toasts onDismiss={toastStack.dismiss} onUndo={toastStack.undo} toasts={toastStack.toasts} />
      </WorkspaceBrandingProvider>
    </ShellContext.Provider>
  );
}
