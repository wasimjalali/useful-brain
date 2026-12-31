"use client";

import { useSyncExternalStore } from "react";

import type { WorkspaceIdentity } from "@/app/actions";
import { Building2Icon } from "@/components/icons";
import { Empty, EmptyDescription } from "@/components/ui/empty";
import { MARK_VIEWBOX, UsefulBrainMarkPaths } from "@/components/useful-brain-logo";
import { ScrollPane } from "@/ui/scroll-pane";
import { StatusDot } from "@/ui/status";
import { chatRetentionLine, type ChatRetention } from "@/lib/contracts/chat-retention";
import { departmentLabel } from "@/lib/labels";
import { groupConversations } from "@/lib/chat/groups";
import { KeyCombo } from "@/ui/kbd";

import { useAnsweringChats } from "../chat/answering-store";

import { AccountRow } from "./account-row";
import { ChatRow } from "./chat-row";
import { prefetchSettings } from "./lazy-overlays";
import { adminNav, PRIMARY_NAV, type NavItem } from "./nav";
import { NavLink } from "./nav-link";
import { ariaShortcut, shortcutKeys, useIsMac } from "./platform";
import { Sidebar, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "./rail-parts";
import type { ConversationSummary } from "./shell-context";
import { useWorkspaceBranding } from "./workspace-branding";

const noopSubscribe = () => () => {};

export type RailProps = {
  /** Finishes what still needs the session. */
  beforeSignOut: () => Promise<void>;
  canInvite: boolean;
  /** The names of the person's own connected apps. Null while that's off here. */
  connectedApps: string[] | null;
  conversations: ConversationSummary[];
  conversationError?: string | null;
  identity: WorkspaceIdentity | null;
  /** How long chats are kept after their last message. Null: until they're deleted, which needs no line. */
  keepChats?: ChatRetention;
  /** A request of theirs was answered or declined and Your requests hasn't shown it yet. */
  newOutcome?: boolean;
  now: number;
  pathname: string;
  /** Opens Settings at the person's own connected apps. */
  onConnectedApps: () => void;
  onDeleteConversation: (id: string) => void;
  onNavigate: (href: string) => void;
  /** A chat's menu or the account menu couldn't be opened. */
  onMenuFailed: () => void;
  /** Opens Settings where the company's name is set. */
  onNameCompany: () => void;
  onNewChat: () => void;
  onRenameConversation: (id: string, title: string) => void;
  onSearch: () => void;
  onSettings: () => void;
  onSignOutFailed: () => void;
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
  beforeSignOut,
  canInvite,
  connectedApps,
  conversationError = null,
  conversations,
  identity,
  keepChats = null,
  newOutcome = false,
  now,
  onConnectedApps,
  onDeleteConversation,
  onNavigate,
  onMenuFailed,
  onNameCompany,
  onNewChat,
  onRenameConversation,
  onSearch,
  onSettings,
  onSignOutFailed,
  pathname,
}: RailProps) {
  const isMac = useIsMac();
  const { companyName, productName, sample } = useWorkspaceBranding();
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

  // The base Sidebar's own markup, docked at every width (rail-parts.tsx). shell.css keeps the rail's look over it:
  // .ub-row over SidebarMenuButton, .ub-rail-group over SidebarMenu.
  return (
    <Sidebar aria-label="Workspace" className="ub-rail" id="app-rail" role="complementary">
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
                {item.id === "library" && newOutcome ? <StatusDot label="New outcome in Your requests" tone="ink" /> : null}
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
            {adminNav(sample).map((item) => {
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
            {companyName === null ? (
              <SidebarMenuItem>
                <SidebarMenuButton
                  className="ub-row ub-ring"
                  onClick={onNameCompany}
                  onFocus={prefetchSettings}
                  onPointerEnter={prefetchSettings}
                  type="button"
                >
                  <span className="ub-row-icon">
                    <Building2Icon className="size-4" />
                  </span>
                  <span className="ub-row-label">Name your company</span>
                  <StatusDot tone="ink" />
                </SidebarMenuButton>
              </SidebarMenuItem>
            ) : null}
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
                {group.items.map((conversation) => (
                  <ChatRow
                    active={pathname === `/chat/${conversation.id}`}
                    answering={answering.has(conversation.id)}
                    conversation={conversation}
                    key={conversation.id}
                    onDelete={() => onDeleteConversation(conversation.id)}
                    onMenuFailed={onMenuFailed}
                    onNavigate={onNavigate}
                    onRename={(title) => onRenameConversation(conversation.id, title)}
                  />
                ))}
              </SidebarMenu>
            </section>
          ))
        )}
        {keepChats === null ? null : <p className="ub-rail-note">{chatRetentionLine(keepChats)}</p>}
        {conversationError ? (
          <p className="ub-rail-error" role="alert">
            {conversationError}
          </p>
        ) : null}
      </ScrollPane>

      <div className="ub-rail-profile">
        <AccountRow
          beforeSignOut={beforeSignOut}
          canInvite={canInvite}
          connectedApps={connectedApps}
          email={identity?.email ?? null}
          name={name}
          newOutcome={newOutcome}
          onConnectedApps={onConnectedApps}
          onMenuFailed={onMenuFailed}
          onNavigate={onNavigate}
          onSettings={onSettings}
          onSignOutFailed={onSignOutFailed}
          role={role}
        />
      </div>
    </Sidebar>
  );
}
