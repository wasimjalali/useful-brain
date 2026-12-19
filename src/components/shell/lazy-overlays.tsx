"use client";

import dynamic from "next/dynamic";
import { createContext, useContext, useEffect, useState, type ComponentType, type ReactNode } from "react";

import { Dialog } from "@/ui/dialog";
import { cn } from "@/lib/utils";

import { SEARCH_WINDOW, SETTINGS_WINDOW, type OverlayWindow } from "./overlay-windows";
import { isShortcut } from "./shortcuts";

// Search and Settings mount only while open, so their code stays out of the first load and, with ssr: false, out of
// the server bundle. The prefetch calls fetch the same chunk early (on hover or focus of a control that opens one) so
// the first open is still instant.

type OverlayProps = { onClose: () => void };

type PendingWindow = {
  /** The overlay's own name, so the loading window is announced as the window it becomes. */
  label: string;
  place: OverlayWindow;
  /** The shortcut that closes the real overlay too (⌘K for search), so pressing it again while loading closes. */
  closeShortcut?: "k";
};

/** The open overlay's onClose, for its loading window: next/dynamic gives the loading component no props. */
const PendingClose = createContext<(() => void) | null>(null);

/**
 * The window an overlay opens as while its code is still on the way: the same app Dialog in the same place, so it
 * opens at once, traps focus, counts as a modal layer (keys typed now can't reach the page underneath) and closes on
 * Escape, like the overlay that replaces it.
 */
function PendingOverlay({ closeShortcut, label, place }: PendingWindow) {
  const onClose = useContext(PendingClose);
  if (!onClose) {
    throw new Error("PendingOverlay rendered outside lazyOverlay.");
  }

  useEffect(() => {
    const letter = closeShortcut;
    if (!letter) {
      return;
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !isShortcut(event, letter)) {
        return;
      }
      event.preventDefault();
      if (!event.repeat) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [closeShortcut, onClose]);

  return (
    <Dialog ariaLabel={label} height={place.height} onClose={onClose} top={place.top} width={place.width}>
      <div
        aria-busy="true"
        className={cn("flex items-center justify-center px-5 py-8", place.height === undefined ? null : "flex-1")}
      >
        <p className="text-[13px] text-foreground-3" role="status">
          Loading
        </p>
      </div>
    </Dialog>
  );
}

/**
 * An overlay loaded with next/dynamic that shows `pending` while its code loads and tries the load again on the next
 * open after a failure. React.lazy (under next/dynamic) keeps a rejected import for good, so `create` gets `failed`
 * to call from its import's rejection: it swaps in a fresh component before the error goes on to the overlay's
 * OverlayBoundary. Each open keeps the component it mounted with.
 */
function lazyOverlay<P extends OverlayProps>(
  pending: PendingWindow,
  create: (loading: () => ReactNode, failed: (error: unknown) => never) => ComponentType<P>,
): ComponentType<P> {
  const loading = () => <PendingOverlay {...pending} />;
  const failed = (error: unknown): never => {
    current = create(loading, failed);
    throw error;
  };
  let current = create(loading, failed);

  function LazyOverlay(props: P) {
    const [Loaded] = useState(() => current);
    return (
      <PendingClose value={props.onClose}>
        <Loaded {...props} />
      </PendingClose>
    );
  }
  return LazyOverlay;
}

// dynamic() is called with the import() written inside it, as next/dynamic requires; a failed load calls it again
// for the next open (outside render).
export const SearchHost = lazyOverlay(
  { label: "Search", place: SEARCH_WINDOW, closeShortcut: "k" },
  (loading, failed) =>
    dynamic(() => import("@/components/search/search-host").then((mod) => mod.SearchHost, failed), {
      ssr: false,
      loading,
    }),
);

export const SettingsHost = lazyOverlay({ label: "Settings", place: SETTINGS_WINDOW }, (loading, failed) =>
  dynamic(() => import("./settings-host").then((mod) => mod.SettingsHost, failed), { ssr: false, loading }),
);

// A prefetch is a head start, not the load: if it fails, the open imports again, shows the loading window meanwhile
// and routes a real failure to OverlayBoundary. So a failed prefetch is logged and dropped, never left unhandled.
function prefetchFailed(what: string) {
  return (error: unknown) => console.warn(`Useful Brain: prefetching ${what} failed; opening it will load it again.`, error);
}

export function prefetchSearch() {
  import("@/components/search/search-host").catch(prefetchFailed("search"));
}

export function prefetchSettings() {
  import("./settings-host").catch(prefetchFailed("settings"));
}
