"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

import { XIcon } from "@/components/icons";
import { documentHref } from "@/components/search/document-href";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { DialogClose, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FieldLabel } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import { limitReason, openingTime, type QuestionLimit } from "@/lib/contracts/question-limits";
import { ANSWER_BODY_MAX, type FixSource } from "@/lib/contracts/to-fix";
import { newBlanks } from "@/lib/fix/blanks";
import { readersLabel } from "@/lib/library/mappers";
import { Button, IconButton } from "@/ui/button";
import { Dialog } from "@/ui/dialog";
import { InlineAlert } from "@/ui/inline-alert";
import { Skeleton } from "@/ui/skeleton";

// The parts "Write the answer" and "Suggest a fix" share.

/** The window: its title, the question it's for and what's inside. It stays open while something is being saved. */
export function WritingWindow({
  title,
  question,
  busy,
  onClose,
  children,
}: {
  title: string;
  question: string;
  busy: boolean;
  onClose: () => void;
  children: ReactNode;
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
        <DialogTitle className="flex-1 truncate text-lg leading-6 font-semibold tracking-[-0.01em]">{title}</DialogTitle>
        <DialogClose asChild>
          <IconButton aria-label="Close" disabled={busy}>
            <XIcon className="size-4" />
          </IconButton>
        </DialogClose>
      </DialogHeader>
      <p className="m-0 px-6 pb-5 text-base leading-5 wrap-anywhere text-foreground-3">{question}</p>
      {children}
    </Dialog>
  );
}

export function Drafting() {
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

/** Warns that new words may tell people what's in documents they can't read. */
export function GivesAway({ what, titles }: { what: "answer" | "wording"; titles: string[] }) {
  const listed = titles.length === 1 ? titles[0] : `${titles.slice(0, -1).join(", ")} and ${titles.at(-1)}`;
  return (
    <Alert className="rounded-card" role="note" variant="warning">
      <AlertDescription className="text-sm text-wrap md:text-wrap">
        These readers include people who can&apos;t read {listed}. Check the {what} gives nothing away.
      </AlertDescription>
    </Alert>
  );
}

/** The model wrote nothing because a daily limit is used up. */
export function OverLimit({ limit, children }: { limit: QuestionLimit; children: ReactNode }) {
  const [now] = useState(() => Date.now());
  return (
    <InlineAlert quiet>
      {limitReason(limit.scope)} Drafting is back {openingTime(limit.opensAt, now)}. {children}
    </InlineAlert>
  );
}

/** Text to edit, with a button under it for each blank that selects it. */
export function WritingBox({
  label,
  value,
  onChange,
  disabled,
  focusOnOpen,
  maxLength = ANSWER_BODY_MAX,
  had = "",
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  /** Starts on the first blank, the first thing to do. */
  focusOnOpen: boolean;
  maxLength?: number;
  /** The words being replaced, whose own blanks ask for nothing. */
  had?: string;
}) {
  const id = useId();
  const ref = useRef<HTMLTextAreaElement>(null);
  const blanks = newBlanks(value, had);

  function select({ start, end }: { start: number; end: number }) {
    ref.current?.focus();
    ref.current?.setSelectionRange(start, end);
  }

  const start = useRef(focusOnOpen ? (blanks[0] ?? { start: value.length, end: value.length }) : null);
  useEffect(() => {
    if (start.current) select(start.current);
  }, []);

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <FieldLabel className="text-xs leading-4 font-medium text-muted-foreground" htmlFor={id}>
          {label}
        </FieldLabel>
        <Textarea
          className="max-h-90 min-h-50 text-base leading-6"
          disabled={disabled}
          id={id}
          maxLength={maxLength}
          onChange={(event) => onChange(event.target.value)}
          ref={ref}
          value={value}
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
                <Button disabled={disabled} onClick={() => select(blank)} size={32}>
                  {blank.what || "Fill in"}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

/** A document's title that opens it beside a chat in a new tab, so nothing being written is lost. */
export function DocumentLink({ id, title, section }: { id: string; title: string; section: string }) {
  return (
    <Link
      aria-label={`${title}, opens in a new tab`}
      className="ub-ring min-w-0 truncate rounded-sm text-foreground hover:underline"
      href={documentHref(id, section)}
      rel="noopener"
      target="_blank"
    >
      {title}
    </Link>
  );
}

/** The passages the wording rests on, with who can read each. */
export function SourceList({ label, sources, numbered }: { label: string; sources: FixSource[]; numbered: boolean }) {
  return (
    <section aria-label={label} className="flex min-w-0 flex-col gap-3">
      <h3 className="m-0 text-xs leading-4 font-medium text-muted-foreground">{label}</h3>
      <ol className="m-0 flex max-h-90 list-none flex-col gap-4 overflow-y-auto p-0">
        {sources.map((source, index) => (
          <li className="flex flex-col gap-1" key={`${source.documentId}-${index}`}>
            <span className="flex min-w-0 items-baseline gap-1.5 text-sm leading-5">
              {numbered ? <span className="shrink-0 text-muted-foreground tabular-nums">[{index + 1}]</span> : null}
              {source.inDraft ? (
                <span className="min-w-0 truncate">{source.title}</span>
              ) : (
                <DocumentLink id={source.documentId} section={source.section} title={source.title} />
              )}
            </span>
            <span className="text-xs leading-4 text-muted-foreground">
              {source.section} · {readersLabel(source.readers)}
            </span>
            <p className="m-0 line-clamp-6 text-sm leading-5 wrap-anywhere text-foreground-3">{source.text}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** How many of the people who asked can read a document, in a sentence. */
export function reachLabel(reached: number, asked: number): string {
  if (asked === 1) {
    return reached === 1 ? "The person who asked can read it." : "The person who asked can't read it.";
  }
  if (reached === asked) {
    return `All ${asked} people who asked can read it.`;
  }
  return reached === 0 ? `None of the ${asked} people who asked can read it.` : `${reached} of the ${asked} people who asked can read it.`;
}
