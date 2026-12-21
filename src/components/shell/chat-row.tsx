"use client";

import { useEffect, useRef, useState } from "react";

import { EllipsisIcon } from "@/components/icons";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { SidebarMenuAction, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import { CHAT_TITLE_MAX } from "@/lib/chat/chat-title";

import { NavLink } from "./nav-link";
import type { ConversationSummary } from "./shell-context";

/** One chat in the rail: its link, and a menu with Rename (in place) and Delete. */
export function ChatRow({
  active,
  answering,
  conversation,
  onDelete,
  onNavigate,
  onRename,
}: {
  active: boolean;
  answering: boolean;
  conversation: ConversationSummary;
  onDelete: () => void;
  onNavigate: (href: string) => void;
  onRename: (title: string) => void;
}) {
  const [renaming, setRenaming] = useState(false);
  const link = useRef<HTMLAnchorElement>(null);
  // Enter and Escape put focus back on the row; a click elsewhere keeps the focus it gave.
  const [focusLink, setFocusLink] = useState(false);
  useEffect(() => {
    if (focusLink) link.current?.focus();
  }, [focusLink]);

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
    <SidebarMenuItem className="ub-chat-wrap">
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
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <SidebarMenuAction aria-label={`More for ${conversation.title}`} className="ub-chat-more" type="button">
            <EllipsisIcon className="size-3.5" />
          </SidebarMenuAction>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuItem
            onSelect={() => {
              setFocusLink(false);
              setRenaming(true);
            }}
          >
            Rename
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={onDelete} variant="destructive">
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </SidebarMenuItem>
  );
}

/** Enter or leaving the field saves, Escape doesn't. */
function RenameField({ onDone, title }: { onDone: (title: string | null, byKey: boolean) => void; title: string }) {
  const [value, setValue] = useState(title);
  const field = useRef<HTMLInputElement>(null);
  // Removing the field blurs it, after Enter or Escape already answered.
  const done = useRef(false);
  useEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, []);
  function finish(result: string | null, byKey: boolean) {
    if (done.current) return;
    done.current = true;
    onDone(result, byKey);
  }
  return (
    <Input
      aria-label={`Rename ${title}`}
      maxLength={CHAT_TITLE_MAX}
      onBlur={() => finish(value, false)}
      onChange={(event) => setValue(event.target.value)}
      onKeyDown={(event) => {
        // An IME's Enter picks a word; it doesn't save.
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Enter") finish(value, true);
        if (event.key === "Escape") {
          // This Escape is the field's: it must not close the side panel too.
          event.preventDefault();
          finish(null, true);
        }
      }}
      ref={field}
      size="sm"
      value={value}
    />
  );
}
