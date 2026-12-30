import type { ReactNode } from "react";

import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from "@/components/ui/item";
import { cn } from "@/lib/utils";

/** A titled list of setting rows, edged like a card, with an optional note under it. */
export function SettingsGroup({ label, footer, children }: { label?: string; footer?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      {label ? <p className="text-xs leading-4 font-medium text-muted-foreground">{label}</p> : null}
      {/* The base group spaces small rows apart with a `has-[...]` rule that outranks a plain gap-0, so it's reset under the same variant. */}
      <ItemGroup className="gap-0 overflow-hidden rounded-lg shadow-edge has-data-[size=sm]:gap-0">{children}</ItemGroup>
      {footer ? <p className="text-xs leading-4 text-muted-foreground">{footer}</p> : null}
    </div>
  );
}

/** One setting on the base Item: its title and a one-line description on the left, its control or value on the right. */
export function SettingsRow({
  title,
  description,
  media,
  wrap = false,
  stack = false,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  media?: ReactNode;
  /** Shows a long title or description in full instead of cutting it at one line. */
  wrap?: boolean;
  /** Puts the control under the text where there's no room beside it, as on a phone. */
  stack?: boolean;
  children?: ReactNode;
}) {
  // Beside a logo, a control that moves under the text lines up with the text, not with the logo.
  const beside = media !== undefined;
  const body = (
    <>
      <ItemContent className={cn("min-w-0 gap-0.5", stack ? "basis-32" : "max-md:basis-32")}>
        <ItemTitle
          className={cn(
            "w-auto max-w-full text-[13px] leading-5 font-medium text-foreground",
            wrap && "line-clamp-none wrap-anywhere",
          )}
        >
          {title}
        </ItemTitle>
        {description ? (
          <ItemDescription
            className={cn(
              "text-xs leading-4 text-muted-foreground",
              wrap ? "line-clamp-none wrap-anywhere" : "line-clamp-1 max-md:line-clamp-none max-md:wrap-anywhere",
            )}
          >
            {description}
          </ItemDescription>
        ) : null}
      </ItemContent>
      {children === undefined ? null : (
        // On a phone a text field takes the row under its title.
        <ItemActions className="min-w-0 shrink-0 justify-end text-right text-[13px] text-foreground max-md:has-[input]:w-full">
          {children}
        </ItemActions>
      )}
    </>
  );
  return (
    <Item
      className={cn(
        "gap-4 rounded-none border-0 px-4 py-3 [&+&]:border-t [&+&]:border-border",
        stack && !beside ? "flex-wrap gap-y-2" : "flex-nowrap",
        !stack && !beside && "max-md:flex-wrap max-md:gap-y-2",
      )}
      role="listitem"
      size="sm"
    >
      {media ? <ItemMedia>{media}</ItemMedia> : null}
      {beside ? (
        <div className={cn("flex min-w-0 flex-1 items-center gap-x-4 gap-y-2", stack ? "flex-wrap" : "max-md:flex-wrap")}>
          {body}
        </div>
      ) : body}
    </Item>
  );
}

const SKELETON_WIDTHS = ["w-28", "w-36", "w-24", "w-32"];

/** Still placeholder rows the size of real ones (a title and a description line), for a section still loading. */
export function SettingsRowsSkeleton({ rows, label = false }: { rows: number; label?: boolean }) {
  return (
    <div aria-hidden="true" className="flex flex-col gap-2" data-settings-skeleton="">
      {label ? (
        <span className="flex h-4 items-center">
          <span className="h-2 w-20 rounded-sm bg-fill" />
        </span>
      ) : null}
      <div className="flex flex-col overflow-hidden rounded-lg shadow-edge">
        {Array.from({ length: rows }, (_, index) => (
          <div className="flex items-center gap-4 px-4 py-3 [&+&]:border-t [&+&]:border-border" key={index}>
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="flex h-5 items-center">
                <span className={`h-2.5 rounded-sm bg-fill ${SKELETON_WIDTHS[index % SKELETON_WIDTHS.length]}`} />
              </span>
              <span className="flex h-4 items-center">
                <span className="h-2 w-48 rounded-sm bg-fill" />
              </span>
            </div>
            <span className="h-2.5 w-16 rounded-sm bg-fill" />
          </div>
        ))}
      </div>
    </div>
  );
}
