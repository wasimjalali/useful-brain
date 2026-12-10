"use client";

import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";

import { Dialog as DialogRoot, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

/** The app's window look, shared with /design-check's still sample: a 16px card with the window shadow. */
export const DIALOG_PANEL = "rounded-2xl bg-card text-foreground shadow-window";

/**
 * The app's modal window on the base DialogContent: Radix traps focus, closes on Escape and hides the rest of the
 * page from assistive tech. The panel keeps the app's look (no border, padding or close button of its own; the
 * caller lays out the inside), sits `top` px down or centred, and scrolls inside itself when it's taller than the
 * window. A click on the scrim, not a pointer-down, closes it, as before.
 */
export function Dialog({
  ariaLabel,
  children,
  maxWidth,
  onClose,
  top,
  width,
}: {
  ariaLabel: string;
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

  // Radix restores focus on close a tick late; the caller unmounts this window to close it, so restore it at once.
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    return () => previous?.focus?.();
  }, []);

  const style: CSSProperties = {
    ...(width ? { width } : null),
    ...(top === undefined ? null : { top, maxHeight: `calc(100dvh - ${top + 16}px)` }),
  };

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
        className={cn(
          DIALOG_PANEL,
          "block max-h-[calc(100dvh-2rem)] max-w-[calc(100%-2rem)] gap-0 overflow-y-auto border-0 p-0 sm:max-w-[calc(100%-2rem)]",
          "focus-visible:shadow-window data-[state=open]:animate-[dialog-in_260ms_var(--ease-out)_both]",
          top === undefined ? null : "translate-y-0",
          maxWidth,
        )}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onPointerDownOutside={(event) => event.preventDefault()}
        overlayProps={{ onClick: () => onCloseRef.current() }}
        showCloseButton={false}
        style={style}
      >
        <DialogTitle className="sr-only">{ariaLabel}</DialogTitle>
        {children}
      </DialogContent>
    </DialogRoot>
  );
}
