"use client";

import { useEffect, useRef, useState } from "react";

import { EllipsisIcon } from "@/components/icons";
import { SidebarMenuAction, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";

import { ChatMenu, loadChatMenu, prefetchChatMenu, RenameField } from "./lazy-chat-menu";
import { NavLink } from "./nav-link";
import type { ConversationSummary } from "./shell-context";

/** One chat in the rail: its link, and a menu with Rename (in place) and Delete. */
export function ChatRow({
  active,
  answering,
  conversation,
  onDelete,
  onMenuFailed,
  onNavigate,
  onRename,
}: {
  active: boolean;
  answering: boolean;
  conversation: ConversationSummary;
  onDelete: () => void;
  /** The menu's code couldn't be fetched (offline, a deploy). */
  onMenuFailed: () => void;
  onNavigate: (href: string) => void;
  onRename: (title: string) => void;
}) {
  const [renaming, setRenaming] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [byKeyboard, setByKeyboard] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  const link = useRef<HTMLAnchorElement>(null);
  // Enter and Escape put focus back on the row; a click elsewhere keeps the focus it gave.
  const [focusLink, setFocusLink] = useState(false);
  useEffect(() => {
    if (focusLink) link.current?.focus();
  }, [focusLink]);

  function openMenu(withKey: boolean) {
    setByKeyboard(withKey);
    setMenuOpen(true);
    loadChatMenu().catch((error: unknown) => {
      console.error("chat_menu_load_failed", error);
      setMenuOpen(false);
      onMenuFailed();
    });
  }

  if (renaming) {
    return (
      <SidebarMenuItem className="ub-chat-wrap">
        <RenameField
          onDone={(title, byKey) => {
            setRenaming(false);
            setFocusLink(byKey);
            if (title !== null) onRename(title);
          }}
          title={conversation.title}
        />
      </SidebarMenuItem>
    );
  }
  return (
    <SidebarMenuItem className="ub-chat-wrap" onFocus={prefetchChatMenu} onPointerEnter={prefetchChatMenu}>
      <SidebarMenuButton asChild className="ub-row ub-chat-row ub-ring" isActive={active}>
        <NavLink
          aria-current={active ? "page" : undefined}
          href={`/chat/${conversation.id}`}
          onNavigate={onNavigate}
          ref={link}
        >
          <span className="ub-row-label">{conversation.title}</span>
          {answering ? (
            <>
              <span
                aria-hidden="true"
                className="pulse-dot size-1.5 shrink-0 rounded-full bg-foreground-3"
                data-answering=""
              />
              <span className="sr-only">, answering</span>
            </>
          ) : null}
        </NavLink>
      </SidebarMenuButton>
      <SidebarMenuAction
        aria-expanded={menuOpen}
        aria-haspopup="menu"
        aria-label={`More for ${conversation.title}`}
        className="ub-chat-more ub-press-glyph"
        data-state={menuOpen ? "open" : "closed"}
        onClick={(event) => {
          // A click with no count is Enter or Space.
          if (menuOpen) setMenuOpen(false);
          else openMenu(event.detail === 0);
        }}
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown" || menuOpen) return;
          event.preventDefault();
          openMenu(true);
        }}
        ref={more}
        type="button"
      >
        <EllipsisIcon className="size-3.5" />
      </SidebarMenuAction>
      <ChatMenu
        button={more}
        byKeyboard={byKeyboard}
        label={`More for ${conversation.title}`}
        onDelete={onDelete}
        onOpenChange={setMenuOpen}
        onRename={() => {
          setFocusLink(false);
          setRenaming(true);
        }}
        open={menuOpen}
      />
    </SidebarMenuItem>
  );
}
