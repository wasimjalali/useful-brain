"use client";

import { useRef, useState, type ComponentType, type ReactNode, type RefObject } from "react";

import { PlusIcon } from "@/components/icons";
import type { ReadableDocument } from "@/lib/dictation/title-list";
import { cn } from "@/lib/utils";

import type { DocumentPicker } from "./document-picker";
import type { AttachMenu } from "./files/attach-menu";

type Picker = ComponentType<Parameters<typeof DocumentPicker>[0]>;

let ready: Picker | null = null;

async function fetchPicker(): Promise<Picker> {
  ready = (await import("./document-picker")).DocumentPicker;
  return ready;
}

type Menu = ComponentType<Parameters<typeof AttachMenu>[0]>;

let menuReady: Menu | null = null;

async function fetchMenu(): Promise<Menu> {
  menuReady = (await import("./files/attach-menu")).AttachMenu;
  return menuReady;
}

/** A head start, when the button is pointed at or focused. If it fails, a press loads the list again. */
function prefetchPicker() {
  if (!ready) fetchPicker().catch((error: unknown) => console.warn("Useful Brain: fetching the document list early failed.", error));
}

function prefetchMenu() {
  if (!menuReady) fetchMenu().catch((error: unknown) => console.warn("Useful Brain: fetching the plus button's menu early failed.", error));
}

export type DocumentPick = {
  onPick: (document: ReadableDocument) => void;
  /** The code of the list, or of the menu before it, couldn't be loaded. */
  onUnavailable: () => void;
  /**
   * Picks a file for the chat. With it the button opens a menu of the two; without it, straight to the list. Only while
   * files in chats are on.
   */
  onAttach?: () => void;
};

/**
 * The composer's plus button, the list it opens and, while files in chats are on, the menu before it. Their code loads
 * on demand. The list goes outside the form: its keys and clicks aren't the composer's.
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
  const [menuOpen, setMenuOpen] = useState(false);
  const [LoadedMenu, setLoadedMenu] = useState<Menu | null>(() => menuReady);
  if (!pick) return { button: null, list: null };

  const { onAttach } = pick;
  const loading = (open && !Loaded) || (menuOpen && !LoadedMenu);

  async function pressMenu() {
    // A press while the list is open closes that.
    if (open) return setOpen(false);
    setMenuOpen(!menuOpen);
    if (menuOpen || LoadedMenu) return;
    try {
      const menu = menuReady ?? (await fetchMenu());
      setLoadedMenu(() => menu);
    } catch (error) {
      console.error("attach_menu_load_failed", error);
      setMenuOpen(false);
      pick?.onUnavailable();
    }
  }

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
      <>
        <button
          aria-busy={loading || undefined}
          aria-expanded={open || menuOpen}
          aria-haspopup={onAttach ? "menu" : "dialog"}
          aria-label={onAttach ? "Add a file or a document" : "Ask about a document"}
          className={cn(
            "ub-press-glyph ub-ring relative grid size-9 place-items-center rounded-full text-foreground-3 transition-[background-color,color] duration-(--app-dur-tone) ease-out hover:bg-fill hover:text-foreground aria-expanded:bg-fill aria-expanded:text-foreground disabled:cursor-not-allowed disabled:bg-transparent disabled:text-faint",
            // 44px for a finger, without moving the text.
            "max-md:after:absolute max-md:after:-inset-1 pointer-coarse:after:absolute pointer-coarse:after:-inset-1",
          )}
          data-composer-document=""
          disabled={disabled}
          onClick={() => void (onAttach ? pressMenu() : press())}
          onFocus={onAttach ? prefetchMenu : prefetchPicker}
          onPointerEnter={onAttach ? prefetchMenu : prefetchPicker}
          ref={anchor}
          type="button"
        >
          <PlusIcon className={cn("size-4.5", loading && "animate-pulse")} />
        </button>
        {onAttach && menuOpen && LoadedMenu ? (
          <LoadedMenu anchor={anchor} onAttach={onAttach} onClose={() => setMenuOpen(false)} onDocument={() => void press()} />
        ) : null}
      </>
    ),
    list: open && Loaded ? <Loaded anchor={anchor} field={field} onClose={() => setOpen(false)} onPick={pick.onPick} /> : null,
  };
}
