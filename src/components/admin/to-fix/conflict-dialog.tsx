"use client";

import { Component, lazy, Suspense, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { ProblemAlert } from "@/components/auth/problem-alert";
import { DialogClose, DialogFooter } from "@/components/ui/dialog";
import type { ConflictSideView, ToFixConflict, ToFixDocument } from "@/lib/contracts/to-fix";
import { effectiveLabel } from "@/lib/library/mappers";
import { Button } from "@/ui/button";
import { Highlight } from "@/ui/highlight";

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
      {error ? <ProblemAlert>{error}</ProblemAlert> : null}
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
        <Passage end={end} start={start} text={text} />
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

type PassageProps = { text: string; start: number; end: number };

/** The passage as it was written, its clashing words marked. */
function PlainPassage({ text, start, end, unseen = false }: PassageProps & { unseen?: boolean }) {
  return (
    <p className={`m-0 text-base leading-6 whitespace-pre-wrap text-foreground-3${unseen ? " invisible" : ""}`}>
      {text.slice(0, start)}
      <Highlight>{text.slice(start, end)}</Highlight>
      {text.slice(end)}
    </p>
  );
}

/**
 * The passage as the reader draws it. The renderer can't mark every place (a code block, a line of HTML), and a clash
 * nobody can see is worse than Markdown marks: with nothing marked it shows as written, decided before it's painted.
 */
function RenderedPassage({ text, start, end }: PassageProps) {
  const box = useRef<HTMLDivElement>(null);
  const [unmarked, setUnmarked] = useState(false);
  useLayoutEffect(() => {
    const marks = [...(box.current?.querySelectorAll("mark") ?? [])];
    if (box.current && !marks.some((mark) => mark.textContent)) setUnmarked(true);
  }, []);
  if (unmarked) return <PlainPassage end={end} start={start} text={text} />;
  return (
    <div ref={box}>
      <Markdown className="text-base leading-6 text-foreground-3" look="passage" marks={[{ kind: "highlight", start, end, id: 0 }]} text={text} />
    </div>
  );
}

/** A renderer that doesn't load takes only its passage with it, not the window and the writing behind it. */
class PassageBoundary extends Component<{ children: ReactNode; fallback: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error("Compare: the passage renderer didn't load.", error);
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

function Passage(props: PassageProps) {
  // Until the renderer arrives the words hold their place unseen, so no raw Markdown marks show. A changed passage
  // starts over.
  return (
    <PassageBoundary fallback={<PlainPassage {...props} />} key={`${props.start}:${props.end}:${props.text}`}>
      <Suspense fallback={<PlainPassage {...props} unseen />}>
        <RenderedPassage {...props} />
      </Suspense>
    </PassageBoundary>
  );
}
