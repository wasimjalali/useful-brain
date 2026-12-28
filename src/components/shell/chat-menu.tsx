"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { CHAT_TITLE_MAX } from "@/lib/chat/chat-title";

/**
 * A chat row's menu. Its code loads after the page (lazy-chat-menu.tsx), so the button that opens it belongs to the row
 * and works before this arrives. Here Radix's trigger is only the place the menu hangs from, over that button.
 */
export function ChatMenu({
  button,
  byKeyboard,
  label,
  onDelete,
  onOpenChange,
  onRename,
  open,
}: {
  button: RefObject<HTMLButtonElement | null>;
  /** Opened with a key: focus starts on the first item. */
  byKeyboard: boolean;
  label: string;
  onDelete: () => void;
  onOpenChange: (open: boolean) => void;
  onRename: () => void;
  open: boolean;
}) {
  // Set when focus already has its place: a click elsewhere chose it, or Rename gave it to the field. Radix gives focus
  // back in a timer after the menu is gone, which can be after a quick rename is done: it would take it from the row.
  const focusPlaced = useRef(false);
  // Radix does this only for a key press it heard itself, and the one that opened the menu can come before this code.
  const focusFirst = useCallback(
    (item: HTMLDivElement | null) => {
      if (byKeyboard) item?.focus({ preventScroll: true });
    },
    [byKeyboard],
  );
  return (
    <DropdownMenu modal={false} onOpenChange={onOpenChange} open={open}>
      <DropdownMenuTrigger asChild>
        <span aria-hidden="true" className="pointer-events-none absolute top-0.5 right-0.5 size-7" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        aria-label={label}
        aria-labelledby={undefined}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (!focusPlaced.current) button.current?.focus();
          focusPlaced.current = false;
        }}
        onInteractOutside={(event) => {
          // The button closes its own menu: closing here too would make its click open it again.
          if (button.current?.contains(event.target as Node)) event.preventDefault();
          else focusPlaced.current = true;
        }}
      >
        <DropdownMenuItem
          onSelect={() => {
            focusPlaced.current = true;
            onRename();
          }}
          ref={focusFirst}
        >
          Rename
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onDelete} variant="destructive">
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A chat's name, edited in its row. Enter or leaving the field saves, Escape doesn't. */
export function RenameField({
  onDone,
  title,
}: {
  onDone: (title: string | null, byKey: boolean) => void;
  title: string;
}) {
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
