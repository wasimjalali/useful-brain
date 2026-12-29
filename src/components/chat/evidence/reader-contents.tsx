"use client";

import { useRef, useState } from "react";

import { TextIcon } from "@/components/icons";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { IconButton } from "@/ui/button";
import { Tip } from "@/ui/tip";

export type ContentsEntry = {
  heading: string;
  /** The first cited number in the section, shown beside its heading. */
  citation: number | null;
  /** The section in view. */
  current: boolean;
};

/**
 * The reader's contents: the header's Contents button and, under it, a popover of the document's sections, collapsed
 * by default. Opening moves focus to the section in view and Tab stays inside the list; picking a section goes there.
 * Escape, a click outside or a pick closes it, and focus goes back to the button.
 */
export function ReaderContents({ entries, onPick }: { entries: ContentsEntry[]; onPick: (index: number) => void }) {
  const [open, setOpen] = useState(false);
  const list = useRef<HTMLDivElement>(null);

  return (
    <Popover modal onOpenChange={setOpen} open={open}>
      <Tip text="Contents">
        <PopoverTrigger asChild>
          <IconButton aria-label="Contents">
            <TextIcon className="size-4" />
          </IconButton>
        </PopoverTrigger>
      </Tip>
      <PopoverContent
        align="end"
        aria-label="Contents"
        className="ub-contents-list"
        collisionPadding={12}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          const items = list.current?.querySelectorAll<HTMLButtonElement>(".ub-contents-item");
          const current = list.current?.querySelector<HTMLButtonElement>('[aria-current="location"]');
          (current ?? items?.[0])?.focus();
        }}
        ref={list}
        side="bottom"
      >
        <span className="flex items-center justify-between px-2.5 py-1.5 text-xs text-muted-foreground">
          <span>Contents</span>
          <span className="font-mono text-[10.5px]">
            {entries.length} {entries.length === 1 ? "section" : "sections"}
          </span>
        </span>
        {entries.map((entry, index) => (
          <button
            aria-current={entry.current ? "location" : undefined}
            className="ub-contents-item ub-ring"
            key={index}
            onClick={() => {
              setOpen(false);
              onPick(index);
            }}
            type="button"
          >
            <span className="min-w-0 flex-1">{entry.heading}</span>
            {entry.citation !== null ? (
              <span className="ub-cite" data-variant="sup">
                <span className="sr-only">cited </span>
                {entry.citation}
              </span>
            ) : null}
          </button>
        ))}
      </PopoverContent>
    </Popover>
  );
}
