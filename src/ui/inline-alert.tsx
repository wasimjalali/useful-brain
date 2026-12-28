import type { ReactNode } from "react";

import { CircleAlertIcon } from "@/components/icons";
import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { appButton } from "./button";

/**
 * A one-line problem on the base Alert (destructive): the icon, the message and an optional action in one row on the
 * danger tint. The action is the app's 32px secondary button, raised on the picked surface so it reads on the tint.
 */
export function InlineAlert({
  children,
  action,
}: {
  children: ReactNode;
  action?: { label: string; onClick: () => void; disabled?: boolean };
}) {
  return (
    <Alert
      className={cn(
        "flex items-center gap-3 rounded-card border-0 py-2 pr-2 pl-3.5 text-sm leading-5 text-foreground",
        "has-[>svg]:gap-x-3 has-data-[slot=alert-action]:pr-2 *:[svg]:translate-y-0 *:[svg]:text-destructive",
        "*:data-[slot=alert-description]:text-foreground",
      )}
      variant="destructive"
    >
      <CircleAlertIcon className="size-4 shrink-0" />
      <AlertDescription className="flex-1 text-sm text-wrap md:text-wrap">{children}</AlertDescription>
      {action ? (
        <AlertAction className="static shrink-0">
          <Button
            className={cn(
              appButton({ variant: "secondary", size: 32, icon: false }),
              "bg-fill-picked shadow-picked hover:bg-fill-picked not-disabled:hover:opacity-86 focus-visible:shadow-picked-focus not-disabled:active:bg-fill-picked",
            )}
            disabled={action.disabled}
            onClick={action.onClick}
            type="button"
            variant="soft"
          >
            {action.label}
          </Button>
        </AlertAction>
      ) : null}
    </Alert>
  );
}
