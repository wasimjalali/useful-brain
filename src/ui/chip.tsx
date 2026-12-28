import type { ComponentProps } from "react";

import { Toggle } from "@/components/ui/toggle";
import { cn } from "@/lib/utils";

// The chip look on the base Toggle and ToggleGroupItem, for a pick of many in a form: a soft chip that turns ink
// while pressed. The count is secondary text, which keeps at least 5:1 on both the chip's fill and its hover fill, so
// hovering never dims it.
export const CHIP_SHAPE = [
  "group/chip h-7.5 min-w-0 gap-1.5 rounded-sm py-0 text-sm font-normal hover:text-foreground",
  "transition-[background-color,color,scale] duration-(--app-dur-tone) ease-out not-disabled:active:scale-(--app-press)",
  "disabled:pointer-events-auto disabled:cursor-not-allowed disabled:text-muted-foreground disabled:opacity-100",
].join(" ");
export const CHIP = [
  CHIP_SHAPE,
  "bg-fill px-2.5 text-foreground enabled:data-[state=off]:hover:bg-fill-hover",
  "data-[state=on]:bg-primary data-[state=on]:text-primary-foreground data-[state=on]:shadow-none",
].join(" ");

export function ChipCount({ count, onInk = false }: { count?: number; /** The chip turns ink while pressed. */ onInk?: boolean }) {
  return count === undefined ? null : (
    <span
      className={cn(
        "text-foreground-3 group-disabled/chip:text-muted-foreground group-data-[state=on]/chip:font-normal",
        onInk && "group-data-[state=on]/chip:text-primary-foreground",
      )}
    >
      {count}
    </span>
  );
}

type FilterChipProps = Omit<ComponentProps<"button">, "className"> & {
  pressed?: boolean;
  count?: number;
};

/**
 * One chip on the base Toggle, for a pick of many. It has its own file so a chat can show chips without loading the
 * menus of filter-chip.tsx. The caller owns the state through `pressed` and `onClick`.
 */
export function FilterChip({ pressed = false, count, type = "button", children, ...props }: FilterChipProps) {
  return (
    <Toggle className={CHIP} pressed={pressed} type={type} {...props}>
      {children}
      <ChipCount count={count} onInk />
    </Toggle>
  );
}
