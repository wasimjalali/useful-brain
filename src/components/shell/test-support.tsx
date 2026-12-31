import { fireEvent, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { vi } from "vitest";

import type { WorkspaceIdentity } from "@/app/actions";

import { loadAccountMenu } from "./lazy-account-menu";
import { loadChatMenu } from "./lazy-chat-menu";
import { ShellContext, type ShellContextValue } from "./shell-context";

export const member: WorkspaceIdentity = {
  id: "maya",
  kind: "user",
  subject: "Maya Chen",
  roles: ["standard"],
  departments: ["support"],
  isAdmin: false,
  department: "support",
  readableDocumentCount: 34,
};

export const admin: WorkspaceIdentity = {
  ...member,
  id: "jordan",
  subject: "Jordan Ellis",
  roles: ["admin"],
  isAdmin: true,
  department: null,
};

/** Makes matchMedia answer min-width and max-width queries for a viewport. */
export function setViewport(width: number) {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: (query: string) => {
      const max = /max-width:\s*(\d+)px/.exec(query);
      const min = /min-width:\s*(\d+)px/.exec(query);
      const matches =
        (max ? width <= Number(max[1]) : true) && (min ? width >= Number(min[1]) : true);
      return {
        matches,
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        onchange: null,
        dispatchEvent: vi.fn(),
      };
    },
  });
}

export function clearViewport() {
  Reflect.deleteProperty(window, "matchMedia");
}

// A row fetches its menu's code when it's hovered or focused. Tests that use a menu start with it there.
await Promise.all([loadChatMenu(), loadAccountMenu()]);

/** Picks Rename or Delete from a chat's menu in the rail. */
export function pickInChatMenu(title: string, item: "Rename" | "Delete") {
  fireEvent.click(screen.getByRole("button", { name: `More for ${title}` }));
  fireEvent.click(screen.getByRole("menuitem", { name: item }));
}

/** Opens the account menu at the foot of the rail, and picks one of its items. */
export function pickInAccountMenu(item: string) {
  fireEvent.click(screen.getByRole("button", { name: /^Account menu/ }));
  fireEvent.click(screen.getByRole("menuitem", { name: item }));
}

/** The little of the shell that a part with its own page switch or address write reads, for rendering it alone. */
export function shellStub(navigate: (href: string) => void) {
  const value = { navigate, switching: false } as ShellContextValue;
  return function ShellStub({ children }: { children: ReactNode }) {
    return <ShellContext value={value}>{children}</ShellContext>;
  };
}
