"use client";

import { useEffect, useId, useRef, useState } from "react";

import { ChevronsUpDownIcon } from "@/components/icons";
import { initials } from "@/lib/format";

import type { AccountMenuProps } from "./account-menu";
import { AccountMenu, loadAccountMenu, prefetchAccountMenu } from "./lazy-account-menu";
import { prefetchSettings } from "./lazy-overlays";

/** Who is signed in, at the foot of the rail: one button that opens the account menu above it. */
export function AccountRow({
  onMenuFailed,
  ...menu
}: Omit<AccountMenuProps, "button" | "buttonId" | "byKeyboard" | "onOpenChange" | "open"> & {
  /** The menu's code couldn't be fetched (offline, a deploy). */
  onMenuFailed: () => void;
}) {
  const { name, role } = menu;
  const [open, setOpen] = useState(false);
  const [byKeyboard, setByKeyboard] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  // A finger gives no hover to fetch the code on, and the first tap must open the menu at once.
  useEffect(prefetchAccountMenu, []);

  function openMenu(withKey: boolean) {
    setByKeyboard(withKey);
    setOpen(true);
    void prefetchSettings();
    loadAccountMenu().catch((error: unknown) => {
      console.error("account_menu_load_failed", error);
      setOpen(false);
      onMenuFailed();
    });
  }

  return (
    <div className="relative">
      <button
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label={`Account menu, ${role ? `${name}, ${role}` : name}`}
        className="ub-account ub-ring"
        id={id}
        onClick={(event) => {
          // A click with no count is Enter or Space.
          if (open) setOpen(false);
          else openMenu(event.detail === 0);
        }}
        onKeyDown={(event) => {
          if ((event.key !== "ArrowUp" && event.key !== "ArrowDown") || open) return;
          event.preventDefault();
          openMenu(true);
        }}
        ref={button}
        type="button"
      >
        <span aria-hidden="true" className="ub-avatar">
          {initials(name)}
        </span>
        <span className="ub-profile-text">
          <span className="ub-profile-name">{name}</span>
          {role ? <span className="ub-profile-role">{role}</span> : null}
        </span>
        <ChevronsUpDownIcon />
      </button>
      <AccountMenu {...menu} button={button} buttonId={id} byKeyboard={byKeyboard} onOpenChange={setOpen} open={open} />
    </div>
  );
}
