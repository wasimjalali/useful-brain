"use client";

import { CompanyName } from "@/components/shell/workspace-branding";
import { FieldLegend, FieldSet } from "@/components/ui/field";
import { UPLOAD_DEPARTMENTS, UPLOAD_ROLES, type UploadScope } from "@/lib/contracts/admin-manage-view";
import { FilterChipGroup } from "@/ui/filter-chip";
import { Segmented } from "@/ui/segmented";

const SCOPES = [
  { value: "everyone", label: "Everyone" },
  { value: "departments", label: "Departments" },
  { value: "roles", label: "Roles" },
];

/** The picked scope and its chips. Incomplete while a scope has no chip picked (`readersFor` is then null). */
export type ReadersChoice = { scope: UploadScope; groups: string[] };

/** Who can read a document: everyone, or picked departments or roles. */
export function ReadersField({
  value,
  onChange,
  peopleCount,
  disabled = false,
}: {
  value: ReadersChoice;
  onChange: (value: ReadersChoice) => void;
  /** People who can sign in, or null when unknown: the label then names no number. */
  peopleCount: number | null;
  disabled?: boolean;
}) {
  const { scope, groups } = value;
  return (
    <FieldSet className="gap-2.5">
      <FieldLegend className="mb-2.5 font-medium data-[variant=label]:text-[13px]" variant="label">
        Who can read it
      </FieldLegend>
      <div className="w-max">
        <Segmented
          label="Who can read it"
          onChange={(next) => onChange({ scope: next as UploadScope, groups: [] })}
          options={SCOPES}
          value={scope}
        />
      </div>
      {scope === "everyone" ? (
        <span className="text-xs leading-4 text-muted-foreground">
          {peopleCount === null ? "Everyone" : `All ${peopleCount} people`} at <CompanyName />.
        </span>
      ) : (
        <FilterChipGroup
          disabled={disabled}
          label={scope === "roles" ? "Roles" : "Departments"}
          onToggle={(group) =>
            onChange({ scope, groups: groups.includes(group) ? groups.filter((item) => item !== group) : [...groups, group] })
          }
          options={scope === "roles" ? UPLOAD_ROLES : UPLOAD_DEPARTMENTS}
          value={groups}
        />
      )}
    </FieldSet>
  );
}
