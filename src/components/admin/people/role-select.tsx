"use client";

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const ROLES = ["Admin", "Member"] as const;

/** A person's Admin or Member choice in a table row, on the base Radix select at the compact size. */
export function RoleSelect({
  name,
  value,
  disabled = false,
  onChange,
}: {
  name: string;
  value: "Admin" | "Member";
  disabled?: boolean;
  onChange: (role: "Admin" | "Member") => void;
}) {
  return (
    <Select
      disabled={disabled}
      onValueChange={(next) => {
        if (next !== value) onChange(next as "Admin" | "Member");
      }}
      value={value}
    >
      <SelectTrigger aria-label={`Role for ${name}`} className="w-[104px] text-[13px]" size="sm">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {ROLES.map((role) => (
          <SelectItem key={role} value={role}>
            {role}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
