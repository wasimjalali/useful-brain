"use client";

import {
  Select as SelectRoot,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export type SelectOption = {
  label: string;
  value: string;
};

/**
 * A single-choice field on the base's Radix select: arrows move, Enter or Space picks, Escape closes the list without
 * closing a window it sits in. Sized like the app's other fields (40px, full width).
 */
export function Select({
  disabled = false,
  id,
  onChange,
  options,
  value,
}: {
  disabled?: boolean;
  id?: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  value: string;
}) {
  return (
    <SelectRoot disabled={disabled} onValueChange={onChange} value={value}>
      <SelectTrigger className="h-10 w-full rounded-xl border-border-strong text-foreground" id={id}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </SelectRoot>
  );
}
