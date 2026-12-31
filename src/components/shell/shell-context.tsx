"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

import type { WorkspaceIdentity } from "@/app/actions";
import type { ChatRetention } from "@/lib/contracts/chat-retention";
import { isConnectorPanel, type ConnectorPanel } from "@/lib/contracts/settings-view";
import type { Conversation } from "@/lib/rag/chat-history";

import type { AboutDocument } from "../chat/drafts";

import { OverlayBoundary } from "./overlay-boundary";
import type { ShowToast } from "./toasts";

export type ConversationSummary = Pick<
  Conversation,
  "id" | "title" | "createdAt" | "updatedAt"
>;

export type PanelRegistration = {
  label: string;
  onClose: () => void;
  /** The panel fills the stage's place up to the rail (docked only); the page beside it is hidden. */
  expanded?: boolean;
  /** Where focus goes on close when nothing on the page had it as the panel opened (a link opened it). */
  opener?: () => HTMLElement | null;
};

/** Where Settings can open besides General: `connected-apps` is Account, at the person's own connected apps. */
export type SettingsPlace = "workspace" | "connected-apps";

export type ShellContextValue = {
  identity: WorkspaceIdentity | null;
  conversations: ConversationSummary[];
  /** False only for an admin whose corpus has no active generation. */
  retrievalReady: boolean;
  /** Admins only: at least one document is live, whether or not they can read it. False for a member. */
  documentsLive: boolean;
  /** The person can add a file to a chat. False while an admin has it off, and on the public demo. */
  chatFiles: boolean;
  /** How long chats and document requests are kept, or null: until deleted. */
  keepChats: ChatRetention;
  /** How the active generation is searched: keyword and vector, or keyword alone. */
  retrievalMode: "hybrid" | "keyword";
  upsertConversation: (id: string, title: string) => void;
  /** Takes the chat off the rail at once; Brain deletes it when its Undo toast ends. */
  removeConversation: (id: string) => void;
  /** Chats deleted in this tab, their Undo still open or not: they never show again unless Undo or a failure brings one back. */
  deletedChats: ReadonlySet<string>;
  conversationError: string | null;
  /** Bumped by New chat so a mounted chat view resets even on the same URL. */
  newChatNonce: number;
  /** New chat was chosen on the page still on screen: its blank chat is on the way. */
  newChatChosen: boolean;
  /** That blank chat is the page on its way, not one the person has gone to since. */
  newChatComing: boolean;
  /**
   * Puts the blank chat on screen, with the unsent question left in it. `chosen`: the person picked New chat itself,
   * which on the blank chat empties it. pushUrl: false skips the /chat history entry when the caller navigates itself.
   */
  newChat: (options?: { chosen?: boolean; pushUrl?: boolean }) => void;
  /** Goes to a page of the app. The rail follows at once, and a page slow to arrive shows its skeleton. */
  navigate: (href: string) => void;
  /** A page is on its way. Writing to the address now would make Next drop it (it discards a pending navigation). */
  switching: boolean;
  /**
   * A question sent in the blank chat while its page was still on its way. That page brings its own view of the chat,
   * and the document it's about, so the question waits here and is asked there. `to` is that page's address: another
   * page that lands instead may be about another document or person, and doesn't ask it. `about` is the document picked
   * for it in the composer.
   */
  heldQuestion: { text: string; to: string; about?: AboutDocument } | null;
  holdQuestion: (question: string | null, about?: AboutDocument) => void;
  /** False until the first in-app page switch: the page on screen is still the one the server just sent. */
  navigated: boolean;
  /** The newest request outcome this tab has shown (its `resolvedAt`), 0 before any. */
  outcomesSeenThrough: number;
  /** Your requests is on screen with outcomes up to this one: the dots go. */
  markOutcomesSeen: (through: number) => void;
  openSearch: () => void;
  /** Opens Search on its Documents tab with `question` already searched for. */
  searchDocuments: (question: string) => void;
  /** Opens Settings, on General unless told otherwise. */
  openSettings: (place?: SettingsPlace) => void;
  panelHost: HTMLElement | null;
  /** True when the panel is a stage beside the page (from 1200px), false when it's a sheet over it. */
  panelDocked: boolean;
  registerPanel: (registration: PanelRegistration | null) => void;
  showToast: ShowToast;
};

export const ShellContext = createContext<ShellContextValue | null>(null);

export function useShell(): ShellContextValue {
  const value = useContext(ShellContext);
  if (!value) {
    throw new Error("useShell must be used inside <AppShell>.");
  }
  return value;
}

/**
 * For writes to the address that don't navigate. Next drops a page still on its way when the address is written, so a
 * write made while `switching` waits for that page. A component the page replaces takes its waiting writes with it.
 * `write` may run late: it must read the address when it runs. `late` says it waited.
 */
export function useAddressWrite(switching: boolean): (write: (late: boolean) => void) => void {
  const busy = useRef(switching);
  const waiting = useRef<((late: boolean) => void)[]>([]);
  useLayoutEffect(() => {
    busy.current = switching;
  }, [switching]);
  useEffect(() => {
    if (switching) return;
    for (const write of waiting.current.splice(0)) write(true);
  }, [switching]);
  return useCallback((write) => {
    if (busy.current) waiting.current.push(write);
    else write(false);
  }, []);
}

/** What opens Settings from the address: `1`, or a connector for a link straight to where it's managed. */
export function opensSettings(value: string | null | undefined): value is "1" | ConnectorPanel {
  return value === "1" || isConnectorPanel(value);
}

/**
 * Puts a list's filters (`href`) in the address, without loading the page again. Not once the address has left that
 * list (Back), or when the screen no longer shows what they name (`stale`). Settings stays open.
 */
export function replaceFilters(href: string, stale: boolean): void {
  const at = new URL(window.location.href);
  const to = new URL(href, at);
  if (stale || at.pathname !== to.pathname || at.searchParams.get("view") !== to.searchParams.get("view")) return;
  const settings = at.searchParams.get("settings");
  if (opensSettings(settings)) to.searchParams.set("settings", settings);
  window.history.replaceState(null, "", `${to.pathname}${to.search}`);
}

/**
 * A control that switches pages: the pick shows at once and lasts until the page lands. It goes through `navigate`, so
 * the shell knows a page is on its way and no other write to the address drops it.
 */
export function usePagePick<T>(current: T, hrefOf: (next: T) => string) {
  const { navigate, switching } = useShell();
  const [picked, setPicked] = useState<{ value: T } | null>(null);
  if (picked && !switching) setPicked(null);
  return {
    shown: picked ? picked.value : current,
    leaving: picked !== null,
    pick(next: T) {
      setPicked({ value: next });
      navigate(hrefOf(next));
    },
  };
}

/**
 * What outlives the panel's content when the window crosses 1200px: the content moves between the docked panel and
 * the sheet, which mounts it again. `host` is where it is now; content that just moved out can `leave` something for
 * the content that replaces it to `take`.
 */
function panelMemory() {
  let at: HTMLElement | null = null;
  let left: unknown = null;
  return {
    host: () => at,
    moveTo(host: HTMLElement | null) {
      at = host;
    },
    leave(value: unknown) {
      left = value;
    },
    take() {
      const value = left;
      left = null;
      return value;
    },
  };
}

export const PanelMemoryContext = createContext<ReturnType<typeof panelMemory> | null>(null);

/**
 * Fills the shell's side panel slot. The shell decides where it lives: a
 * resizable second stage from 1200px (or, `expanded`, the whole stage up to
 * the rail), a right sheet below that.
 */
export function ShellPanel({
  children,
  expanded = false,
  label,
  onClose,
  open,
  opener,
}: {
  children: ReactNode;
  expanded?: boolean;
  label: string;
  onClose: () => void;
  open: boolean;
  opener?: () => HTMLElement | null;
}) {
  const { panelHost, registerPanel, showToast } = useShell();
  const onCloseRef = useRef(onClose);
  const openerRef = useRef(opener);
  const [memory] = useState(panelMemory);
  // Set before the moved-out content's effects are cleaned up, so they can tell a move from a close.
  useLayoutEffect(() => {
    memory.moveTo(panelHost);
  }, [memory, panelHost]);
  useEffect(() => {
    onCloseRef.current = onClose;
    openerRef.current = opener;
  });

  useEffect(() => {
    if (!open) {
      return;
    }
    registerPanel({ label, onClose: () => onCloseRef.current(), expanded, opener: () => openerRef.current?.() ?? null });
    return () => registerPanel(null);
  }, [expanded, label, open, registerPanel]);

  if (!open || !panelHost) {
    return null;
  }
  // A crash inside the panel closes it with a toast; the page beside it keeps working.
  return createPortal(
    <PanelMemoryContext.Provider value={memory}>
      <OverlayBoundary
        onCrash={(message) => {
          onCloseRef.current();
          showToast({ key: "panel-crashed", text: message, tone: "error" });
        }}
        what={`the ${label.toLowerCase()} panel`}
      >
        {children}
      </OverlayBoundary>
    </PanelMemoryContext.Provider>,
    panelHost,
  );
}
