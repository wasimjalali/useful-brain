"use client";

import { useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";

import { ChevronsUpDownIcon, SpriteIcon } from "@/components/icons";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";

const ROLES = ["Admin", "Member"] as const;
// The keys the base Radix trigger opens on.
const OPEN_KEYS = [" ", "Enter", "ArrowUp", "ArrowDown"];

/**
 * The base SelectTrigger's own classes, copied from src/components/ui/select.tsx: that file is base-owned (DESIGN.md
 * §3), so it can't export them. role-select.test.tsx fails if the copy drifts from the base.
 */
const BASE_TRIGGER_CLASS =
  "inline-flex w-fit items-center justify-between gap-2.5 rounded-lg border border-input bg-card pr-2.5 pl-[13px] text-base whitespace-nowrap transition-[border-color,box-shadow] enabled:hover:border-border-strong! disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive data-[placeholder]:text-muted-foreground data-[size=default]:h-9.5 data-[size=sm]:h-8 data-[state=open]:border-foreground/45! data-[state=open]:shadow-halo *:data-[slot=select-value]:min-w-0 *:data-[slot=select-value]:ellipsis";
/** What RoleSelect adds over the base trigger, on both its buttons. */
export const ROLE_TRIGGER_CLASS = "w-full text-[13px]";

const CHEVRON_ID = "role-select-chevron";
/** The drawings RoleSelect's resting button refers to: put them in the IconSprite of the table it sits in. */
export const ROLE_SELECT_ICONS = { [CHEVRON_ID]: ChevronsUpDownIcon };

/** A key that types a character, which Radix's typeahead takes. */
function typesCharacter(event: ReactKeyboardEvent) {
  return event.key.length === 1 && event.key !== " " && !event.ctrlKey && !event.altKey && !event.metaKey;
}

/**
 * A person's Admin or Member choice in a table row, on the base Radix select at the compact size. A table has one per
 * person, so until someone opens it, it rests as a plain button drawn like the closed select (same name, role and
 * keys, no Radix state); opening it mounts the real select already open, which then stays.
 *
 * Typing a letter on the closed control opens the list on the role it starts: on a closed Radix trigger it would pick
 * that role unseen, so both buttons route it to the open list's typeahead instead.
 */
export function RoleSelect({
  name,
  value,
  disabled = false,
  onChange,
}: {
  name: string;
  value: "Admin" | "Member";
  disabled?: boolean;
  onChange: (role: "Admin" | "Member") => void;
}) {
  const [open, setOpen] = useState<boolean | null>(null);
  // True while the select mounts from a focused resting button: the button stays until the select's trigger has taken
  // focus from it, so focus never falls to the page body on the way to the list.
  const [handoff, setHandoff] = useState(false);
  const pointerType = useRef("");
  const resting = useRef<HTMLButtonElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  // A letter that opened the list, replayed to the list's typeahead once an option has focus.
  const typed = useRef("");

  useLayoutEffect(() => {
    if (handoff) trigger.current?.focus();
  }, [handoff]);

  const start = (key = "") => {
    if (disabled) return;
    typed.current = key;
    if (open === null) setHandoff(document.activeElement === resting.current);
    setOpen(true);
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    const character = typesCharacter(event);
    // The select's trigger opens on the other keys itself.
    if (character || (open === null && OPEN_KEYS.includes(event.key))) {
      event.preventDefault();
      start(character ? event.key : "");
    }
  };

  return (
    <>
      {(open === null || handoff) && (
        <button
          aria-autocomplete="none"
          aria-expanded={false}
          aria-label={`Role for ${name}`}
          className={cn(BASE_TRIGGER_CLASS, ROLE_TRIGGER_CLASS)}
          data-size="sm"
          disabled={disabled}
          // Like the base trigger: a mouse opens it on press, touch and pen on the click, keys on keydown.
          onClick={() => {
            if (pointerType.current !== "mouse") start();
          }}
          onKeyDown={onKeyDown}
          onPointerDown={(event) => {
            pointerType.current = event.pointerType;
            if (event.button === 0 && !event.ctrlKey && event.pointerType === "mouse") {
              event.preventDefault();
              start();
            }
          }}
          ref={resting}
          role="combobox"
          type="button"
        >
          <span data-slot="select-value">{value}</span>
          <SpriteIcon className="size-[17px] shrink-0 text-muted-foreground" id={CHEVRON_ID} />
        </button>
      )}
      {open !== null && (
        <Select
          disabled={disabled}
          onOpenChange={setOpen}
          onValueChange={(next) => {
            if (next !== value) onChange(next as "Admin" | "Member");
          }}
          open={open}
          value={value}
        >
          <SelectTrigger
            aria-label={`Role for ${name}`}
            className={ROLE_TRIGGER_CLASS}
            onFocus={() => setHandoff(false)}
            onKeyDown={onKeyDown}
            ref={trigger}
            size="sm"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent
            onFocusCapture={(event) => {
              const key = typed.current;
              if (!key) return;
              typed.current = "";
              // The list's own keydown handler runs Radix's typeahead from the option it just focused.
              event.target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key }));
            }}
          >
            {ROLES.map((role) => (
              <SelectItem key={role} value={role}>
                {role}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </>
  );
}
