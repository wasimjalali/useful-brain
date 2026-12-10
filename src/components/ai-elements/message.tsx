"use client";

// From AI Elements (github.com/vercel/ai-elements), packages/elements/src/message.tsx at ai-elements@1.9.1
// (commit ca8be600bfd01b3131f9bf6134b51602a71f4374). Copyright 2023 Vercel, Inc. Apache-2.0: see LICENSE beside
// this file. Restyled for ui-base per decision 0004: cn from @/lib/utils, ui-base's Button.
// Kept: MessageActions and MessageAction. The turn itself is ui-base's Message and Bubble. Left out (the app has
// none): Message and MessageContent (ui-base's own), branches, the toolbar and MessageResponse, and with them the
// `ai`, `streamdown` and lucide imports. Changes from upstream:
// - MessageAction has no tooltip: the app's icon buttons have none, so `label` alone names the button.

import type { ComponentProps } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export type MessageActionsProps = ComponentProps<"div">;

export const MessageActions = ({ className, children, ...props }: MessageActionsProps) => (
  <div className={cn("flex items-center gap-1", className)} {...props}>
    {children}
  </div>
);

export type MessageActionProps = ComponentProps<typeof Button> & {
  label: string;
};

export const MessageAction = ({ children, label, variant = "ghost", size = "icon-sm", ...props }: MessageActionProps) => (
  <Button size={size} type="button" variant={variant} {...props}>
    {children}
    <span className="sr-only">{label}</span>
  </Button>
);
