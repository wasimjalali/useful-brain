"use client";

import { useCallback, type KeyboardEvent, type RefObject } from "react";

import {
  ContrastIcon,
  InboxIcon,
  LogOutIcon,
  MonitorIcon,
  MoonIcon,
  PlugIcon,
  SettingsIcon,
  SunIcon,
  UserPlusIcon,
} from "@/components/icons";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { initials } from "@/lib/format";
import { useTheme } from "@/lib/theme";
import { StatusDot } from "@/ui/status";

export type AccountMenuProps = {
  button: RefObject<HTMLButtonElement | null>;
  buttonId: string;
  /** Opened with a key: focus starts on the first item. */
  byKeyboard: boolean;
  canInvite: boolean;
  /** The names of the person's own connected apps. Null while that's off here. */
  connectedApps: string[] | null;
  /** Null for the local operator, who has none. */
  email: string | null;
  name: string;
  /** A request of theirs has an answer they haven't seen. */
  newOutcome: boolean;
  onConnectedApps: () => void;
  onNavigate: (href: string) => void;
  onOpenChange: (open: boolean) => void;
  onSettings: () => void;
  onSignOut: () => void;
  open: boolean;
  /** Admin, or their department. */
  role: string | null;
};

const ITEM = "min-h-9 max-md:min-h-11";
const ICON = "size-4 shrink-0 text-muted-foreground";
const LINE = "mx-2.5 my-1 bg-border dark:bg-fill";

const THEMES = [
  { value: "light", label: "Light", icon: SunIcon },
  { value: "dark", label: "Dark", icon: MoonIcon },
  { value: "system", label: "System", icon: MonitorIcon },
] as const;

/** Left and right move between the themes, as they lie. Up and down go through every item, as in any menu. */
function moveInRow(event: KeyboardEvent<HTMLElement>) {
  const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
  if (step === 0) return;
  event.preventDefault();
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>("[role=menuitemradio]")];
  const at = items.indexOf(event.target as HTMLElement);
  items[(at + step + items.length) % items.length].focus();
}

/** The same setting as in Settings, General. Picking one leaves the menu open, so its effect can be seen. */
function ThemeRow() {
  const { choice, setChoice } = useTheme();
  return (
    <DropdownMenuGroup aria-label="Theme" className={`${ITEM} flex items-center gap-3 pr-1.5 pl-2.5`} onKeyDown={moveInRow}>
      <ContrastIcon className={ICON} />
      <span aria-hidden="true" className="flex-1">
        Theme
      </span>
      <span className="flex gap-px rounded-lg bg-fill p-0.5 dark:bg-background" role="presentation">
        {THEMES.map(({ value, label, icon: Glyph }) => {
          const picked = value === choice;
          return (
            <DropdownMenuItem
              aria-checked={picked}
              aria-label={label}
              className={`ub-ring h-6 w-7.5 justify-center gap-0 rounded-md p-0 transition-[background-color,color,box-shadow] duration-(--app-dur-tone) focus-visible:z-1 max-md:size-11 ${
                picked
                  ? "bg-fill-picked text-foreground shadow-picked focus:bg-fill-picked focus-visible:shadow-picked-focus dark:bg-fill dark:focus:bg-fill"
                  : "text-muted-foreground focus:bg-transparent focus:text-foreground"
              }`}
              key={value}
              onSelect={(event) => {
                event.preventDefault();
                setChoice(value);
              }}
              role="menuitemradio"
              textValue={label}
            >
              <Glyph className="size-3.5" />
            </DropdownMenuItem>
          );
        })}
      </span>
    </DropdownMenuGroup>
  );
}

/**
 * What the row at the foot of the rail opens. Its code loads after the page (lazy-account-menu.tsx), so Radix's trigger
 * is only the place it hangs from, over that row, as in chat-menu.tsx.
 */
export function AccountMenu({
  button,
  buttonId,
  byKeyboard,
  canInvite,
  connectedApps,
  email,
  name,
  newOutcome,
  onConnectedApps,
  onNavigate,
  onOpenChange,
  onSettings,
  onSignOut,
  open,
  role,
}: AccountMenuProps) {
  // Radix does this only for a key press it heard itself, and the one that opened the menu can come before this code.
  const focusFirst = useCallback(
    (item: HTMLDivElement | null) => {
      if (byKeyboard) item?.focus({ preventScroll: true });
    },
    [byKeyboard],
  );
  /** Picking an item gives the row focus first, so a window that opens gives it back there. */
  const pick = (action: () => void) => () => {
    button.current?.focus();
    action();
  };
  const appsNote = connectedApps && (connectedApps.length > 1 ? `${connectedApps.length} apps` : connectedApps[0]);

  return (
    <DropdownMenu modal={false} onOpenChange={onOpenChange} open={open}>
      <DropdownMenuTrigger asChild>
        <span aria-hidden="true" className="pointer-events-none absolute inset-0" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        // The row names the menu.
        aria-labelledby={buttonId}
        className="w-(--radix-dropdown-menu-trigger-width) text-sm leading-5"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          // Not from a window it opened, or from what a click elsewhere chose.
          if (document.activeElement === document.body) button.current?.focus();
        }}
        onInteractOutside={(event) => {
          // The row closes its own menu: closing here too would make its click open it again.
          if (button.current?.contains(event.target as Node)) event.preventDefault();
        }}
        side="top"
        sideOffset={8}
      >
        <div className="flex items-center gap-3 px-2.5 pt-2 pb-2.5">
          <span
            aria-hidden="true"
            className="grid size-9 shrink-0 place-items-center rounded-full bg-border-strong text-[13px] font-semibold text-foreground"
          >
            {initials(name)}
          </span>
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-1.5">
              <span className="truncate font-semibold">{name}</span>
              {role ? <span className="shrink-0 rounded-full bg-fill px-1.75 text-xs leading-4.5 font-medium">{role}</span> : null}
            </p>
            {email && email !== name ? <p className="truncate text-xs leading-4 text-muted-foreground">{email}</p> : null}
          </div>
        </div>
        <DropdownMenuSeparator className={LINE} />
        <DropdownMenuItem className={ITEM} onSelect={pick(onSettings)} ref={focusFirst}>
          <SettingsIcon className={ICON} />
          Settings
        </DropdownMenuItem>
        <DropdownMenuItem className={ITEM} onSelect={pick(() => onNavigate("/library?view=requests"))}>
          <InboxIcon className={ICON} />
          <span className="flex-1">Your requests</span>{" "}
          {newOutcome ? <StatusDot label="New outcome" tone="ink" /> : null}
        </DropdownMenuItem>
        {connectedApps ? (
          <DropdownMenuItem className={ITEM} onSelect={pick(onConnectedApps)}>
            <PlugIcon className={ICON} />
            <span className="flex-1 whitespace-nowrap">Connected apps</span>{" "}
            {appsNote ? <span className="min-w-0 truncate text-xs text-muted-foreground">{appsNote}</span> : null}
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuSeparator className={LINE} />
        {canInvite ? (
          <DropdownMenuItem className={ITEM} onSelect={pick(() => onNavigate("/admin/people?invite=1"))}>
            <UserPlusIcon className={ICON} />
            Invite people
          </DropdownMenuItem>
        ) : null}
        <ThemeRow />
        <DropdownMenuSeparator className={LINE} />
        <DropdownMenuItem className={ITEM} onSelect={pick(onSignOut)}>
          <LogOutIcon className={ICON} />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
