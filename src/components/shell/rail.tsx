"use client";

import { useSyncExternalStore } from "react";

import type { WorkspaceIdentity } from "@/app/actions";
import { SettingsIcon, TrashIcon } from "@/components/icons";
import { Empty, EmptyDescription } from "@/components/ui/empty";
import {
  Sidebar,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { MARK_VIEWBOX, UsefulBrainMarkPaths } from "@/components/useful-brain-logo";
import { IconButton } from "@/ui/button";
import { ScrollPane } from "@/ui/scroll-pane";
import { initials } from "@/lib/format";
import { departmentLabel } from "@/lib/labels";
import { groupConversations } from "@/lib/chat/groups";
import { KeyCombo } from "@/ui/kbd";

import { useAnsweringChats } from "../chat/answering-store";

import { prefetchSettings } from "./lazy-overlays";
import { ADMIN_NAV, PRIMARY_NAV, type NavItem } from "./nav";
import { NavLink } from "./nav-link";
import { ariaShortcut, shortcutKeys, useIsMac } from "./platform";
import type { ConversationSummary } from "./shell-context";
import { useWorkspaceBranding } from "./workspace-branding";

const noopSubscribe = () => () => {};

export type RailProps = {
  conversations: ConversationSummary[];
  conversationError?: string | null;
  identity: WorkspaceIdentity | null;
  now: number;
  pathname: string;
  onDeleteConversation: (id: string) => void;
  onNavigate: (href: string) => void;
  onNewChat: () => void;
  onSearch: () => void;
  onSettings: () => void;
};

function isActive(item: NavItem, pathname: string): boolean {
  if (!item.href) {
    return false;
  }
  return item.id === "new"
    ? pathname === "/chat"
    : pathname === item.href || pathname.startsWith(`${item.href}/`);
}

export function Rail({
  conversationError = null,
  conversations,
  identity,
  now,
  onDeleteConversation,
  onNavigate,
  onNewChat,
  onSearch,
  onSettings,
  pathname,
}: RailProps) {
  const isMac = useIsMac();
  const { productName } = useWorkspaceBranding();
  // The server renders in UTC and the browser in its own time zone, so the two can disagree on which chats are from
  // today. The server's render and the hydration over it group by the UTC day, then the rail regroups by the local one.
  const hydrated = useSyncExternalStore(noopSubscribe, () => true, () => false);
  const groups = groupConversations(conversations, now, hydrated ? "local" : "utc");
  const answering = useAnsweringChats();
  const name = identity?.name ?? identity?.subject ?? identity?.id ?? "Operator";
  const role = identity?.isAdmin
    ? "Admin"
    : identity?.department
      ? departmentLabel(identity.department)
      : null;

  // The base Sidebar, docked at every width (AppShell turns off its phone sheet, cookie and Cmd+B). shell.css keeps
  // the rail's look over the base parts: .ub-row over SidebarMenuButton, .ub-rail-group over SidebarMenu.
  return (
    <Sidebar aria-label="Workspace" className="ub-rail" id="app-rail" role="complementary" variant="inset">
      <div className="ub-rail-logo">
        <svg
          aria-hidden="true"
          className="ub-rail-mark"
          fill="none"
          viewBox={MARK_VIEWBOX}
        >
          <UsefulBrainMarkPaths ink="currentColor" />
        </svg>
        <span className="ub-rail-wordmark">
          {productName}
        </span>
      </div>

      <nav aria-label="Primary" className="ub-rail-nav">
        <SidebarMenu className="ub-rail-group">
          {PRIMARY_NAV.map((item) => {
            const Icon = item.icon;
            const hint = item.shortcut ? shortcutKeys(isMac, item.shortcut) : null;
            const content = (
              <>
                <span className="ub-row-icon">
                  <Icon className="size-4" />
                </span>
                <span className="ub-row-label">{item.label}</span>
                {hint ? (
                  <span aria-hidden="true" className="ub-row-kbd">
                    <KeyCombo keys={hint} />
                  </span>
                ) : null}
              </>
            );
            const shortcutKey = item.shortcut ? ariaShortcut(isMac, item.shortcut) : undefined;
            const active = isActive(item, pathname);
            return (
              <SidebarMenuItem key={item.id}>
                {item.id === "search" ? (
                  <SidebarMenuButton
                    aria-keyshortcuts={shortcutKey}
                    className="ub-row ub-ring"
                    onClick={onSearch}
                    type="button"
                  >
                    {content}
                  </SidebarMenuButton>
                ) : (
                  <SidebarMenuButton asChild className="ub-row ub-ring" isActive={active}>
                    <NavLink
                      aria-current={active ? "page" : undefined}
                      aria-keyshortcuts={shortcutKey}
                      href={item.href}
                      onNavigate={(href) => {
                        if (item.id === "new") onNewChat();
                        onNavigate(href);
                      }}
                    >
                      {content}
                    </NavLink>
                  </SidebarMenuButton>
                )}
              </SidebarMenuItem>
            );
          })}
        </SidebarMenu>
      </nav>

      {identity?.isAdmin ? (
        <nav aria-label="Admin" className="ub-rail-section">
          <p className="ub-rail-label">Admin</p>
          <SidebarMenu className="ub-rail-group">
            {ADMIN_NAV.map((item) => {
              const Icon = item.icon;
              const active = isActive(item, pathname);
              return (
                <SidebarMenuItem key={item.id}>
                  <SidebarMenuButton asChild className="ub-row ub-ring" isActive={active}>
                    <NavLink aria-current={active ? "page" : undefined} href={item.href} onNavigate={onNavigate}>
                      <span className="ub-row-icon">
                        <Icon className="size-4" />
                      </span>
                      <span className="ub-row-label">{item.label}</span>
                    </NavLink>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              );
            })}
          </SidebarMenu>
        </nav>
      ) : null}

      <ScrollPane aria-label="Chats" className="ub-rail-chats" role="region">
        {groups.length === 0 ? (
          <Empty className="block flex-none rounded-none p-0 text-left text-wrap">
            <EmptyDescription className="ub-rail-empty">Questions you ask show up here.</EmptyDescription>
          </Empty>
        ) : (
          groups.map((group) => (
            <section aria-label={group.label} className="ub-rail-section" key={group.label}>
              <p className="ub-rail-label">{group.label}</p>
              <SidebarMenu className="ub-rail-group">
                {group.items.map((conversation) => {
                  const active = pathname === `/chat/${conversation.id}`;
                  return (
                    <SidebarMenuItem className="ub-chat-wrap" key={conversation.id}>
                      <SidebarMenuButton asChild className="ub-row ub-chat-row ub-ring" isActive={active}>
                        <NavLink
                          aria-current={active ? "page" : undefined}
                          href={`/chat/${conversation.id}`}
                          onNavigate={onNavigate}
                        >
                          <span className="ub-row-label">{conversation.title}</span>
                          {answering.has(conversation.id) ? (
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
                        aria-label={`Delete chat: ${conversation.title}`}
                        className="ub-chat-delete"
                        onClick={() => onDeleteConversation(conversation.id)}
                        type="button"
                      >
                        <TrashIcon className="size-3.5" />
                      </SidebarMenuAction>
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            </section>
          ))
        )}
        {conversationError ? (
          <p className="ub-rail-error" role="alert">
            {conversationError}
          </p>
        ) : null}
      </ScrollPane>

      <div className="ub-rail-profile">
        <span aria-hidden="true" className="ub-avatar">
          {initials(name)}
        </span>
        <div className="ub-profile-text">
          <span className="ub-profile-name">{name}</span>
          {role ? <span className="ub-profile-role">{role}</span> : null}
        </div>
        <IconButton
          aria-label="Settings"
          onClick={onSettings}
          onFocus={prefetchSettings}
          onPointerEnter={prefetchSettings}
        >
          <SettingsIcon className="size-4" />
        </IconButton>
      </div>
    </Sidebar>
  );
}
