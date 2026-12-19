"use client";

import { useRef, useState } from "react";

import { ChevronsUpDownIcon, SpriteIcon } from "@/components/icons";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const ROLES = ["Admin", "Member"] as const;
// The keys the base Radix trigger opens on.
const OPEN_KEYS = [" ", "Enter", "ArrowUp", "ArrowDown"];

const CHEVRON_ID = "role-select-chevron";
/** The drawings RoleSelect's resting button refers to: put them in the IconSprite of the table it sits in. */
export const ROLE_SELECT_ICONS = { [CHEVRON_ID]: ChevronsUpDownIcon };

/**
 * A person's Admin or Member choice in a table row, on the base Radix select at the compact size. A table has one per
 * person, so until someone opens it, it rests as a plain button drawn like the closed select (same name, role and
 * keys, no Radix state); opening it mounts the real select already open, which then stays.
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
  const pointerType = useRef("");

  if (open === null) {
    const start = () => {
      if (!disabled) setOpen(true);
    };
    return (
      <button
        aria-autocomplete="none"
        aria-expanded={false}
        aria-label={`Role for ${name}`}
        className="inline-flex h-8 w-full items-center justify-between gap-2.5 rounded-lg border border-input bg-card pr-2.5 pl-[13px] text-[13px] whitespace-nowrap transition-[border-color,box-shadow] enabled:hover:border-border-strong disabled:pointer-events-none disabled:opacity-50"
        disabled={disabled}
        // Like the base trigger: a mouse opens it on press, touch and pen on the click, keys on keydown.
        onClick={() => {
          if (pointerType.current !== "mouse") start();
        }}
        onKeyDown={(event) => {
          if (OPEN_KEYS.includes(event.key)) {
            event.preventDefault();
            start();
          }
        }}
        onPointerDown={(event) => {
          pointerType.current = event.pointerType;
          if (event.button === 0 && !event.ctrlKey && event.pointerType === "mouse") {
            event.preventDefault();
            start();
          }
        }}
        role="combobox"
        type="button"
      >
        <span className="min-w-0 ellipsis">{value}</span>
        <SpriteIcon className="size-[17px] shrink-0 text-muted-foreground" id={CHEVRON_ID} />
      </button>
    );
  }

  return (
    <Select
      disabled={disabled}
      onOpenChange={setOpen}
      onValueChange={(next) => {
        if (next !== value) onChange(next as "Admin" | "Member");
      }}
      open={open}
      value={value}
    >
      <SelectTrigger aria-label={`Role for ${name}`} className="w-full text-[13px]" size="sm">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {ROLES.map((role) => (
          <SelectItem key={role} value={role}>
            {role}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
