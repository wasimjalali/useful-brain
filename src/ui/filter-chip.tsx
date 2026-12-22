import type { ReactNode } from "react";

import { CheckIcon, ChevronDownIcon } from "@/components/icons";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";
import { CHIP, CHIP_SHAPE, ChipCount } from "@/ui/chip";

// The quiet look, for filters over a list that matters more than they do: plain text until picked, then a soft fill.
const QUIET = [
  CHIP_SHAPE,
  "bg-transparent px-2 text-foreground-3 enabled:data-[state=off]:hover:bg-fill",
  "data-[state=on]:bg-fill data-[state=on]:text-foreground data-[state=on]:shadow-edge",
].join(" ");

export type FilterChipOption<T extends string = string> = {
  value: T;
  label: ReactNode;
  count?: number;
  /** A status dot before the label, when the options are also a chart's legend. */
  dot?: ReactNode;
};

/**
 * One filter from a row of chips, on the base ToggleGroup (single) with the ARIA radio pattern: arrows move to a chip
 * and pick it (a chip picks itself when it takes focus), and a click on the picked chip keeps it.
 */
export function FilterChips<T extends string>({
  label,
  options,
  value,
  onChange,
  className,
}: {
  label: string;
  options: FilterChipOption<T>[];
  value: T;
  onChange: (value: T) => void;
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
      spacing={0.5}
      type="single"
      value={value}
    >
      {options.map((option) => (
        <ToggleGroupItem
          className={QUIET}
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
          <ChipCount count={option.count} />
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

/**
 * The rarer options of a FilterChips row, behind one chip that opens a menu of them with their counts. While one of
 * them is picked, the chip names it (its accessible name says what it filters, e.g. "Outcome: Denied") and takes the picked fill;
 * otherwise it reads `label`.
 */
export function FilterChipMenu<T extends string>({
  label,
  kind,
  options,
  value,
  onChange,
}: {
  label: string;
  /** What the options filter, for the picked chip's name ("Outcome"). */
  kind: string;
  options: FilterChipOption<T>[];
  value: T;
  onChange: (value: T) => void;
}) {
  const picked = options.find((option) => option.value === value);
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          aria-label={picked ? `${kind}: ${typeof picked.label === "string" ? picked.label : picked.value}` : label}
          className={cn(
            QUIET,
            "ub-ring inline-flex items-center",
            picked ? "bg-fill text-foreground shadow-edge" : "hover:bg-fill",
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
