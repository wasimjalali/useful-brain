"use client";

import { useState } from "react";

import { LayersIcon, XIcon } from "@/components/icons";
import { CompanyName } from "@/components/shell/workspace-branding";
import { DialogClose, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FieldLegend, FieldSet } from "@/components/ui/field";
import {
  groupsFor,
  readersFor,
  UPLOAD_DEPARTMENTS,
  UPLOAD_ROLES,
  type UploadScope,
} from "@/lib/contracts/admin-manage-view";
import type { DocumentDates } from "@/lib/contracts/library";
import type { UploadReaders } from "@/lib/contracts/sources";
import { sameDates } from "@/lib/document-dates";
import { Button, IconButton } from "@/ui/button";
import { Dialog } from "@/ui/dialog";
import { FilterChipGroup } from "@/ui/filter-chip";
import { InlineAlert } from "@/ui/inline-alert";
import { Segmented } from "@/ui/segmented";

import { DateFields } from "./date-fields";

const SCOPES = [
  { value: "everyone", label: "Everyone" },
  { value: "departments", label: "Departments" },
  { value: "roles", label: "Roles" },
];

function sameReaders(left: UploadReaders, right: UploadReaders | null): boolean {
  if (!right || left.kind !== right.kind) return false;
  if (left.kind === "everyone" || right.kind === "everyone") return true;
  return [...left.names].sort().join() === [...right.names].sort().join();
}

/**
 * Edit who can read one document and its dates. The change goes into the draft like an upload: readers see nothing
 * new until the draft passes its checks and is promoted.
 */
export function ReadersDialog({
  title,
  initial,
  initialDates,
  peopleCount,
  busy,
  error,
  onSave,
  onClose,
}: {
  title: string;
  initial: UploadReaders;
  initialDates: DocumentDates;
  /** People who can sign in, or null when unknown: the label then names no number. */
  peopleCount: number | null;
  busy: boolean;
  /** Why the last save was refused, shown here because the page behind is covered. */
  error: string | null;
  /** `dates` only when they changed: without them the document keeps its own. */
  onSave: (readers: UploadReaders, dates?: DocumentDates) => void;
  onClose: () => void;
}) {
  const start = groupsFor(initial);
  const [scope, setScope] = useState<UploadScope>(start.scope);
  const [groups, setGroups] = useState<string[]>(start.groups);
  const [dates, setDates] = useState(initialDates);
  const readers = readersFor(scope, groups);
  const datesChanged = !sameDates(initialDates, dates);
  const canSave = readers !== null && (datesChanged || !sameReaders(initial, readers)) && !busy;
  const options = scope === "roles" ? UPLOAD_ROLES : UPLOAD_DEPARTMENTS;

  return (
    <Dialog onClose={onClose} top={96} width={520}>
      <DialogHeader className="h-14 flex-row items-center gap-0 pr-3 pl-6 text-left">
        <DialogTitle className="flex-1 truncate text-lg leading-6 font-semibold tracking-[-0.01em]">
          Edit readers and dates of {title}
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
          if (readers && canSave) onSave(readers, datesChanged ? dates : undefined);
        }}
      >
        <FieldSet className="gap-2.5">
          <FieldLegend className="mb-2.5 font-medium data-[variant=label]:text-[13px]" variant="label">
            Who can read it
          </FieldLegend>
          <div className="w-max">
            <Segmented
              label="Who can read it"
              onChange={(value) => {
                setScope(value as UploadScope);
                setGroups([]);
              }}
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
              disabled={busy}
              label={scope === "roles" ? "Roles" : "Departments"}
              onToggle={(group) =>
                setGroups((list) => (list.includes(group) ? list.filter((item) => item !== group) : [...list, group]))
              }
              options={options}
              value={groups}
            />
          )}
        </FieldSet>
        <DateFields disabled={busy} onChange={setDates} value={dates} />
        {error ? <InlineAlert>{error}</InlineAlert> : null}
        <div className="flex items-start gap-2 text-[13px] leading-5 text-foreground-3">
          <LayersIcon className="mt-0.5 size-[15px] shrink-0" />
          <span>The change goes into a draft. Nothing changes for readers until you promote it.</span>
        </div>
        <DialogFooter className="pt-1">
          <DialogClose asChild>
            <Button size={36} variant="secondary">
              Cancel
            </Button>
          </DialogClose>
          <Button disabled={!canSave} size={36} type="submit" variant="primary">
            Save changes
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}
