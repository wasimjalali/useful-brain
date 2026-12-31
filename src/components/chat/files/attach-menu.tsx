"use client";

import { useCallback, useRef, type RefObject } from "react";

import { FileTextIcon, FileUpIcon } from "@/components/icons";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { CHAT_FILE_LIMITS } from "@/lib/ingest/chat-file-rules";

/**
 * What the composer's plus button opens while files in chats are on. Radix's trigger is only the place it hangs from,
 * over the button, which belongs to the composer (as in chat-menu.tsx). Not in the first load.
 */
export function AttachMenu({
  anchor,
  onAttach,
  onClose,
  onDocument,
}: {
  anchor: RefObject<HTMLButtonElement | null>;
  onAttach: () => void;
  onClose: () => void;
  onDocument: () => void;
}) {
  // The document list takes the focus itself.
  const focusPlaced = useRef(false);
  const focusFirst = useCallback((item: HTMLDivElement | null) => item?.focus({ preventScroll: true }), []);
  return (
    <DropdownMenu modal={false} onOpenChange={(open) => !open && onClose()} open>
      <DropdownMenuTrigger asChild>
        <span aria-hidden="true" className="pointer-events-none absolute inset-0" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        aria-label="Add to your question"
        aria-labelledby={undefined}
        className="w-72 max-w-[calc(100vw-32px)]"
        collisionPadding={12}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (!focusPlaced.current) anchor.current?.focus();
        }}
        onInteractOutside={(event) => {
          // The button closes its own menu: closing here too would make its click open it again.
          if (anchor.current?.contains(event.target as Node)) event.preventDefault();
          else focusPlaced.current = true;
        }}
        side="top"
      >
        <DropdownMenuItem className="min-h-11 items-start" onSelect={onAttach} ref={focusFirst}>
          <FileUpIcon className="mt-0.5 size-4 shrink-0 text-foreground-3" />
          <span className="flex min-w-0 flex-col">
            <span className="text-sm leading-5 text-foreground">Attach a file</span>
            <span className="text-xs leading-4 text-muted-foreground">For this whole chat. {CHAT_FILE_LIMITS}</span>
          </span>
        </DropdownMenuItem>
        <DropdownMenuItem
          className="min-h-11 items-start"
          onSelect={() => {
            focusPlaced.current = true;
            onDocument();
          }}
        >
          <FileTextIcon className="mt-0.5 size-4 shrink-0 text-foreground-3" />
          <span className="flex min-w-0 flex-col">
            <span className="text-sm leading-5 text-foreground">Ask about a document</span>
            <span className="text-xs leading-4 text-muted-foreground">For the next question only.</span>
          </span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
