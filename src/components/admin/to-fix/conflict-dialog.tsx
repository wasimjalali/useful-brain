"use client";

import { lazy, Suspense } from "react";

import { DialogClose, DialogFooter } from "@/components/ui/dialog";
import type { ConflictSideView, ToFixConflict, ToFixDocument } from "@/lib/contracts/to-fix";
import { effectiveLabel } from "@/lib/library/mappers";
import { Button } from "@/ui/button";
import { Highlight } from "@/ui/highlight";
import { InlineAlert } from "@/ui/inline-alert";

import { DocumentLink, WritingWindow } from "./writing-parts";

// The renderer is heavy, and Sources and To fix only need it once Compare opens (sources-first-load.test.ts).
const Markdown = lazy(() => import("@/components/markdown/markdown").then((module) => ({ default: module.Markdown })));

type ConflictFormProps = {
  conflict: ToFixConflict;
  busy: boolean;
  error: string | null;
  /** Corrects one side, so that it agrees with the other. */
  onFix: (document: ToFixDocument) => void;
  onNotAConflict: () => void;
};

/** "These documents disagree": both passages side by side with the words that clash, for a person to settle. */
export function ConflictDialog({ onClose, ...form }: ConflictFormProps & { onClose: () => void }) {
  return (
    <WritingWindow busy={form.busy} onClose={onClose} question={form.conflict.difference} title="These documents disagree">
      <ConflictForm {...form} />
    </WritingWindow>
  );
}

/** The window's inside, on its own so /design-check can show it still. */
export function ConflictForm({ conflict, busy, error, onFix, onNotAConflict }: ConflictFormProps) {
  return (
    <div className="flex flex-col gap-5 px-6 pb-5">
      <div className="grid gap-6 lg:grid-cols-2">
        {[conflict.a, conflict.b].map((side) => (
          <Side busy={busy} key={side.document.id} onFix={() => onFix(side.document)} side={side} />
        ))}
      </div>
      {error ? <InlineAlert>{error}</InlineAlert> : null}
      <DialogFooter className="items-center pt-1">
        <span className="mr-auto min-w-0 text-sm leading-5 text-foreground-3">
          Both right? It stays away until one of the passages changes.
        </span>
        <DialogClose asChild>
          <Button disabled={busy} size={36} variant="secondary">
            Cancel
          </Button>
        </DialogClose>
        <Button disabled={busy} onClick={onNotAConflict} size={36} variant="secondary">
          Not a conflict
        </Button>
      </DialogFooter>
    </div>
  );
}

function Side({ side, busy, onFix }: { side: ConflictSideView; busy: boolean; onFix: () => void }) {
  const { document, effectiveDate, section, text, start, end } = side;
  return (
    <section aria-label={document.title} className="flex min-w-0 flex-col gap-3">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="flex min-w-0 text-base leading-5">
          {document.inDraft ? (
            // The reader opens live documents, and this one isn't live yet.
            <span className="min-w-0 truncate">{document.title}</span>
          ) : (
            <DocumentLink id={document.id} section={section} title={document.title} />
          )}
        </span>
        <span className="truncate text-xs leading-4 text-muted-foreground">
          {[section, ...(effectiveDate ? [`Effective ${effectiveLabel(effectiveDate)}`] : [])].join(" · ")}
        </span>
      </div>
      <blockquote className="m-0 max-h-90 flex-1 overflow-y-auto rounded-lg bg-fill px-3 py-2 wrap-anywhere">
        {/* Until the renderer arrives the words hold their place unseen, so no raw Markdown marks show. */}
        <Suspense
          fallback={
            <p className="invisible m-0 text-base leading-6 whitespace-pre-wrap">
              {text.slice(0, start)}
              <Highlight>{text.slice(start, end)}</Highlight>
              {text.slice(end)}
            </p>
          }
        >
          <Markdown className="text-base leading-6 text-foreground-3" look="passage" marks={[{ kind: "highlight", start, end, id: 0 }]} text={text} />
        </Suspense>
      </blockquote>
      {document.inDraft ? (
        <span className="text-sm leading-8 text-foreground-3">In the open draft</span>
      ) : (
        <div>
          <Button aria-label={`Fix this one: ${document.title}`} disabled={busy} onClick={onFix} size={32}>
            Fix this one
          </Button>
        </div>
      )}
    </section>
  );
}
