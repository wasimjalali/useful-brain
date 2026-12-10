import type { ComponentProps } from "react";

import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";

/**
 * A scrolling region on the base ScrollArea. The scrollbar is a thin knob that shows while the region scrolls or is
 * hovered and fades after a short idle (Radix's "hover" type), and takes no width from the content. globals.css
 * draws the knob and keeps Radix's content wrapper a plain block, so the content lays out as in a plain scroller.
 */
export function ScrollPane({ className, ...props }: ComponentProps<typeof ScrollArea>) {
  return <ScrollArea className={cn("app-scroll-pane min-h-0", className)} scrollHideDelay={700} type="hover" {...props} />;
}
