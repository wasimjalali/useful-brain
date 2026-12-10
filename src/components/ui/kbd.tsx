import * as React from "react"
import { cn } from "@/lib/utils"

// From shadcn/ui radix-nova (ui.shadcn.com/r/styles/radix-nova/kbd.json), fetched 2026-12-10. Restyled for ui-base.
// A key cap: a soft fill with a hairline border. Inside a tooltip (bg-primary) it turns to a see-through step of the
// tooltip's own text color, so it reads in both themes.
function Kbd({ className, ...props }: React.ComponentProps<"kbd">) {
  return (
    <kbd
      data-slot="kbd"
      className={cn(
        "pointer-events-none inline-flex h-5 w-fit min-w-5 items-center justify-center gap-1 rounded-xs border border-border bg-fill px-1 font-sans text-xs font-medium text-foreground-3 select-none in-data-[slot=tooltip-content]:border-transparent in-data-[slot=tooltip-content]:bg-primary-foreground/20 in-data-[slot=tooltip-content]:text-primary-foreground [&_svg:not([class*='size-'])]:size-3",
        className
      )}
      {...props}
    />
  )
}

function KbdGroup({ className, ...props }: React.ComponentProps<"kbd">) {
  return (
    <kbd
      data-slot="kbd-group"
      className={cn("inline-flex items-center gap-1", className)}
      {...props}
    />
  )
}

export { Kbd, KbdGroup }
