"use client";

import type { ReactNode } from "react";

import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

export type SegmentedOption = {
  value: string;
  label: string;
  /** What a screen reader says, where the label is cut short. */
  name?: string;
  icon?: ReactNode;
  count?: number;
  disabled?: boolean;
};

// The segmented look on both base parts: a soft track, the picked option a raised, lighter step. Each option keeps a
// 28px floor and normal weight until picked. The picked focus ring sits outside the raise. Neither the track nor an
// option shrinks or wraps: a label stays on one line however narrow the row. In dark, light rises: the track sinks
// to the ground's black and the picked option takes the fill, or it would look pressed in.
const TRACK = "shrink-0 gap-0.5 bg-fill p-0.75 dark:bg-background";
const OPTION =
  "min-h-7 shrink-0 gap-1.5 whitespace-nowrap px-3 py-0 text-sm font-normal text-foreground-3 transition-[background-color,color,box-shadow,scale] duration-(--app-dur-tone) ease-out hover:text-foreground not-disabled:active:scale-(--app-press) disabled:pointer-events-auto disabled:cursor-not-allowed disabled:text-muted-foreground disabled:opacity-100";

function OptionContent({ option }: { option: SegmentedOption }) {
  return (
    <>
      {option.icon}
      {option.label}
      {option.count === undefined ? null : <span className="text-muted-foreground">{option.count}</span>}
    </>
  );
}

function TabOptions({ label, options }: { label: string; options: SegmentedOption[] }) {
  return (
    <TabsList aria-label={label} className={`${TRACK} group-data-horizontal/tabs:h-auto`}>
      {options.map((option) => (
        <TabsTrigger
          // A tab with no TabsContent would point at a missing panel, which axe flags.
          aria-controls={undefined}
          className={`${OPTION} h-auto flex-none border-0 data-active:font-medium dark:data-active:bg-fill group-data-[variant=default]/tabs-list:data-active:shadow-picked group-data-[variant=default]/tabs-list:data-active:focus-visible:shadow-picked-focus`}
          disabled={option.disabled}
          key={option.value}
          value={option.value}
        >
          <OptionContent option={option} />
        </TabsTrigger>
      ))}
    </TabsList>
  );
}

/**
 * One choice from a few. `radiogroup` mode is the base ToggleGroup (single) with the ARIA radio pattern: arrows move
 * to an option and pick it (an option picks itself when it takes focus), and a click on the picked option keeps it. With
 * an empty `value` nothing is picked yet, and tabbing in picks nothing: only an arrow, Space or a click does. With
 * `arrowsOnlyMove` just Space or a click picks, for a choice with consequences nobody should pass through. `fill`
 * shares the row's whole width, and each option is a finger tall on a phone. `tablist` mode is the base Tabs: arrows
 * move and pick. Its callers render their own panel, so the tabs don't point at one.
 */
export function Segmented({
  label,
  mode = "radiogroup",
  arrowsOnlyMove = false,
  fill = false,
  options,
  value,
  onChange,
}: {
  label: string;
  mode?: "radiogroup" | "tablist";
  arrowsOnlyMove?: boolean;
  fill?: boolean;
  options: SegmentedOption[];
  value: string;
  onChange: (value: string) => void;
}) {
  if (mode === "tablist") {
    return (
      <Tabs className="inline-flex gap-0" onValueChange={onChange} value={value}>
        <TabOptions label={label} options={options} />
      </Tabs>
    );
  }
  return (
    <ToggleGroup
      aria-label={label}
      className={`${TRACK} max-w-none overflow-visible ${fill ? "flex w-full" : "inline-flex"}`}
      onValueChange={(next) => {
        // The base group clears its value when the picked option is clicked again; a radio choice never empties.
        if (next) onChange(next);
      }}
      type="single"
      value={value}
    >
      {options.map((option) => (
        <ToggleGroupItem
          aria-label={option.name}
          className={`${OPTION} ${fill ? "flex-1 max-md:min-h-11 max-md:px-1.5" : ""} data-[state=on]:font-medium dark:data-[state=on]:bg-fill data-[state=on]:shadow-picked data-[state=on]:focus-visible:shadow-picked-focus`}
          disabled={option.disabled}
          key={option.value}
          // Screen readers announce radios, so arrows must pick, not only move. Tab lands on the picked option.
          onFocus={(event) => {
            const group = event.currentTarget.closest("[data-slot=toggle-group]");
            // Tab focuses the group itself, which hands the focus on: only a move from another option is an arrow's.
            const tabbedIn = event.relatedTarget === group || !group?.contains(event.relatedTarget);
            if (arrowsOnlyMove || (value === "" && tabbedIn)) return;
            if (option.value !== value) onChange(option.value);
          }}
          value={option.value}
        >
          <OptionContent option={option} />
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
