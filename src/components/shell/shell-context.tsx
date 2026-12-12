"use client";

import {
  createContext,
  useContext,
  useEffect,
  useRef,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

import type { WorkspaceIdentity } from "@/app/actions";
import type { Conversation } from "@/lib/rag/chat-history";

import { OverlayBoundary } from "./overlay-boundary";
import type { ShowToast } from "./toasts";

export type ConversationSummary = Pick<
  Conversation,
  "id" | "title" | "createdAt" | "updatedAt"
>;

export type PanelRegistration = { label: string; onClose: () => void };

export type ShellContextValue = {
  identity: WorkspaceIdentity | null;
  conversations: ConversationSummary[];
  /** False only for an admin whose corpus has no active generation. */
  retrievalReady: boolean;
  upsertConversation: (id: string, title: string) => void;
  /** Takes the chat off the rail at once; Brain deletes it when its Undo toast ends. */
  removeConversation: (id: string) => void;
  conversationError: string | null;
  /** Bumped by New chat so a mounted chat view resets even on the same URL. */
  newChatNonce: number;
  /** pushUrl: false skips the /chat history entry when the caller navigates itself. */
  newChat: (options?: { pushUrl?: boolean }) => void;
  openSearch: () => void;
  openSettings: () => void;
  panelHost: HTMLElement | null;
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
 * Fills the shell's evidence slot. The shell decides where it lives: a 380px
 * second stage from 1200px, a right sheet below that.
 * Later phases render their panel through this component.
 */
export function ShellPanel({
  children,
  label,
  onClose,
  open,
}: {
  children: ReactNode;
  label: string;
  onClose: () => void;
  open: boolean;
}) {
  const { panelHost, registerPanel, showToast } = useShell();
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    if (!open) {
      return;
    }
    registerPanel({ label, onClose: () => onCloseRef.current() });
    return () => registerPanel(null);
  }, [label, open, registerPanel]);

  if (!open || !panelHost) {
    return null;
  }
  // A crash inside the panel closes it with a toast; the page beside it keeps working.
  return createPortal(
    <OverlayBoundary
      onCrash={(message) => {
        onCloseRef.current();
        showToast({ key: "panel-crashed", text: message, tone: "error" });
      }}
      what={`the ${label.toLowerCase()} panel`}
    >
      {children}
    </OverlayBoundary>,
    panelHost,
  );
}
