"use client";

import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";

import { Dialog as DialogRoot, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

/** The app's window look, shared with /design-check's still sample: a 16px card with the window shadow. */
export const DIALOG_PANEL = "rounded-2xl bg-card text-foreground shadow-window";

/**
 * The classes and placement every app window puts over a base content part (DialogContent or AlertDialogContent): no
 * border, padding or close button of its own, `top` px down or centred, scrolling inside itself when it's taller than
 * the window.
 */
export function windowProps(top?: number, width?: number): { className: string; style: CSSProperties } {
  return {
    className: cn(
      DIALOG_PANEL,
      "block max-h-[calc(100dvh-2rem)] max-w-[calc(100%-2rem)] gap-0 overflow-y-auto border-0 p-0 sm:max-w-[calc(100%-2rem)]",
      "focus-visible:shadow-window data-[state=open]:animate-[dialog-in_260ms_var(--ease-out)_both]",
      top === undefined ? null : "translate-y-0",
    ),
    style: {
      ...(width ? { width } : null),
      ...(top === undefined ? null : { top, maxHeight: `calc(100dvh - ${top + 16}px)` }),
    },
  };
}

/** Radix restores focus on close a tick late; callers unmount a window to close it, so this restores it at once. */
export function useFocusReturn() {
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    return () => previous?.focus?.();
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
  maxWidth,
  onClose,
  top,
  width,
}: {
  /** The window's name when it shows no DialogTitle of its own. */
  ariaLabel?: string;
  children: ReactNode;
  /** Legacy Tailwind max-width class, e.g. "max-w-2xl". Prefer `width`. */
  maxWidth?: string;
  onClose: () => void;
  /** Distance from the top of the viewport in px. Omit to centre vertically. */
  top?: number;
  /** Panel width in px. Shrinks to fit narrow viewports. */
  width?: number;
}) {
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });
  useFocusReturn();
  const look = windowProps(top, width);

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
