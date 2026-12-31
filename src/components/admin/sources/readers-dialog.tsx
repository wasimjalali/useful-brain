"use client";

import { useState } from "react";

import { ProblemAlert } from "@/components/auth/problem-alert";
import { ReadersField } from "@/components/admin/readers-field";
import { LayersIcon, XIcon } from "@/components/icons";
import { DialogClose, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { groupsFor, readersFor } from "@/lib/contracts/admin-manage-view";
import type { DocumentDates } from "@/lib/contracts/library";
import type { UploadReaders } from "@/lib/contracts/sources";
import { sameDates } from "@/lib/document-dates";
import { Button, IconButton } from "@/ui/button";
import { Dialog } from "@/ui/dialog";

import { DateFields } from "./date-fields";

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
  const [choice, setChoice] = useState(() => groupsFor(initial));
  const [dates, setDates] = useState(initialDates);
  const readers = readersFor(choice.scope, choice.groups);
  const datesChanged = !sameDates(initialDates, dates);
  const canSave = readers !== null && (datesChanged || !sameReaders(initial, readers)) && !busy;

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
        <ReadersField disabled={busy} onChange={setChoice} peopleCount={peopleCount} value={choice} />
        <DateFields disabled={busy} onChange={setDates} value={dates} />
        {error ? <ProblemAlert>{error}</ProblemAlert> : null}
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
