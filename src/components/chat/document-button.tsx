"use client";

import { useRef, useState, type ComponentType, type ReactNode, type RefObject } from "react";

import { PlusIcon } from "@/components/icons";
import type { ReadableDocument } from "@/lib/dictation/title-list";
import { cn } from "@/lib/utils";

import type { DocumentPicker } from "./document-picker";

type Picker = ComponentType<Parameters<typeof DocumentPicker>[0]>;

let ready: Picker | null = null;

async function fetchPicker(): Promise<Picker> {
  ready = (await import("./document-picker")).DocumentPicker;
  return ready;
}

/** A head start, when the button is pointed at or focused. If it fails, a press loads the list again. */
function prefetchPicker() {
  if (!ready) fetchPicker().catch((error: unknown) => console.warn("Useful Brain: fetching the document list early failed.", error));
}

export type DocumentPick = {
  onPick: (document: ReadableDocument) => void;
  /** The list's own code couldn't be loaded. */
  onUnavailable: () => void;
};

/**
 * The composer's plus button and the list it opens. The list's code loads on demand. It goes outside the form: its
 * keys and clicks aren't the composer's.
 */
export function useDocumentButton({
  disabled,
  field,
  pick,
}: {
  disabled: boolean;
  field: RefObject<HTMLTextAreaElement | null>;
  pick?: DocumentPick;
}): { button: ReactNode; list: ReactNode } {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [Loaded, setLoaded] = useState<Picker | null>(() => ready);
  if (!pick) return { button: null, list: null };

  async function press() {
    setOpen(!open);
    if (open || Loaded) return;
    try {
      const picker = ready ?? (await fetchPicker());
      setLoaded(() => picker);
    } catch (error) {
      console.error("document_list_load_failed", error);
      setOpen(false);
      pick?.onUnavailable();
    }
  }

  return {
    button: (
      <button
        aria-busy={(open && !Loaded) || undefined}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label="Ask about a document"
        className={cn(
          "ub-press-glyph ub-ring relative grid size-9 place-items-center rounded-full text-foreground-3 transition-[background-color,color] duration-(--app-dur-tone) ease-out hover:bg-fill hover:text-foreground aria-expanded:bg-fill aria-expanded:text-foreground disabled:cursor-not-allowed disabled:bg-transparent disabled:text-faint",
          // 44px for a finger, without moving the text.
          "max-md:after:absolute max-md:after:-inset-1 pointer-coarse:after:absolute pointer-coarse:after:-inset-1",
        )}
        data-composer-document=""
        disabled={disabled}
        onClick={() => void press()}
        onFocus={prefetchPicker}
        onPointerEnter={prefetchPicker}
        ref={anchor}
        type="button"
      >
        <PlusIcon className={cn("size-4.5", open && !Loaded && "animate-pulse")} />
      </button>
    ),
    list: open && Loaded ? <Loaded anchor={anchor} field={field} onClose={() => setOpen(false)} onPick={pick.onPick} /> : null,
  };
}
