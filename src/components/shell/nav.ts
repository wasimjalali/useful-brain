import type { ComponentType, SVGProps } from "react";

import {
  ActivityIcon,
  ClipboardCheckIcon,
  DatabaseIcon,
  LayoutDashboardIcon,
  LibraryIcon,
  SearchIcon,
  SquarePenIcon,
  UsersIcon,
  WrenchIcon,
} from "@/components/icons";

type Icon = ComponentType<SVGProps<SVGSVGElement>>;

export type NavItem = {
  id: string;
  label: string;
  href: string;
  icon: Icon;
  /** Single-letter shortcut shown as ⌘ + letter. */
  shortcut?: string;
};

/** Fixed order. It never changes between pages or roles. */
export const PRIMARY_NAV: NavItem[] = [
  { id: "new", label: "New chat", href: "/chat", icon: SquarePenIcon, shortcut: "N" },
  { id: "search", label: "Search", href: "", icon: SearchIcon, shortcut: "K" },
  { id: "library", label: "Library", href: "/library", icon: LibraryIcon },
];

const ADMIN_NAV: NavItem[] = [
  { id: "overview", label: "Overview", href: "/admin/overview", icon: LayoutDashboardIcon },
  { id: "to-fix", label: "To fix", href: "/admin/to-fix", icon: WrenchIcon },
  { id: "sources", label: "Sources", href: "/admin/sources", icon: DatabaseIcon },
  { id: "people", label: "People", href: "/admin/people", icon: UsersIcon },
  { id: "evals", label: "Evals", href: "/admin/evals", icon: ClipboardCheckIcon },
  { id: "activity", label: "Activity", href: "/admin/activity", icon: ActivityIcon },
];

/** The admin pages here. Evals ask about our made-up company, so a company's own install has none. */
export const adminNav = (sample: boolean): NavItem[] => (sample ? ADMIN_NAV : ADMIN_NAV.filter((item) => item.id !== "evals"));

/** Pages that share one mounted view. `/chat` and `/chat/[id]` are one chat. */
export function routeFamily(pathname: string): string {
  return pathname === "/chat" || pathname.startsWith("/chat/") ? "/chat" : pathname;
}

export function conversationIdFromPath(pathname: string): string | null {
  const match = /^\/chat\/([^/]+)$/.exec(pathname);
  return match ? decodeURIComponent(match[1]) : null;
}
