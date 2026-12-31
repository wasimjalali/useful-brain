"use client";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { cn } from "@/lib/utils";
import { appButton, touchTall } from "@/ui/button";
import { useFocusReturn, windowProps } from "@/ui/dialog";

/**
 * Asks before a step that changes what readers see, on the base AlertDialog: focus starts on Cancel, Escape cancels
 * and a click outside does nothing. Confirm keeps the window open while `busy`; the caller closes it when the step ends.
 * Nothing else can: a step that runs isn't stopped by Cancel, so closing would say it was.
 * Without `confirmLabel` it only explains why the step can't run now, with one Close button.
 */
export function ConfirmDialog({
  title,
  body,
  confirmLabel,
  busy,
  onConfirm,
  onCancel,
}: {
  title: string;
  body: string;
  confirmLabel?: string;
  busy: boolean;
  onConfirm?: () => void;
  onCancel: () => void;
}) {
  useFocusReturn();
  const look = windowProps(160, 440);
  const running = busy && confirmLabel !== undefined;
  return (
    <AlertDialog
      onOpenChange={(open) => {
        if (!open && !running) onCancel();
      }}
      open
    >
      <AlertDialogContent
        aria-modal="true"
        className={cn(look.className, "data-[size=default]:sm:max-w-[calc(100%-2rem)]")}
        onCloseAutoFocus={(event) => event.preventDefault()}
        style={look.style}
      >
        <AlertDialogHeader className="place-items-start gap-2 px-6 pt-5 text-left">
          <AlertDialogTitle className="text-lg leading-6 font-semibold tracking-[-0.01em]">{title}</AlertDialogTitle>
          <AlertDialogDescription className="text-[13px] leading-5 text-wrap text-foreground-3 md:text-wrap">
            {body}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="items-center justify-end gap-2 pt-5 pr-4 pb-4 pl-6">
          <AlertDialogCancel
            className={cn(appButton({ variant: "secondary", size: 36, icon: false }), touchTall)}
            disabled={running}
            variant="soft"
          >
            {confirmLabel ? "Cancel" : "Close"}
          </AlertDialogCancel>
          {confirmLabel ? (
            <AlertDialogAction
              className={cn(appButton({ variant: "primary", size: 36, icon: false }), touchTall)}
              disabled={busy}
              onClick={(event) => {
                // The action closes the window by default; it stays open until the step ends.
                event.preventDefault();
                onConfirm?.();
              }}
            >
              {confirmLabel}
            </AlertDialogAction>
          ) : null}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
