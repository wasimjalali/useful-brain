import type { ComponentProps } from "react";

import { CheckIcon } from "@/components/icons";
import { Toggle } from "@/components/ui/toggle";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";

const CHIP = [
  "group/chip h-7.5 min-w-0 gap-1.5 rounded-sm bg-fill px-2.5 text-sm font-normal text-foreground hover:text-foreground",
  "transition-[background-color,color] duration-(--app-dur-tone) ease-out",
  "enabled:data-[state=off]:hover:bg-fill-hover",
  "data-[state=on]:bg-primary data-[state=on]:text-primary-foreground data-[state=on]:shadow-none",
  "disabled:pointer-events-auto disabled:cursor-not-allowed disabled:text-muted-foreground disabled:opacity-100",
].join(" ");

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
      className={CHIP}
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

/**
 * A set of chips to pick any number from, on the base ToggleGroup (multiple): Tab enters the set once, arrows move
 * between chips and Space or Enter presses one. A pressed chip shows a check. `onToggle` reports the chip that changed.
 */
export function FilterChipGroup({
  label,
  options,
  value,
  onToggle,
  disabled = false,
}: {
  label: string;
  options: readonly string[];
  value: readonly string[];
  onToggle: (option: string) => void;
  disabled?: boolean;
}) {
  return (
    <ToggleGroup
      aria-label={label}
      className="flex-wrap gap-1.5 overflow-visible rounded-none bg-transparent p-0 font-normal"
      disabled={disabled}
      onValueChange={(next) => {
        const changed = options.find((option) => next.includes(option) !== value.includes(option));
        if (changed !== undefined) onToggle(changed);
      }}
      type="multiple"
      value={[...value]}
    >
      {options.map((option) => (
        // The base item clears its hover fill; the chip keeps its own fills, hovered or not.
        <ToggleGroupItem className={cn(CHIP, "py-0 hover:bg-fill data-[state=on]:hover:bg-primary")} key={option} value={option}>
          {value.includes(option) ? <CheckIcon className="size-[13px]" strokeWidth={2} /> : null}
          {option}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
