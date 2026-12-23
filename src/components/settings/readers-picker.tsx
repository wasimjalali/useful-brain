"use client";

import { CheckIcon } from "@/components/icons";
import { readersFor, UPLOAD_DEPARTMENTS, UPLOAD_ROLES, type UploadScope } from "@/lib/contracts/admin-manage-view";
import type { UploadReaders } from "@/lib/contracts/sources";
import { FilterChip } from "@/ui/chip";
import { Segmented } from "@/ui/segmented";

/** What the picker asks. A step that shows the picker takes it as its own title. */
export const READERS_TITLE = "Who can read these";

const SCOPES = [
  { value: "everyone", label: "Everyone" },
  { value: "departments", label: "Departments" },
  { value: "roles", label: "Roles" },
];

/** What's picked so far. A null scope is a form where nobody has chosen yet. */
export type ReadersChoice = { scope: UploadScope | null; groups: string[] };

/** The readers to send, or null while the choice is incomplete. */
export function chosenReaders({ scope, groups }: ReadersChoice): UploadReaders | null {
  return scope === null ? null : readersFor(scope, groups);
}

/** Who can read a connector's files: everyone, or some departments or roles. */
export function ReadersPicker({
  value,
  onChange,
  note,
  hideTitle = false,
}: {
  value: ReadersChoice;
  onChange: (value: ReadersChoice) => void;
  note: string;
  hideTitle?: boolean;
}) {
  const { scope, groups } = value;
  const choices = scope === "roles" ? UPLOAD_ROLES : UPLOAD_DEPARTMENTS;
  return (
    <div className="flex flex-col gap-2.5">
      {hideTitle ? null : <span className="text-xs leading-4 font-medium text-muted-foreground">{READERS_TITLE}</span>}
      <div className="w-max">
        <Segmented
          label={READERS_TITLE}
          onChange={(next) => onChange({ scope: next as UploadScope, groups: [] })}
          options={SCOPES}
          value={scope ?? ""}
        />
      </div>
      {scope === "departments" || scope === "roles" ? (
        <div className="flex flex-wrap gap-1.5">
          {choices.map((group) => {
            const on = groups.includes(group);
            return (
              <FilterChip
                key={group}
                onClick={() => onChange({ scope, groups: on ? groups.filter((g) => g !== group) : [...groups, group] })}
                pressed={on}
              >
                {on ? <CheckIcon className="size-3.5" strokeWidth={2} /> : null}
                {group}
              </FilterChip>
            );
          })}
        </div>
      ) : null}
      <p className="text-xs leading-4 text-muted-foreground">{note}</p>
    </div>
  );
}
