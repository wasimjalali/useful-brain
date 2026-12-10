import type { ReactNode } from "react";

import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from "@/components/ui/item";

/** A titled list of setting rows, edged like a card. */
export function SettingsGroup({ label, children }: { label?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      {label ? <p className="text-xs leading-4 font-medium text-muted-foreground">{label}</p> : null}
      <ItemGroup className="gap-0 overflow-hidden rounded-lg shadow-edge">{children}</ItemGroup>
    </div>
  );
}

/** One setting on the base Item: its title and a one-line description on the left, its control or value on the right. */
export function SettingsRow({
  title,
  description,
  media,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  media?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <Item
      className="flex-nowrap gap-4 rounded-none border-0 px-4 py-3 [&+&]:border-t [&+&]:border-border"
      role="listitem"
      size="sm"
    >
      {media ? <ItemMedia>{media}</ItemMedia> : null}
      <ItemContent className="min-w-0 gap-0.5">
        <ItemTitle className="w-auto max-w-full text-[13px] leading-5 font-medium text-foreground">{title}</ItemTitle>
        {description ? (
          <ItemDescription className="line-clamp-1 text-xs leading-4 text-muted-foreground">{description}</ItemDescription>
        ) : null}
      </ItemContent>
      {children === undefined ? null : (
        <ItemActions className="min-w-0 shrink-0 justify-end text-right text-[13px] text-foreground">{children}</ItemActions>
      )}
    </Item>
  );
}
