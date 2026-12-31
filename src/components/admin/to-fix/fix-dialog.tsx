"use client";

import { useId, useRef, useState } from "react";

import { ProblemAlert } from "@/components/auth/problem-alert";
import { CheckIcon, CopyIcon, LayersIcon, UploadIcon } from "@/components/icons";
import { DialogClose, DialogFooter } from "@/components/ui/dialog";
import { UPLOAD_ACCEPTED_EXTENSIONS } from "@/lib/contracts/admin-manage-view";
import { UPLOAD_MAX_BYTES } from "@/lib/contracts/sources";
import { fixMax, type FixRoute, type SuggestFixResponse } from "@/lib/contracts/to-fix";
import { newBlanks } from "@/lib/fix/blanks";
import { Button } from "@/ui/button";

import { DocumentLink, Drafting, GivesAway, OverLimit, SourceList, WritingBox, WritingWindow } from "./writing-parts";

/** The wording an admin is correcting for one bad answer. It lives with the page, so closing the window loses nothing. */
export type FixDraft = {
  suggestion: SuggestFixResponse;
  after: string;
  idempotencyKey: string;
};

export const fixDraftFrom = (suggestion: SuggestFixResponse): FixDraft => ({
  suggestion,
  after: suggestion.after,
  idempotencyKey: crypto.randomUUID(),
});

/** The limit that left this without a suggestion, until the admin changes the wording. Opening the window asks again. */
export const limitOf = ({ suggestion, after }: FixDraft) => (after === suggestion.before ? suggestion.overLimit : undefined);

const NEXT: Record<FixRoute, (fileName: string) => string> = {
  edit: () => "Nobody can read the change until you promote the draft.",
  upload: (fileName) => `Correct ${fileName} and upload it. It keeps its readers and dates.`,
  source: () => "Change it at its source and sync, then choose Mark as fixed so people hear back.",
};

/**
 * "Suggest a fix": the words that led to a bad answer beside what they could say instead, with the evidence. A text
 * document takes the new wording here; any other gets a corrected file, or is changed where it comes from.
 * `draft` is null while the suggestion is being written and "failed" when it couldn't be.
 */
export function FixDialog({
  question,
  draft,
  busy,
  error,
  onChange,
  onRetry,
  onSave,
  onUpload,
  onClose,
}: {
  question: string;
  draft: FixDraft | "failed" | null;
  busy: boolean;
  /** Why the last save was refused, or that the session ended, shown here because the page behind is covered. */
  error: string | null;
  onChange: (draft: FixDraft) => void;
  onRetry: () => void;
  onSave: (draft: FixDraft) => void;
  onUpload: (file: File) => void;
  onClose: () => void;
}) {
  return (
    <WritingWindow busy={busy} onClose={onClose} question={question} title="Suggest a fix">
      {draft === null ? (
        <Drafting />
      ) : draft === "failed" ? (
        <div className="px-6 pb-6">
          <ProblemAlert action={{ label: "Try again", onClick: onRetry }}>{error ?? "Couldn't suggest a fix."}</ProblemAlert>
        </div>
      ) : (
        <FixForm
          busy={busy}
          draft={draft}
          error={error}
          focusOnOpen
          onChange={onChange}
          onSave={onSave}
          onUpload={onUpload}
        />
      )}
    </WritingWindow>
  );
}

/** The window's inside, on its own so /design-check can show it still. */
export function FixForm({
  draft,
  busy,
  error,
  focusOnOpen = false,
  onChange,
  onSave,
  onUpload,
}: {
  draft: FixDraft;
  busy: boolean;
  error: string | null;
  focusOnOpen?: boolean;
  onChange: (draft: FixDraft) => void;
  onSave: (draft: FixDraft) => void;
  onUpload: (file: File) => void;
}) {
  const beforeId = useId();
  const { suggestion, after } = draft;
  const { document, route, section, before, sources, tooWide } = suggestion;
  const limit = limitOf(draft);
  const ready = !busy && after.trim() !== before.trim() && newBlanks(after, before).length === 0;

  return (
    <form
      className="flex flex-col gap-5 px-6 pb-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (route === "edit" && ready) onSave(draft);
      }}
    >
      <p className="m-0 flex min-w-0 gap-1 text-sm leading-5 text-muted-foreground">
        <DocumentLink id={document.id} section={section} title={document.title} />
        <span className="min-w-0 truncate"> · {section}</span>
      </p>
      {limit ? <OverLimit limit={limit}>Change the wording yourself.</OverLimit> : null}
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-1.5">
          <span className="text-xs leading-4 font-medium text-muted-foreground" id={beforeId}>
            Now
          </span>
          <blockquote
            aria-labelledby={beforeId}
            className="m-0 max-h-90 min-h-50 overflow-y-auto rounded-lg bg-fill px-3 py-2 text-base leading-6 wrap-anywhere whitespace-pre-wrap text-foreground-3"
          >
            {before}
          </blockquote>
        </div>
        <WritingBox
          disabled={busy}
          focusOnOpen={focusOnOpen}
          had={before}
          label="New"
          maxLength={fixMax(before)}
          onChange={(value) => onChange({ ...draft, after: value })}
          value={after}
        />
      </div>
      {sources.length > 0 ? (
        <SourceList label="Evidence" numbered={false} sources={sources} />
      ) : suggestion.overLimit ? null : (
        <p className="m-0 text-sm leading-5 text-foreground-3">
          No passage was found to back a change. Check it before you change it.
        </p>
      )}
      {tooWide.length > 0 ? <GivesAway what="wording" titles={tooWide} /> : null}
      {error ? <ProblemAlert>{error}</ProblemAlert> : null}
      <DialogFooter className="items-center pt-1">
        <span className="mr-auto flex min-w-0 items-center gap-2 text-sm leading-5 text-foreground-3">
          <LayersIcon className="size-4 shrink-0" />
          <span className="min-w-0 wrap-anywhere">{NEXT[route](document.fileName)}</span>
        </span>
        <DialogClose asChild>
          <Button disabled={busy} size={36} variant="secondary">
            Cancel
          </Button>
        </DialogClose>
        {route === "edit" ? (
          <Button disabled={!ready} size={36} type="submit" variant="primary">
            Add to draft
          </Button>
        ) : (
          <CopyWording primary={route === "source"} text={after} />
        )}
        {route === "upload" ? <UploadCorrected busy={busy} onUpload={onUpload} /> : null}
      </DialogFooter>
    </form>
  );
}

function CopyWording({ text, primary }: { text: string; primary: boolean }) {
  // The text that was copied, so an edit after it asks for another copy.
  const [copied, setCopied] = useState<string | null>(null);
  const [refused, setRefused] = useState(false);
  const done = copied === text;
  return (
    <Button
      icon={done ? <CheckIcon className="size-4" /> : <CopyIcon className="size-4" />}
      onClick={() =>
        void navigator.clipboard.writeText(text).then(
          () => {
            setCopied(text);
            setRefused(false);
          },
          () => setRefused(true),
        )
      }
      size={36}
      variant={primary ? "primary" : "secondary"}
    >
      <span aria-live="polite">{done ? "Copied" : refused ? "Couldn't copy" : "Copy wording"}</span>
    </Button>
  );
}

function UploadCorrected({ busy, onUpload }: { busy: boolean; onUpload: (file: File) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [tooLarge, setTooLarge] = useState(false);
  return (
    <>
      <input
        accept={UPLOAD_ACCEPTED_EXTENSIONS.join(",")}
        aria-label="Corrected file"
        className="sr-only"
        onChange={(event) => {
          const file = event.target.files?.[0];
          // The same file can be picked again after a failed upload.
          event.target.value = "";
          if (!file) return;
          setTooLarge(file.size > UPLOAD_MAX_BYTES);
          if (file.size <= UPLOAD_MAX_BYTES) onUpload(file);
        }}
        ref={input}
        tabIndex={-1}
        type="file"
      />
      {tooLarge ? (
        <span className="text-sm leading-5 text-destructive" role="alert">
          Files can be up to 25 MB.
        </span>
      ) : null}
      <Button
        disabled={busy}
        icon={<UploadIcon className="size-4" />}
        onClick={() => input.current?.click()}
        size={36}
        variant="primary"
      >
        {busy ? "Uploading" : "Upload corrected file"}
      </Button>
    </>
  );
}
