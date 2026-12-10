import type { ComponentProps } from "react";

import { Toggle } from "@/components/ui/toggle";

type FilterChipProps = Omit<ComponentProps<"button">, "className"> & {
  pressed?: boolean;
  count?: number;
};

/**
 * A filter on the base Toggle: a soft chip that turns ink while pressed. The caller owns the state through `pressed`
 * and `onClick`. The count steps up a shade on hover so it keeps its contrast on the darker fill.
 */
export function FilterChip({ pressed = false, count, type = "button", children, ...props }: FilterChipProps) {
  return (
    <Toggle
      className={[
        "group/chip h-7.5 min-w-0 gap-1.5 rounded-sm bg-fill px-2.5 text-sm font-normal text-foreground hover:text-foreground",
        "transition-[background-color,color] duration-(--app-dur-tone) ease-out",
        "enabled:data-[state=off]:hover:bg-fill-hover",
        "data-[state=on]:bg-primary data-[state=on]:text-primary-foreground data-[state=on]:shadow-none",
        "disabled:pointer-events-auto disabled:cursor-not-allowed disabled:text-muted-foreground disabled:opacity-100",
      ].join(" ")}
      pressed={pressed}
      type={type}
      {...props}
    >
      {children}
      {count === undefined ? null : (
        <span className="text-muted-foreground group-enabled/chip:group-data-[state=off]/chip:group-hover/chip:text-foreground-3 group-data-[state=on]/chip:font-normal group-data-[state=on]/chip:text-primary-foreground">
          {count}
        </span>
      )}
    </Toggle>
  );
}
