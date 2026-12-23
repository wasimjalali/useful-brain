"use client";

import Link from "next/link";
import { useEffect, useId, useRef } from "react";

import { ReadersField, type ReadersChoice } from "@/components/admin/readers-field";
import { DateFields } from "@/components/admin/sources/date-fields";
import { LayersIcon, XIcon } from "@/components/icons";
import { documentHref } from "@/components/search/search-host";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { DialogClose, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FieldLabel } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import { groupsFor, readersFor } from "@/lib/contracts/admin-manage-view";
import type { DocumentDates } from "@/lib/contracts/library";
import {
  ANSWER_BODY_MAX,
  ANSWER_TITLE_MAX,
  type AddAnswerBody,
  type DraftAnswerResponse,
  type FixSource,
} from "@/lib/contracts/to-fix";
import { blanksIn } from "@/lib/fix/blanks";
import { reachesPast, reachOf, startingReaders } from "@/lib/fix/readers";
import { readersLabel } from "@/lib/library/mappers";
import { Button, IconButton } from "@/ui/button";
import { Dialog } from "@/ui/dialog";
import { Field } from "@/ui/field";
import { InlineAlert } from "@/ui/inline-alert";
import { Skeleton } from "@/ui/skeleton";

/** What an admin is writing for one question. It lives with the page, so closing the window loses nothing. */
export type AnswerDraft = {
  title: string;
  body: string;
  sources: FixSource[];
  askers: DraftAnswerResponse["askers"];
  readers: ReadersChoice;
  dates: DocumentDates;
  idempotencyKey: string;
  /** The model couldn't be reached: the admin writes from nothing, or asks again. */
  failed: boolean;
};

/** Today and the same day a year on, in the browser's own calendar. */
function yearFromToday(): DocumentDates {
  const day = (years: number) => {
    const date = new Date();
    date.setFullYear(date.getFullYear() + years);
    return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, "0")).join("-");
  };
  return { effectiveDate: day(0), reviewBy: day(1) };
}

export function answerDraftFrom(response: DraftAnswerResponse | null, question: string): AnswerDraft {
  const sources = response?.sources ?? [];
  return {
    title: response?.title ?? question.slice(0, ANSWER_TITLE_MAX),
    body: response?.body ?? "",
    sources,
    askers: response?.askers ?? [],
    readers: groupsFor(startingReaders(sources)),
    dates: yearFromToday(),
    idempotencyKey: crypto.randomUUID(),
    failed: response === null,
  };
}

/**
 * "Write the answer": a short draft to edit, beside the passages it rests on, with who will read it and its dates. It
 * joins the open draft as a normal document. `draft` is null while the first version is being written.
 */
export function AnswerDialog({
  question,
  draft,
  busy,
  error,
  onChange,
  onRetry,
  onSave,
  onClose,
}: {
  question: string;
  draft: AnswerDraft | null;
  busy: boolean;
  /** Why the last save was refused, shown here because the page behind is covered. */
  error: string | null;
  onChange: (draft: AnswerDraft) => void;
  onRetry: () => void;
  onSave: (answer: Omit<AddAnswerBody, "question">) => void;
  onClose: () => void;
}) {
  return (
    <Dialog
      onClose={() => {
        if (!busy) onClose();
      }}
      top={64}
      width={920}
    >
      <DialogHeader className="h-14 flex-row items-center gap-0 pr-3 pl-6 text-left">
        <DialogTitle className="flex-1 truncate text-lg leading-6 font-semibold tracking-[-0.01em]">Write the answer</DialogTitle>
        <DialogClose asChild>
          <IconButton aria-label="Close" disabled={busy}>
            <XIcon className="size-4" />
          </IconButton>
        </DialogClose>
      </DialogHeader>
      <p className="m-0 px-6 pb-5 text-base leading-5 wrap-anywhere text-foreground-3">{question}</p>
      {draft ? (
        <AnswerForm
          busy={busy}
          draft={draft}
          error={error}
          focusOnOpen
          onChange={onChange}
          onRetry={onRetry}
          onSave={onSave}
        />
      ) : (
        <Drafting />
      )}
    </Dialog>
  );
}

function Drafting() {
  return (
    <div aria-busy="true" className="flex flex-col gap-3 px-6 pb-6">
      <p className="m-0 text-sm leading-5 text-muted-foreground" role="status">
        Drafting from documents you can read
      </p>
      <Skeleton height={40} radius={10} />
      <Skeleton height={200} radius={10} />
    </div>
  );
}

/** The window's inside, on its own so /design-check can show it still. */
export function AnswerForm({
  draft,
  busy,
  error,
  focusOnOpen = false,
  onChange,
  onRetry,
  onSave,
}: {
  draft: AnswerDraft;
  busy: boolean;
  error: string | null;
  /** Puts the cursor on the first blank, the first thing to do. */
  focusOnOpen?: boolean;
  onChange: (draft: AnswerDraft) => void;
  onRetry: () => void;
  onSave: (answer: Omit<AddAnswerBody, "question">) => void;
}) {
  const bodyId = useId();
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const { title, body, sources, askers, dates, idempotencyKey, failed } = draft;
  const blanks = blanksIn(body);
  const readers = readersFor(draft.readers.scope, draft.readers.groups);
  const tooWide = readers
    ? [...new Set(sources.filter((source) => reachesPast(readers, source.readers)).map((source) => source.title))]
    : [];
  const canSave = !busy && readers !== null && title.trim() !== "" && body.trim() !== "" && blanks.length === 0;

  function select({ start, end }: { start: number; end: number }) {
    bodyRef.current?.focus();
    bodyRef.current?.setSelectionRange(start, end);
  }

  const start = useRef(focusOnOpen ? (blanks[0] ?? { start: body.length, end: body.length }) : null);
  useEffect(() => {
    if (start.current) select(start.current);
  }, []);

  return (
    <form
      className="flex flex-col gap-5 px-6 pb-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (readers && canSave) onSave({ title, body, readers, dates, idempotencyKey });
      }}
    >
      {failed ? (
        <InlineAlert action={{ label: "Try again", onClick: onRetry }}>
          Couldn&apos;t draft this one. Write it yourself or try again.
        </InlineAlert>
      ) : null}
      <div className={sources.length > 0 ? "grid gap-6 lg:grid-cols-3" : undefined}>
        <div className="flex min-w-0 flex-col gap-4 lg:col-span-2">
          <Field
            disabled={busy}
            label="Title"
            maxLength={ANSWER_TITLE_MAX}
            onChange={(event) => onChange({ ...draft, title: event.target.value })}
            value={title}
          />
          <div className="flex flex-col gap-1.5">
            <FieldLabel className="text-xs leading-4 font-medium text-muted-foreground" htmlFor={bodyId}>
              Answer
            </FieldLabel>
            <Textarea
              className="max-h-90 min-h-50 text-base leading-6"
              disabled={busy}
              id={bodyId}
              maxLength={ANSWER_BODY_MAX}
              onChange={(event) => onChange({ ...draft, body: event.target.value })}
              ref={bodyRef}
              value={body}
            />
          </div>
          {blanks.length > 0 ? (
            <div className="flex flex-col gap-2">
              <span className="text-xs leading-4 text-foreground-3" role="status">
                {blanks.length === 1 ? "1 blank to fill in" : `${blanks.length} blanks to fill in`}
              </span>
              <ul aria-label="Blanks" className="m-0 flex list-none flex-wrap gap-1.5 p-0">
                {blanks.map((blank) => (
                  <li key={blank.start}>
                    <Button disabled={busy} onClick={() => select(blank)} size={32}>
                      {blank.text.slice("[Fill in: ".length, -1)}
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
        {sources.length > 0 ? (
          <section aria-label="Drafted from" className="flex min-w-0 flex-col gap-3">
            <h3 className="m-0 text-xs leading-4 font-medium text-muted-foreground">Drafted from</h3>
            <ol className="m-0 flex max-h-90 list-none flex-col gap-4 overflow-y-auto p-0">
              {sources.map((source, index) => (
                <li className="flex flex-col gap-1" key={`${source.documentId}-${index}`}>
                  <span className="flex min-w-0 items-baseline gap-1.5 text-sm leading-5">
                    <span className="shrink-0 text-muted-foreground tabular-nums">[{index + 1}]</span>
                    <Link
                      aria-label={`${source.title}, opens in a new tab`}
                      className="ub-ring min-w-0 truncate rounded-sm text-foreground hover:underline"
                      href={documentHref(source.documentId, source.section)}
                      rel="noopener"
                      target="_blank"
                    >
                      {source.title}
                    </Link>
                  </span>
                  <span className="text-xs leading-4 text-muted-foreground">
                    {source.section} · {readersLabel(source.readers)}
                  </span>
                  <p className="m-0 line-clamp-6 text-sm leading-5 wrap-anywhere text-foreground-3">{source.text}</p>
                </li>
              ))}
            </ol>
          </section>
        ) : null}
      </div>
      <div className="grid gap-6 border-t border-border pt-5 lg:grid-cols-2">
        <div className="flex flex-col gap-2.5">
          <ReadersField
            disabled={busy}
            onChange={(value) => onChange({ ...draft, readers: value })}
            peopleCount={null}
            value={draft.readers}
          />
          {readers && askers.length > 0 ? (
            <span className="text-xs leading-4 text-muted-foreground" role="status">
              {reachLabel(reachOf(readers, askers), askers.length)}
            </span>
          ) : null}
        </div>
        <DateFields disabled={busy} onChange={(value) => onChange({ ...draft, dates: value })} value={dates} />
      </div>
      {tooWide.length > 0 ? (
        <Alert className="rounded-card" role="note" variant="warning">
          <AlertDescription className="text-sm text-wrap md:text-wrap">
            These readers include people who can&apos;t read {listed(tooWide)}. Check the answer gives nothing away.
          </AlertDescription>
        </Alert>
      ) : null}
      {error ? <InlineAlert>{error}</InlineAlert> : null}
      <DialogFooter className="items-center pt-1">
        <span className="mr-auto flex items-center gap-2 text-sm leading-5 text-foreground-3">
          <LayersIcon className="size-4 shrink-0" />
          Nobody can read it until you promote the draft.
        </span>
        <DialogClose asChild>
          <Button disabled={busy} size={36} variant="secondary">
            Cancel
          </Button>
        </DialogClose>
        <Button disabled={!canSave} size={36} type="submit" variant="primary">
          Add to draft
        </Button>
      </DialogFooter>
    </form>
  );
}

function reachLabel(reached: number, asked: number): string {
  if (asked === 1) {
    return reached === 1 ? "The person who asked can read it." : "The person who asked can't read it.";
  }
  if (reached === asked) {
    return `All ${asked} people who asked can read it.`;
  }
  return reached === 0 ? `None of the ${asked} people who asked can read it.` : `${reached} of the ${asked} people who asked can read it.`;
}

function listed(titles: string[]): string {
  return titles.length === 1 ? titles[0] : `${titles.slice(0, -1).join(", ")} and ${titles.at(-1)}`;
}
