"use client";

import dynamic from "next/dynamic";
import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ComponentProps,
  type ComponentType,
  type ReactNode,
} from "react";

import type { SearchHost as LoadedSearchHost } from "@/components/search/search-host";

import { Dialog } from "@/ui/dialog";
import { cn } from "@/lib/utils";

import { SEARCH_WINDOW, SETTINGS_WINDOW, type OverlayWindow } from "./overlay-windows";
import type { SettingsHost as LoadedSettingsHost } from "./settings-host";
import { isShortcut } from "./shortcuts";

// Search and Settings mount only while open, so their code stays out of the first load and, with ssr: false, out of
// the server bundle. The prefetch calls fetch the same chunk early (on hover or focus of a control that opens one);
// `typeof window` is a constant in each build, so the server's bundle drops the import() inside them as well.
// Once a chunk has arrived, by prefetch or a first open, the overlay renders its component directly: React.lazy would
// suspend on its first render even with the module cached and hold the loading window up for its 300 ms minimum.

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
 * OverlayBoundary. `create` and the prefetch pass every loaded component through `loaded`, so later opens render it
 * directly with no loading window. Each open keeps the component it mounted with.
 */
function lazyOverlay<P extends OverlayProps>(
  pending: PendingWindow,
  create: (
    loading: () => ReactNode,
    loaded: (component: ComponentType<P>) => ComponentType<P>,
    failed: (error: unknown) => never,
  ) => ComponentType<P>,
): [ComponentType<P>, (component: ComponentType<P>) => ComponentType<P>] {
  let ready: ComponentType<P> | null = null;
  const loading = () => <PendingOverlay {...pending} />;
  const loaded = (component: ComponentType<P>) => {
    ready = component;
    return component;
  };
  const failed = (error: unknown): never => {
    current = create(loading, loaded, failed);
    throw error;
  };
  let current = create(loading, loaded, failed);

  function LazyOverlay(props: P) {
    const [Loaded] = useState(() => ready ?? current);
    return (
      <PendingClose value={props.onClose}>
        <Loaded {...props} />
      </PendingClose>
    );
  }
  return [LazyOverlay, loaded];
}

// dynamic() is called with the import() written inside it, as next/dynamic requires; a failed load calls it again
// for the next open (outside render).
export const [SearchHost, searchLoaded] = lazyOverlay<ComponentProps<typeof LoadedSearchHost>>(
  { label: "Search", place: SEARCH_WINDOW, closeShortcut: "k" },
  (loading, loaded, failed) =>
    dynamic(() => import("@/components/search/search-host").then((mod) => loaded(mod.SearchHost), failed), {
      ssr: false,
      loading,
    }),
);

export const [SettingsHost, settingsLoaded] = lazyOverlay<ComponentProps<typeof LoadedSettingsHost>>(
  { label: "Settings", place: SETTINGS_WINDOW },
  (loading, loaded, failed) =>
    dynamic(() => import("./settings-host").then((mod) => loaded(mod.SettingsHost), failed), { ssr: false, loading }),
);

// A prefetch is a head start, not the load: if it fails, the open imports again, shows the loading window meanwhile
// and routes a real failure to OverlayBoundary. So a failed prefetch is logged and dropped, never left unhandled.
function prefetchFailed(what: string) {
  return (error: unknown) => console.warn(`Useful Brain: prefetching ${what} failed; opening it will load it again.`, error);
}

function browserOnly(): never {
  throw new Error("Search and Settings are prefetched in the browser only.");
}

export async function prefetchSearch(): Promise<unknown> {
  return (typeof window === "undefined" ? browserOnly() : import("@/components/search/search-host")).then(
    (mod) => searchLoaded(mod.SearchHost),
    prefetchFailed("search"),
  );
}

export async function prefetchSettings(): Promise<unknown> {
  return (typeof window === "undefined" ? browserOnly() : import("./settings-host")).then(
    (mod) => settingsLoaded(mod.SettingsHost),
    prefetchFailed("settings"),
  );
}
