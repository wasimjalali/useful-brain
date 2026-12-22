"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

import { CircleAlertIcon, XIcon } from "@/components/icons";
import { cn } from "@/lib/utils";
import { Button, IconButton } from "@/ui/button";

import { ariaShortcut, useIsMac } from "./platform";
import { dropToast, pushToast, type StackChange, type Toast } from "./toast-stack";

export type ShowToast = (toast: Omit<Toast, "id" | "ms"> & { ms?: number }) => number;

const DEFAULT_MS = 7000;

const noSubscription = () => () => {};

/** The toast shown last that offers Undo. A toast replaced in place is new, wherever it sits, so ids decide. */
const newestUndo = (toasts: Toast[]) => toasts.filter((toast) => toast.onUndo).sort((a, b) => b.id - a.id)[0];

/**
 * The shell's toasts: `show` adds one (the same key replaces it in place, never more than four), `dismiss` removes one
 * by id or key. A toast that leaves without Undo runs its `onDone` exactly once, whether it timed out, was dismissed,
 * was replaced or was pushed out.
 */
export function useToastStack() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const current = useRef<Toast[]>([]);
  const nextId = useRef(0);

  const apply = useCallback((change: StackChange, undone?: Toast) => {
    current.current = change.toasts;
    setToasts(change.toasts);
    for (const toast of change.removed) {
      if (toast === undone) {
        toast.onUndo?.();
      } else {
        toast.onDone?.();
      }
    }
  }, []);

  const show = useCallback<ShowToast>(
    (toast) => {
      nextId.current += 1;
      const id = nextId.current;
      apply(pushToast(current.current, { ms: DEFAULT_MS, ...toast, id }));
      return id;
    },
    [apply],
  );

  const dismiss = useCallback((idOrKey: number | string) => apply(dropToast(current.current, idOrKey)), [apply]);

  /** Ends every toast now, so what waits on one runs at once. */
  const endAll = useCallback(() => apply({ toasts: [], removed: current.current }), [apply]);

  // Leaving the page (reload, tab close, navigating away) ends every toast now: the page won't be here when one would
  // have timed out, so what waits on it (a chat delete, sent with keepalive) runs at once. Only on pagehide, never on unmount: StrictMode
  // unmounts and remounts in development, which must not end anything.
  useEffect(() => {
    window.addEventListener("pagehide", endAll);
    return () => window.removeEventListener("pagehide", endAll);
  }, [endAll]);

  const undo = useCallback(
    (id: number) => {
      const toast = current.current.find((item) => item.id === id);
      if (toast) apply(dropToast(current.current, id), toast);
    },
    [apply],
  );

  /** Undoes the newest toast that can be, and says whether there was one. */
  const undoNewest = useCallback(() => {
    const newest = newestUndo(current.current);
    if (newest) undo(newest.id);
    return newest !== undefined;
  }, [undo]);

  return { toasts, show, dismiss, endAll, undo, undoNewest };
}

function ToastItem({
  toast,
  undoShortcut,
  paused,
  onDismiss,
  onUndo,
  onHover,
  onFocusIn,
}: {
  toast: Toast;
  /** The shortcut that presses this toast's Undo: only the newest one has it. */
  undoShortcut?: string;
  paused: boolean;
  onDismiss: (id: number) => void;
  onUndo: (id: number) => void;
  onHover: (id: number | null) => void;
  onFocusIn: (id: number | null) => void;
}) {
  // The time this toast has left, kept across pauses.
  const left = useRef(toast.ms);
  useEffect(() => {
    if (paused) return;
    const from = Date.now();
    const timer = setTimeout(() => onDismiss(toast.id), Math.max(0, left.current));
    return () => {
      clearTimeout(timer);
      left.current -= Date.now() - from;
    };
  }, [paused, toast.id, onDismiss]);
  const textId = `toast-${toast.id}-text`;
  return (
    <div
      className="pointer-events-auto flex min-h-11 w-max max-w-[min(480px,calc(100vw-2rem))] items-center gap-3 rounded-xl bg-card py-1.5 pr-1.5 pl-3.5 text-sm leading-5 text-foreground shadow-window"
      data-toast={toast.id}
      // An error toast is its own alert (assertive, read when it appears); the others sit in the polite status region.
      role={toast.tone === "error" ? "alert" : undefined}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) onFocusIn(null);
      }}
      onFocus={() => onFocusIn(toast.id)}
      onPointerEnter={() => onHover(toast.id)}
      onPointerLeave={() => onHover(null)}
    >
      {toast.tone === "error" ? <CircleAlertIcon aria-hidden="true" className="size-4 shrink-0 text-destructive" /> : null}
      <span className="min-w-0" id={textId}>
        {toast.text}
      </span>
      <span className="flex flex-none items-center gap-1">
        {toast.onUndo ? (
          <Button aria-keyshortcuts={undoShortcut} onClick={() => onUndo(toast.id)} size={32}>
            Undo
          </Button>
        ) : null}
        {/* Named "Dismiss", described by its text: the live region already read the text once. */}
        <IconButton aria-describedby={textId} aria-label="Dismiss" onClick={() => onDismiss(toast.id)}>
          <XIcon className="size-4" />
        </IconButton>
      </span>
    </div>
  );
}

/**
 * The stack, newest at the bottom, over every window and sheet. A pointer over the stack or focus inside it pauses
 * every countdown; leaving resumes each with the time it had left. The polite live region for ordinary toasts is
 * always mounted, straight under body, so a modal opened later doesn't hide it from screen readers. Error toasts sit
 * below it, outside it, each its own role="alert" so it's read at once.
 */
export function Toasts({
  toasts,
  onDismiss,
  onUndo,
}: {
  toasts: Toast[];
  onDismiss: (id: number) => void;
  onUndo: (id: number) => void;
}) {
  // The toast under the pointer and the one holding focus. A toast that leaves fires no leave or blur, so only one
  // still on the stack pauses it.
  const [hoverId, setHoverId] = useState<number | null>(null);
  const [focusId, setFocusId] = useState<number | null>(null);
  const paused = toasts.some((toast) => toast.id === hoverId || toast.id === focusId);
  // The stack portals to body, which exists only in the browser: the server renders nothing here.
  const inBrowser = useSyncExternalStore(noSubscription, () => true, () => false);
  const isMac = useIsMac();
  if (!inBrowser) return null;
  const undoable = newestUndo(toasts);
  const item = (toast: Toast) => (
    <ToastItem
      key={toast.id}
      onDismiss={onDismiss}
      onFocusIn={setFocusId}
      onHover={setHoverId}
      onUndo={onUndo}
      paused={paused}
      toast={toast}
      undoShortcut={toast === undoable ? ariaShortcut(isMac, "Z") : undefined}
    />
  );
  const ordinary = toasts.filter((toast) => toast.tone !== "error");
  const errors = toasts.filter((toast) => toast.tone === "error");
  return createPortal(
    <div
      className="pointer-events-none fixed bottom-6 left-1/2 z-[60] flex -translate-x-1/2 flex-col items-center"
      data-toast-stack=""
    >
      <div aria-live="polite" className="flex flex-col items-center gap-2" role="status">
        {ordinary.map(item)}
      </div>
      {/* "off" announces nothing itself (each error is its own alert); having the attribute is what keeps a modal from
          hiding this box from screen readers. */}
      <div
        aria-live="off"
        className={cn("flex flex-col items-center gap-2", ordinary.length > 0 && errors.length > 0 && "mt-2")}
      >
        {errors.map(item)}
      </div>
    </div>,
    document.body,
  );
}
