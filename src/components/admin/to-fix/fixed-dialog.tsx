"use client";

import { useEffect, useId, useRef, useState } from "react";

import { ProblemAlert } from "@/components/auth/problem-alert";
import { problemText } from "@/components/auth/sign-in-again";
import { DialogClose, DialogFooter, DialogTitle } from "@/components/ui/dialog";
import type { MarkFixedBody, MarkFixedResponse, RecentChange, RecentChangesResponse } from "@/lib/contracts/to-fix";
import type { QuestionRowView } from "@/lib/contracts/to-fix-view";
import { effectiveLabel } from "@/lib/library/mappers";
import { rejectedAction, type ActionResult } from "@/lib/rag/app-errors";
import { Button } from "@/ui/button";
import { Dialog } from "@/ui/dialog";
import { SearchField } from "@/ui/field";
import { Skeleton } from "@/ui/skeleton";

import { reachLabel } from "./writing-parts";

export type FixedActions = {
  recentChanges: (question: string) => Promise<ActionResult<RecentChangesResponse>>;
  markFixed: (input: MarkFixedBody) => Promise<ActionResult<MarkFixedResponse>>;
};

/** More than this and a search box helps. */
const FEW = 8;

/**
 * "Mark as fixed": which document answers the question now, however it changed (synced, uploaded, already live). The
 * people who asked and can read it are told, so picking it is the whole step.
 */
export function FixedDialog({
  row,
  busy,
  error,
  load,
  onSave,
  onClose,
}: {
  row: QuestionRowView;
  busy: boolean;
  /** Why the last save was refused, shown here because the page behind is covered. */
  error: string | null;
  load: FixedActions["recentChanges"];
  /** False when it was refused: the list is out of date then, and is read again. */
  onSave: (change: RecentChange) => Promise<boolean>;
  onClose: () => void;
}) {
  const [result, setResult] = useState<ActionResult<RecentChangesResponse> | null>(null);
  async function read() {
    setResult(await load(row.title).catch((cause: unknown) => rejectedAction("to_fix_changes", cause)));
  }
  async function save(change: RecentChange) {
    if (!(await onSave(change))) await read();
  }
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    void read();
  });

  return (
    <Dialog
      onClose={() => {
        if (!busy) onClose();
      }}
      top={120}
      width={520}
    >
      <div className="flex flex-col gap-1.5 px-6 pt-5 pb-4">
        <DialogTitle className="text-lg leading-6 font-semibold tracking-[-0.01em]">Mark as fixed</DialogTitle>
        <p className="m-0 text-base leading-5 wrap-anywhere text-foreground">{row.title}</p>
      </div>
      {result === null ? (
        <div aria-busy="true" className="flex flex-col gap-3 px-6 pb-6">
          <p className="m-0 text-sm leading-5 text-muted-foreground" role="status">
            Looking for documents that changed
          </p>
          <Skeleton height={56} radius={10} />
          <Skeleton height={56} radius={10} />
        </div>
      ) : !result.ok ? (
        <div className="px-6 pb-6">
          <ProblemAlert action={{ label: "Try again", onClick: () => {
            setResult(null);
            void read();
          } }}>{problemText(result.error)}</ProblemAlert>
        </div>
      ) : (
        <FixedForm busy={busy} documentId={row.document?.id ?? null} error={error} found={result.data} onSave={(change) => void save(change)} />
      )}
    </Dialog>
  );
}

/** The window's inside, on its own so /design-check can show it still. */
export function FixedForm({
  found: { changes, people },
  documentId,
  busy,
  error,
  onSave,
}: {
  found: RecentChangesResponse;
  /** The document behind the bad answers: when it changed, it's picked from the start. */
  documentId: string | null;
  busy: boolean;
  error: string | null;
  onSave: (change: RecentChange) => void;
}) {
  const group = useId();
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<RecentChange | null>(
    () => changes.find((change) => change.documentId === documentId && change.readable > 0) ?? null,
  );
  const words = query.trim().toLowerCase();
  const shown = changes.filter(({ title, fileName }) => `${title}\n${fileName}`.toLowerCase().includes(words));
  // One the search hides isn't picked: Enter must never save what nobody sees.
  const chosen = picked && shown.some(({ fileId }) => fileId === picked.fileId) ? picked : null;

  return (
    <form
      className="flex flex-col gap-4 px-6 pb-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (chosen && !busy) onSave(chosen);
      }}
    >
      {changes.length === 0 ? (
        <p className="m-0 text-sm leading-5 text-foreground-3">
          No document you can read has changed since this was last asked. One you just synced or uploaded shows up here once its draft is
          built.
        </p>
      ) : (
        <>
          <p className="m-0 text-sm leading-5 text-foreground-3">
            Pick the document that answers it now. Whoever asked and can read it is told once it&apos;s live.
          </p>
          {changes.length > FEW ? (
            <SearchField label="Find a document" onChange={setQuery} placeholder="Find a document" value={query} />
          ) : null}
          <div aria-label="Document" className="-mx-2 flex max-h-90 flex-col overflow-y-auto" role="radiogroup">
            {shown.map((change) => (
              <label
                className="group/change flex cursor-pointer items-start gap-3 rounded-lg px-2 py-2.5 hover:bg-fill has-checked:bg-fill has-disabled:cursor-not-allowed has-disabled:hover:bg-transparent"
                key={change.fileId}
              >
                <input
                  aria-describedby={`${group}-${change.fileId}-who`}
                  aria-labelledby={`${group}-${change.fileId}`}
                  checked={picked?.fileId === change.fileId}
                  className="ub-ring mt-0.5 size-4 shrink-0 rounded-full accent-primary"
                  disabled={busy || change.readable === 0}
                  name={group}
                  onChange={() => setPicked(change)}
                  type="radio"
                />
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="text-base leading-5 wrap-anywhere text-foreground group-has-disabled/change:text-muted-foreground" id={`${group}-${change.fileId}`}>
                    {change.title}
                  </span>
                  <span className="text-xs leading-4 text-muted-foreground" id={`${group}-${change.fileId}-who`}>
                    {change.liveAt === null
                      ? "In the draft"
                      : `Live since ${effectiveLabel(new Date(change.liveAt).toISOString().slice(0, 10))}`}
                    {". "}
                    {reachLabel(change.readable, people)}
                  </span>
                </span>
              </label>
            ))}
            {shown.length === 0 ? (
              <p className="m-0 px-2 py-2.5 text-sm leading-5 text-foreground-3">No document matches.</p>
            ) : null}
          </div>
        </>
      )}
      {error ? <ProblemAlert>{error}</ProblemAlert> : null}
      <DialogFooter className="pt-1">
        <DialogClose asChild>
          <Button disabled={busy} size={36} variant="secondary">
            {changes.length === 0 ? "Close" : "Cancel"}
          </Button>
        </DialogClose>
        {changes.length > 0 ? (
          <Button disabled={!chosen || busy} size={36} type="submit" variant="primary">
            Mark as fixed
          </Button>
        ) : null}
      </DialogFooter>
    </form>
  );
}
