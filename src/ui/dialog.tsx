"use client";

import { useEffect, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from "react";

import { Dialog as DialogRoot, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

/** The app's window look, shared with /design-check's still sample: a 16px window, a step above the page in dark. */
export const DIALOG_PANEL = "rounded-2xl bg-dialog text-foreground shadow-window [--app-ring-gap:var(--dialog)]";

/**
 * The classes and placement every app window puts over a base content part (DialogContent or AlertDialogContent): no
 * border, padding or close button of its own, `top` px down or centred, scrolling inside itself when it's taller than
 * the window. With `height` the window keeps that one height (capped to the viewport) and its inside lays out as a
 * column that scrolls on its own, so it never changes size as its content does.
 */
export function windowProps(top?: number, width?: number, height?: number): { className: string; style: CSSProperties } {
  const cap = top === undefined ? "100dvh - 2rem" : `100dvh - ${top + 16}px`;
  return {
    className: cn(
      DIALOG_PANEL,
      "max-h-[calc(100dvh-2rem)] max-w-[calc(100%-2rem)] gap-0 border-0 p-0 sm:max-w-[calc(100%-2rem)]",
      height === undefined ? "block overflow-y-auto" : "flex flex-col overflow-hidden",
      "focus-visible:shadow-window data-[state=open]:animate-[dialog-in_260ms_var(--ease-out)_both]",
      top === undefined ? null : "translate-y-0",
    ),
    style: {
      ...(width ? { width } : null),
      ...(top === undefined ? null : { top, maxHeight: `calc(${cap})` }),
      ...(height === undefined ? null : { height: `min(${height}px, calc(${cap}))` }),
    },
  };
}

/**
 * Radix restores focus on close a tick late; callers unmount a window to close it, so this restores it at once. A window
 * opened from a menu gives it to the menu's button: the item that opened it is gone by then.
 */
export function useFocusReturn() {
  useEffect(() => {
    const active = document.activeElement as HTMLElement | null;
    const button = active?.closest("[role=menu]")?.getAttribute("aria-labelledby");
    const previous = button ? document.getElementById(button) : active;
    return () => previous?.focus();
  }, []);
}

/**
 * The app's modal window on the base DialogContent: Radix traps focus, closes on Escape and hides the rest of the
 * page from assistive tech. The caller lays out the inside. A window with a visible heading renders the base
 * DialogTitle (inside DialogHeader) itself and leaves `ariaLabel` out; otherwise `ariaLabel` names it. A click on the
 * scrim, not a pointer-down, closes it, as before.
 */
export function Dialog({
  ariaLabel,
  children,
  focusWindow = false,
  height,
  maxWidth,
  onClose,
  top,
  width,
}: {
  /** The window's name when it shows no DialogTitle of its own. */
  ariaLabel?: string;
  children: ReactNode;
  /** Focus starts on the window, not on its first control: that one gets its ring with the first Tab. */
  focusWindow?: boolean;
  /** One fixed height in px, capped to the viewport: the window keeps its size and the caller scrolls inside it. */
  height?: number;
  /** Legacy Tailwind max-width class, e.g. "max-w-2xl". Prefer `width`. */
  maxWidth?: string;
  onClose: () => void;
  /** Distance from the top of the viewport in px. Omit to centre vertically. */
  top?: number;
  /** Panel width in px. Shrinks to fit narrow viewports. */
  width?: number;
}) {
  const onCloseRef = useRef(onClose);
  // A layout effect, so the handler changes in the same commit as the buttons it answers: a passive effect can run a
  // moment later, and a press in between is read by the old handler.
  useLayoutEffect(() => {
    onCloseRef.current = onClose;
  });
  useFocusReturn();
  const look = windowProps(top, width, height);

  return (
    <DialogRoot
      onOpenChange={(open) => {
        if (!open) onCloseRef.current();
      }}
      open
    >
      <DialogContent
        aria-describedby={undefined}
        aria-modal="true"
        className={cn(look.className, maxWidth)}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onOpenAutoFocus={
          focusWindow
            ? (event) => {
                event.preventDefault();
                (event.currentTarget as HTMLElement).focus();
              }
            : undefined
        }
        onPointerDownOutside={(event) => event.preventDefault()}
        overlayProps={{ onClick: () => onCloseRef.current() }}
        showCloseButton={false}
        style={look.style}
      >
        {ariaLabel === undefined ? null : <DialogTitle className="sr-only">{ariaLabel}</DialogTitle>}
        {children}
      </DialogContent>
    </DialogRoot>
  );
}
