import type { ComponentProps, ReactNode } from "react";

import { CheckIcon, ChevronDownIcon } from "@/components/icons";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Toggle } from "@/components/ui/toggle";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";

// The chip look on the base Toggle and ToggleGroupItem: a soft chip that turns ink while pressed. The count is
// secondary text, which keeps at least 5:1 on both the chip's fill and its hover fill, so hovering never dims it.
const SHAPE = [
  "group/chip h-7.5 min-w-0 gap-1.5 rounded-sm py-0 text-sm font-normal hover:text-foreground",
  "transition-[background-color,color] duration-(--app-dur-tone) ease-out",
  "disabled:pointer-events-auto disabled:cursor-not-allowed disabled:text-muted-foreground disabled:opacity-100",
].join(" ");
const CHIP = [
  SHAPE,
  "bg-fill px-2.5 text-foreground enabled:data-[state=off]:hover:bg-fill-hover",
  "data-[state=on]:bg-primary data-[state=on]:text-primary-foreground data-[state=on]:shadow-none",
].join(" ");
// The quiet look, for filters over a list that matters more than they do: plain text until picked, then a soft fill.
const QUIET = [
  SHAPE,
  "bg-transparent px-2 text-foreground-3 enabled:data-[state=off]:hover:bg-fill",
  "data-[state=on]:bg-fill data-[state=on]:text-foreground data-[state=on]:shadow-edge",
].join(" ");

export type FilterChipLook = "chip" | "quiet";
const LOOK: Record<FilterChipLook, string> = { chip: CHIP, quiet: QUIET };

function Count({ count, look = "chip" }: { count?: number; look?: FilterChipLook }) {
  return count === undefined ? null : (
    <span
      className={cn(
        "text-foreground-3 group-disabled/chip:text-muted-foreground group-data-[state=on]/chip:font-normal",
        look === "chip" && "group-data-[state=on]/chip:text-primary-foreground",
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

/** One chip on the base Toggle, for a pick of many. The caller owns the state through `pressed` and `onClick`. */
export function FilterChip({ pressed = false, count, type = "button", children, ...props }: FilterChipProps) {
  return (
    <Toggle className={CHIP} pressed={pressed} type={type} {...props}>
      {children}
      <Count count={count} />
    </Toggle>
  );
}

export type FilterChipOption<T extends string = string> = {
  value: T;
  label: ReactNode;
  count?: number;
  /** A status dot before the label, when the options are also a chart's legend. */
  dot?: ReactNode;
};

/**
 * One filter from a row of chips, on the base ToggleGroup (single) with the ARIA radio pattern: arrows move to a chip
 * and pick it (a chip picks itself when it takes focus), and a click on the picked chip keeps it. `gap` is the space between chips in spacing steps.
 */
export function FilterChips<T extends string>({
  label,
  options,
  value,
  onChange,
  gap = 1.5,
  look = "chip",
  className,
}: {
  label: string;
  options: FilterChipOption<T>[];
  value: T;
  onChange: (value: T) => void;
  gap?: number;
  look?: FilterChipLook;
  className?: string;
}) {
  return (
    <ToggleGroup
      aria-label={label}
      className={cn("max-w-none flex-wrap overflow-visible rounded-none bg-transparent p-0", className)}
      onValueChange={(next) => {
        // The base group clears its value when the picked chip is clicked again; a filter never empties.
        const picked = options.find((option) => option.value === next);
        if (picked) onChange(picked.value);
      }}
      spacing={gap}
      type="single"
      value={value}
    >
      {options.map((option) => (
        <ToggleGroupItem
          className={LOOK[look]}
          key={option.value}
          // Screen readers announce radios, so arrows must pick, not only move. Tab lands on the picked chip. While the
          // value is one these chips don't hold (FilterChipMenu's), Tab lands on a chip without picking it.
          onFocus={() => {
            if (option.value !== value && options.some((candidate) => candidate.value === value)) onChange(option.value);
          }}
          value={option.value}
        >
          {option.dot}
          {option.label}
          <Count count={option.count} look={look} />
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

/**
 * The rarer options of a FilterChips row, behind one chip that opens a menu of them with their counts. While one of
 * them is picked, the chip names it (its accessible name says what it filters, e.g. "Outcome: Denied") and turns ink;
 * otherwise it reads `label`.
 */
export function FilterChipMenu<T extends string>({
  label,
  kind,
  options,
  value,
  onChange,
  look = "chip",
}: {
  label: string;
  /** What the options filter, for the picked chip's name ("Outcome"). */
  kind: string;
  options: FilterChipOption<T>[];
  value: T;
  onChange: (value: T) => void;
  look?: FilterChipLook;
}) {
  const picked = options.find((option) => option.value === value);
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          aria-label={picked ? `${kind}: ${typeof picked.label === "string" ? picked.label : picked.value}` : label}
          className={cn(
            LOOK[look],
            "ub-ring inline-flex items-center",
            look === "quiet"
              ? picked
                ? "bg-fill text-foreground shadow-edge"
                : "hover:bg-fill"
              : picked
                ? "bg-primary text-primary-foreground"
                : "bg-transparent text-foreground-3 hover:bg-fill-hover",
          )}
          data-picked={picked ? "true" : undefined}
          type="button"
        >
          {picked?.dot}
          {picked ? picked.label : label}
          <ChevronDownIcon aria-hidden="true" className="size-3.5" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" aria-label={label}>
        <DropdownMenuRadioGroup
          // Picking the picked option again changes nothing (as with a chip), so the list isn't reloaded.
          onValueChange={(next) => {
            if (next !== value) onChange(next as T);
          }}
          value={picked ? value : ""}
        >
          {options.map((option) => (
            <DropdownMenuRadioItem key={option.value} value={option.value}>
              {option.dot}
              <span className="flex-1">{option.label}</span>
              {option.count === undefined ? null : (
                <span className="text-xs text-foreground-3">{option.count}</span>
              )}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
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
