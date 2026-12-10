import type { ReactNode } from "react";

import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { cn } from "@/lib/utils";

/**
 * The app's one empty-state look on the base Empty: an icon on a soft tile, a title, an optional line of description
 * and optional actions, centred. `compact` drops the tile and the padding, for a list inside a window that pads it already.
 * `live` announces the title when it changes (a search that comes back empty).
 */
export function EmptyState({
  icon,
  title,
  description,
  children,
  compact = false,
  live = false,
}: {
  icon?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  /** Actions, in a row. */
  children?: ReactNode;
  compact?: boolean;
  live?: boolean;
}) {
  return (
    <Empty className={cn("flex-none gap-4 rounded-none", compact ? "p-0" : "px-6 py-16")}>
      <EmptyHeader className="max-w-md gap-1">
        {icon && !compact ? (
          <EmptyMedia className="mb-2" variant="icon">
            {icon}
          </EmptyMedia>
        ) : null}
        <EmptyTitle
          className="text-[15px] leading-5 font-medium text-foreground"
          role={live ? "status" : undefined}
        >
          {title}
        </EmptyTitle>
        {description ? (
          <EmptyDescription className="text-[13px] leading-5 text-foreground-3">{description}</EmptyDescription>
        ) : null}
      </EmptyHeader>
      {children ? <EmptyContent className="max-w-md flex-row flex-wrap justify-center gap-2">{children}</EmptyContent> : null}
    </Empty>
  );
}
