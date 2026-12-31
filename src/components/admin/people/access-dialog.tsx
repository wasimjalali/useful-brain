"use client";

import { useState } from "react";

import { ProblemAlert } from "@/components/auth/problem-alert";
import { XIcon } from "@/components/icons";
import { DialogClose, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FieldLegend, FieldSet } from "@/components/ui/field";
import { departmentLabel } from "@/lib/labels";
import { ACCESS_DEPARTMENTS, ACCESS_ROLES, READ_ROLE_NAMES, type SetAccessRequest } from "@/lib/contracts/people";
import { Button, IconButton } from "@/ui/button";
import { Dialog } from "@/ui/dialog";
import { FilterChipGroup } from "@/ui/filter-chip";

const DEPARTMENTS = ACCESS_DEPARTMENTS.map((id) => ({ id, label: departmentLabel(id) }));
const ROLES = ACCESS_ROLES.map((id) => ({ id, label: READ_ROLE_NAMES[id] }));

function toggle(list: string[], id: string): string[] {
  return list.includes(id) ? list.filter((item) => item !== id) : [...list, id];
}

/**
 * Edit access: which departments and read roles a person holds. Admin isn't here: it grants no read rights and is
 * changed with the row's role. Saving replaces both lists; it applies on their next request.
 */
export function AccessDialog({
  name,
  initial,
  busy,
  error,
  onSave,
  onClose,
}: {
  name: string;
  initial: SetAccessRequest;
  busy: boolean;
  error?: string;
  onSave: (access: SetAccessRequest) => void;
  onClose: () => void;
}) {
  const [departments, setDepartments] = useState<string[]>(initial.departments);
  const [roles, setRoles] = useState<string[]>(initial.roles);
  const labelsOf = (options: Array<{ id: string; label: string }>, ids: string[]) =>
    options.filter((option) => ids.includes(option.id)).map((option) => option.label);
  const idOf = (options: Array<{ id: string; label: string }>, label: string) =>
    options.find((option) => option.label === label)?.id ?? label;

  return (
    <Dialog onClose={onClose} top={96} width={520}>
      <DialogHeader className="h-14 flex-row items-center gap-0 pr-3 pl-6 text-left">
        <DialogTitle className="flex-1 truncate text-lg leading-6 font-semibold tracking-[-0.01em]">
          Edit access for {name}
        </DialogTitle>
        <DialogClose asChild>
          <IconButton aria-label="Close">
            <XIcon className="size-4" />
          </IconButton>
        </DialogClose>
      </DialogHeader>
      <form
        className="flex flex-col gap-5 px-6 pb-5"
        onSubmit={(event) => {
          event.preventDefault();
          onSave({ roles, departments });
        }}
      >
        {error ? <ProblemAlert>{error}</ProblemAlert> : null}
        <FieldSet className="gap-2.5">
          <FieldLegend className="mb-2.5 font-medium data-[variant=label]:text-[13px]" variant="label">
            Departments
          </FieldLegend>
          <FilterChipGroup
            disabled={busy}
            label="Departments"
            onToggle={(label) => setDepartments((list) => toggle(list, idOf(DEPARTMENTS, label)))}
            options={DEPARTMENTS.map((option) => option.label)}
            value={labelsOf(DEPARTMENTS, departments)}
          />
        </FieldSet>
        <FieldSet className="gap-2.5">
          <FieldLegend className="mb-2.5 font-medium data-[variant=label]:text-[13px]" variant="label">
            Roles
          </FieldLegend>
          <FilterChipGroup
            disabled={busy}
            label="Roles"
            onToggle={(label) => setRoles((list) => toggle(list, idOf(ROLES, label)))}
            options={ROLES.map((option) => option.label)}
            value={labelsOf(ROLES, roles)}
          />
        </FieldSet>
        <p className="text-xs leading-4 text-muted-foreground">Changes apply on their next request.</p>
        <DialogFooter className="pt-1">
          <DialogClose asChild>
            <Button size={36} variant="secondary">
              Cancel
            </Button>
          </DialogClose>
          <Button disabled={busy} size={36} type="submit" variant="primary">
            Save access
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}
