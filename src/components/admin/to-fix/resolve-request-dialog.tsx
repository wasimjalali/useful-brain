"use client";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { DialogTitle } from "@/components/ui/dialog";
import type { RequestOutcome } from "@/lib/contracts/document-requests";
import type { QuestionRowView } from "@/lib/contracts/to-fix-view";
import { Button } from "@/ui/button";
import { Dialog } from "@/ui/dialog";

/**
 * Says what came of a request. The people who asked see the outcome alone: they may read different documents, so
 * there's no note to write and none is named. It stays open while the outcome is being saved.
 */
export function ResolveRequestDialog({
  item,
  draftOpen,
  busy,
  error,
  onResolve,
  onClose,
}: {
  item: QuestionRowView;
  /** Documents just added are in a draft: nobody can read them until it's promoted. */
  draftOpen: boolean;
  busy: boolean;
  error: string | null;
  onResolve: (outcome: RequestOutcome) => void;
  onClose: () => void;
}) {
  return (
    <Dialog
      onClose={() => {
        if (!busy) onClose();
      }}
      top={160}
      width={480}
    >
      <div className="flex flex-col gap-4 px-6 pt-5">
        <DialogTitle className="text-lg leading-6 font-semibold tracking-[-0.01em]">Resolve request</DialogTitle>
        <div className="flex flex-col gap-1.5">
          <ul aria-label="What people asked" className="m-0 flex list-none flex-col gap-1.5 p-0">
            {item.wordings.map((wording) => (
              <li className="text-base leading-5 wrap-anywhere text-foreground" key={wording}>
                {wording}
              </li>
            ))}
          </ul>
          {item.askedAfter.length > 0 ? (
            <ul aria-label="Asked after" className="m-0 flex list-none flex-col gap-1 p-0">
              {item.askedAfter.map((question) => (
                <li className="text-xs leading-4 wrap-anywhere text-foreground-3" key={question}>
                  Asked after: {question}
                </li>
              ))}
            </ul>
          ) : null}
          <p className="m-0 text-xs leading-4 text-muted-foreground">{item.requestsLabel}</p>
        </div>
        {draftOpen ? (
          <Alert className="rounded-card" role="note" variant="warning">
            <AlertDescription className="text-sm text-wrap md:text-wrap">
              A draft is open. Its new documents aren&apos;t live until it&apos;s promoted, so answers can&apos;t use them yet.
            </AlertDescription>
          </Alert>
        ) : null}
        <p className="m-0 text-sm leading-5 text-foreground-3">
          Everyone who sent a request sees only whether it was answered or declined, in their Library.
        </p>
        {error ? (
          <p className="m-0 text-sm leading-5 text-destructive" role="alert">
            {error}
          </p>
        ) : null}
      </div>
      <div className="flex items-center gap-2 px-6 pt-5 pb-5">
        <Button disabled={busy} onClick={onClose} size={36} variant="ghost">
          Cancel
        </Button>
        <span className="flex-1" />
        <Button disabled={busy} onClick={() => onResolve("declined")} size={36}>
          Decline request
        </Button>
        <Button disabled={busy} onClick={() => onResolve("answered")} size={36} variant="primary">
          Mark answered
        </Button>
      </div>
    </Dialog>
  );
}
