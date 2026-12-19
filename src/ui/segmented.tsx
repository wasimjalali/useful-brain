"use client";

import type { ReactNode } from "react";

import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

export type SegmentedOption = {
  value: string;
  label: string;
  icon?: ReactNode;
  count?: number;
  disabled?: boolean;
};

// The segmented look on both base parts: a soft track, the picked option a raised, lighter step. Each option keeps a
// 28px floor and normal weight until picked. The picked focus ring sits outside the raise. Neither the track nor an
// option shrinks or wraps: a label stays on one line however narrow the row.
const TRACK = "shrink-0 gap-0.5 bg-fill p-0.75";
const OPTION =
  "min-h-7 shrink-0 gap-1.5 whitespace-nowrap px-3 py-0 text-sm font-normal text-foreground-3 hover:text-foreground disabled:pointer-events-auto disabled:cursor-not-allowed disabled:text-muted-foreground disabled:opacity-100";

function OptionContent({ option }: { option: SegmentedOption }) {
  return (
    <>
      {option.icon}
      {option.label}
      {option.count === undefined ? null : <span className="text-muted-foreground">{option.count}</span>}
    </>
  );
}

function TabOptions({ label, options, controls }: { label: string; options: SegmentedOption[]; controls: boolean }) {
  return (
    <TabsList aria-label={label} className={`${TRACK} group-data-horizontal/tabs:h-auto`}>
      {options.map((option) => (
        <TabsTrigger
          // A tab with no TabsContent would point at a missing panel, which axe flags.
          {...(controls ? {} : { "aria-controls": undefined })}
          className={`${OPTION} h-auto flex-none border-0 data-active:font-medium group-data-[variant=default]/tabs-list:data-active:shadow-picked group-data-[variant=default]/tabs-list:data-active:focus-visible:shadow-picked-focus`}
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
 * The segmented tab list for a caller that owns the base `Tabs` root and renders a `TabsContent` per option, so each
 * tab controls its panel (`aria-controls`) and each panel is labelled by its tab.
 */
export function SegmentedTabsList({ label, options }: { label: string; options: SegmentedOption[] }) {
  return <TabOptions controls label={label} options={options} />;
}

/**
 * One choice from a few. `radiogroup` mode is the base ToggleGroup (single) with the ARIA radio pattern: arrows move
 * to an option and pick it (an option picks itself when it takes focus), and a click on the picked option keeps it. `tablist` mode is the base Tabs: arrows move and pick. Its callers render
 * their own panel, so the tabs don't point at one; `SegmentedTabsList` is the tab list with real panels.
 */
export function Segmented({
  label,
  mode = "radiogroup",
  options,
  value,
  onChange,
}: {
  label: string;
  mode?: "radiogroup" | "tablist";
  options: SegmentedOption[];
  value: string;
  onChange: (value: string) => void;
}) {
  if (mode === "tablist") {
    return (
      <Tabs className="inline-flex gap-0" onValueChange={onChange} value={value}>
        <TabOptions controls={false} label={label} options={options} />
      </Tabs>
    );
  }
  return (
    <ToggleGroup
      aria-label={label}
      className={`${TRACK} inline-flex max-w-none overflow-visible`}
      onValueChange={(next) => {
        // The base group clears its value when the picked option is clicked again; a radio choice never empties.
        if (next) onChange(next);
      }}
      type="single"
      value={value}
    >
      {options.map((option) => (
        <ToggleGroupItem
          className={`${OPTION} data-[state=on]:font-medium data-[state=on]:shadow-picked data-[state=on]:focus-visible:shadow-picked-focus`}
          disabled={option.disabled}
          key={option.value}
          // Screen readers announce radios, so arrows must pick, not only move. Tab lands on the picked option.
          onFocus={() => {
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
