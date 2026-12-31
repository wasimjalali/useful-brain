"use client";

import type { Ref } from "react";

import {
  Select as SelectRoot,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { touchTall } from "@/ui/button";

export type SelectOption = {
  label: string;
  value: string;
};

/**
 * A single-choice field on the base's Radix select: arrows move, Enter or Space picks, Escape closes the list without
 * closing a window it sits in. Sized like the app's other fields (40px, full width), and at least 44px for a finger.
 */
export function Select({
  disabled = false,
  id,
  onChange,
  options,
  ref,
  value,
}: {
  disabled?: boolean;
  id?: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  /** The field's button, for a caller that gives it back the focus. */
  ref?: Ref<HTMLButtonElement>;
  value: string;
}) {
  return (
    <SelectRoot disabled={disabled} onValueChange={onChange} value={value}>
      <SelectTrigger
        className={cn("h-10 w-full rounded-xl border-border-strong text-foreground", touchTall)}
        id={id}
        ref={ref}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem className="max-md:min-h-11 pointer-coarse:min-h-11" key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </SelectRoot>
  );
}
