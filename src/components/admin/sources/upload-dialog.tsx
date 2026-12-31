"use client";

import { useRef, useState, type DragEvent, type KeyboardEvent } from "react";

import { FileTextIcon, FileUpIcon, LayersIcon, XIcon } from "@/components/icons";
import {
  Attachment,
  AttachmentActions,
  AttachmentContent,
  AttachmentDescription,
  AttachmentMedia,
  AttachmentTitle,
} from "@/components/ui/attachment";
import { ProblemAlert } from "@/components/auth/problem-alert";
import { SESSION_ENDED } from "@/components/auth/sign-in-again";
import { DialogClose, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FieldLegend, FieldSet } from "@/components/ui/field";
import { Button, IconButton } from "@/ui/button";
import { CompanyName } from "@/components/shell/workspace-branding";
import { Dialog } from "@/ui/dialog";
import { FilterChipGroup } from "@/ui/filter-chip";
import { Segmented } from "@/ui/segmented";
import {
  UPLOAD_ACCEPTED_EXTENSIONS,
  UPLOAD_DEPARTMENTS,
  UPLOAD_ROLES,
  type UploadFileView,
  type UploadScope,
  type UploadStage,
} from "@/lib/contracts/admin-manage-view";
import type { DocumentDates } from "@/lib/contracts/library";
import { UPLOAD_MAX_BYTES, type ReplacedDatesChoice, type UploadDatesNeeded } from "@/lib/contracts/sources";
import { Tip } from "@/ui/tip";

import { DateFields } from "./date-fields";
import { DatesQuestion } from "./dates-question";

const STAGES: UploadStage[] = ["parsing", "chunking", "embedding", "ready"];
const STAGE_LABEL: Record<UploadStage, string> = {
  parsing: "Parsing",
  chunking: "Chunking",
  embedding: "Embedding",
  ready: "Ready",
  failed: "Failed",
};

const SCOPES = [
  { value: "everyone", label: "Everyone" },
  { value: "departments", label: "Departments" },
  { value: "roles", label: "Roles" },
];

const MAX_FILES = 25;
const MAX_NAME_LENGTH = 200;

/** Same name rule as Brain's create-batch check, so a batch is never refused as a whole. */
function nameAllowed(name: string): boolean {
  const trimmed = name.trim();
  return (
    trimmed.length > 0 &&
    trimmed.length <= MAX_NAME_LENGTH &&
    !/[/\\\u0000-\u001f\u007f]/.test(trimmed) &&
    !trimmed.startsWith(".")
  );
}

/**
 * Splits a selection into files the pipeline accepts and inline rejection messages.
 * `existing` holds the names already in the list, which count towards the duplicate
 * and 25-file limits.
 */
function validateUploadFiles(
  files: File[],
  existing: string[] = [],
): { accepted: File[]; rejections: string[] } {
  const accepted: File[] = [];
  const rejections: string[] = [];
  const seen = new Set(existing.map((name) => name.trim().toLowerCase()));
  let count = existing.length;
  for (const file of files) {
    const lower = file.name.toLowerCase();
    if (!UPLOAD_ACCEPTED_EXTENSIONS.some((ext) => lower.endsWith(ext))) {
      rejections.push(`${file.name}: unsupported file type`);
    } else if (file.size < 1) {
      rejections.push(`${file.name}: the file is empty`);
    } else if (file.size > UPLOAD_MAX_BYTES) {
      rejections.push(`${file.name}: larger than 25 MB`);
    } else if (!nameAllowed(file.name)) {
      rejections.push(`${file.name}: the file name isn't allowed`);
    } else if (seen.has(file.name.trim().toLowerCase())) {
      rejections.push(`${file.name}: a file with this name is already in the list`);
    } else if (count >= MAX_FILES) {
      rejections.push(`${file.name}: at most ${MAX_FILES} files at a time`);
    } else {
      accepted.push(file);
      seen.add(file.name.trim().toLowerCase());
      count += 1;
    }
  }
  return { accepted, rejections };
}

type AttachmentState = "uploading" | "processing" | "error" | "done";

/** The row's base Attachment state: its bytes on the way, then the pipeline's stages, then done or failed. */
export function attachmentState(file: UploadFileView): AttachmentState {
  if (file.stage === "failed") return "error";
  if (file.stage === "ready") return "done";
  return file.uploading ? "uploading" : "processing";
}

function segmentColor(stage: UploadStage, index: number) {
  if (stage === "failed") {
    return "var(--destructive)";
  }
  const current = STAGES.indexOf(stage);
  if (stage === "ready" || index < current) {
    return "var(--foreground)";
  }
  return index === current ? "var(--faint)" : "var(--fill)";
}

/**
 * One file on the base Attachment, laid out as the dialog's flat list row: the file glyph, name and size, the stage
 * and a four-step bar. The state lives on `data-state`; the row keeps the app look (no card, no title shimmer).
 */
function FileRow({ file, onRemove }: { file: UploadFileView; onRemove?: (id: string) => void }) {
  const state = attachmentState(file);
  const stageText =
    state === "error" ? (file.error ?? "Failed") : (file.note ?? (state === "uploading" ? "Uploading" : STAGE_LABEL[file.stage]));
  const tone = state === "done" ? "text-success" : state === "error" ? "text-destructive" : "text-foreground-3";
  const removable = state === "error" && onRemove;
  return (
    <li>
      <Attachment
        className={`grid h-11 w-full min-w-0 items-center gap-x-2.5 rounded-none border-0 border-b border-border bg-transparent text-foreground has-data-[slot=attachment-content]:p-0 has-data-[slot=attachment-media]:p-0 data-[state=error]:border-border ${
          removable ? "grid-cols-[16px_minmax(0,1fr)_auto_112px_28px]" : "grid-cols-[16px_minmax(0,1fr)_auto_112px]"
        }`}
        state={state}
      >
        <AttachmentMedia className="aspect-auto w-4 rounded-none bg-transparent text-foreground-3 group-data-[state=error]/attachment:bg-transparent group-data-[state=error]/attachment:text-foreground-3">
          <FileTextIcon className="size-4" />
        </AttachmentMedia>
        <AttachmentContent className="flex items-baseline gap-2 leading-normal">
          <AttachmentTitle className="w-auto shimmer-none text-[13px]">
            <Tip text={file.name}>
              <span>{file.name}</span>
            </Tip>
          </AttachmentTitle>
          <AttachmentDescription className="mt-0 max-w-none shrink-0 overflow-visible leading-4 group-data-[state=error]/attachment:text-muted-foreground">
            {file.sizeLabel}
            {file.readers ? ` · ${file.readers}` : ""}
          </AttachmentDescription>
        </AttachmentContent>
        <Tip text={stageText}>
          <span className={`max-w-40 truncate text-xs leading-4 ${tone}`}>{stageText}</span>
        </Tip>
        <span aria-hidden="true" className="grid grid-cols-4 gap-[3px]">
          {STAGES.map((_, index) => (
            <span
              className="h-1 rounded-full"
              key={index}
              style={{ background: segmentColor(file.stage, index) }}
            />
          ))}
        </span>
        {removable ? (
          <AttachmentActions>
            <IconButton aria-label={`Remove ${file.name}`} onClick={() => onRemove(file.id)}>
              <XIcon className="size-3.5" />
            </IconButton>
          </AttachmentActions>
        ) : null}
      </Attachment>
    </li>
  );
}

type UploadProps = {
  files: UploadFileView[];
  scope: UploadScope;
  selectedGroups: string[];
  /** People who can sign in, or null when unknown: the label then names no number. */
  peopleCount: number | null;
  departments?: readonly string[];
  roles?: readonly string[];
  onScopeChange: (scope: UploadScope) => void;
  onToggleGroup: (group: string) => void;
  /** Called with only the files that passed type and size checks. */
  onFilesAdded: (files: File[]) => void;
  /** Called to drop a failed file from the list. */
  onRemoveFile?: (id: string) => void;
  /** The dates every file added from now on gets. */
  dates: DocumentDates;
  onDatesChange: (dates: DocumentDates) => void;
  /** Files waiting for an answer: they replace documents that have these other dates. */
  datesNeeded?: UploadDatesNeeded["datesNeeded"];
  onAnswerDates: (choice: ReplacedDatesChoice) => void;
  /** True once a file has started: its readers and dates can no longer change. */
  locked?: boolean;
  onCancel: () => void;
  onSubmit: () => void;
  /** The unanswered or requested question the upload is for, from Overview's Add document. */
  question?: string;
};

/** The upload in a window of its own, over Sources. */
export function UploadDialog(props: UploadProps) {
  return (
    <Dialog onClose={props.onCancel} top={96} width={560}>
      <DialogHeader className="h-14 flex-row items-center gap-0 pr-3 pl-6 text-left">
        <DialogTitle className="flex-1 text-lg leading-6 font-semibold tracking-[-0.01em]">Upload documents</DialogTitle>
        <DialogClose asChild>
          <IconButton aria-label="Close">
            <XIcon className="size-4" />
          </IconButton>
        </DialogClose>
      </DialogHeader>
      <UploadForm {...props} />
    </Dialog>
  );
}

/** What's inside that window, for a page that has its own heading and way back (Settings). */
export function UploadForm({
  files,
  scope,
  selectedGroups,
  peopleCount,
  departments = UPLOAD_DEPARTMENTS,
  roles = UPLOAD_ROLES,
  onScopeChange,
  onToggleGroup,
  onFilesAdded,
  onRemoveFile,
  dates,
  onDatesChange,
  datesNeeded,
  onAnswerDates,
  locked = false,
  onCancel,
  onSubmit,
  question,
}: UploadProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const datesRef = useRef<HTMLDivElement>(null);
  const [rejections, setRejections] = useState<string[]>([]);
  const [dragging, setDragging] = useState(false);

  const readyCount = files.filter((file) => file.stage === "ready").length;
  const allReady = files.length > 0 && readyCount === files.length;
  // Files waiting for an answer about dates haven't started: the dates it's about can still change.
  const datesFixed = locked && !datesNeeded;
  const groups = scope === "roles" ? roles : departments;

  /**
   * A half-typed date reads as empty, so a file started now would silently go without it. Says so and returns false.
   */
  function datesFinished(): boolean {
    if (!datesRef.current?.querySelector("input:invalid")) {
      return true;
    }
    setRejections(["Finish or clear the date you started, then try again."]);
    return false;
  }

  /** Picking readers starts the files that waited for them. */
  function pickReaders(pick: () => void) {
    if (files.length === 0) {
      pick();
    } else if (datesFinished()) {
      setRejections([]);
      pick();
    }
  }

  function receive(list: FileList | File[] | null | undefined) {
    const picked = Array.from(list ?? []);
    if (picked.length === 0 || !datesFinished()) {
      return;
    }
    const { accepted, rejections: rejected } = validateUploadFiles(
      picked,
      files.map((file) => file.name),
    );
    setRejections(rejected);
    if (accepted.length > 0) {
      onFilesAdded(accepted);
    }
  }

  function onDrop(event: DragEvent) {
    event.preventDefault();
    setDragging(false);
    receive(event.dataTransfer?.files);
  }

  function onZoneKey(event: KeyboardEvent) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      inputRef.current?.click();
    }
  }

  return (
    <>
      <div className="flex flex-col gap-5 px-6">
        {question ? (
          <p className="m-0 flex flex-col gap-0.5 rounded-card bg-fill px-3.5 py-2.5 text-[13px] leading-5">
            <span className="text-xs leading-4 text-muted-foreground">Question</span>
            <span className="text-foreground">{question}</span>
          </p>
        ) : null}
        {/* Above the drop zone: a dropped file starts at once, with the dates set by then. */}
        <div ref={datesRef}>
          <DateFields
            disabled={datesFixed}
            hint={datesFixed || datesNeeded ? undefined : "Optional. Set them before you add files: every file gets both."}
            onChange={onDatesChange}
            value={dates}
          />
        </div>

        <div
          className="ub-ring flex h-28 cursor-pointer flex-col items-center justify-center gap-1.5 rounded-card text-center"
          data-testid="dropzone"
          onClick={() => inputRef.current?.click()}
          onDragLeave={() => setDragging(false)}
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDrop={onDrop}
          onKeyDown={onZoneKey}
          role="button"
          style={{
            background: dragging ? "var(--border)" : "var(--fill)",
            boxShadow: "inset 0 0 0 1px var(--app-edge)",
          }}
          tabIndex={0}
        >
          <FileUpIcon className="size-5 text-foreground-3" />
          <span className="text-[13px]">
            Drop files here, or <span className="font-medium underline underline-offset-2">browse</span>
          </span>
          <span className="text-xs leading-4 text-muted-foreground">PDF, Word, Excel, CSV, images or Markdown, up to 25 MB each</span>
        </div>
        <input
          accept={UPLOAD_ACCEPTED_EXTENSIONS.join(",")}
          aria-label="Choose files"
          hidden
          multiple
          onChange={(event) => {
            receive(event.target.files);
            event.target.value = "";
          }}
          ref={inputRef}
          type="file"
        />

        {rejections.length > 0 ? (
          <ul className="flex flex-col gap-1 text-xs leading-4 text-destructive" role="alert">
            {rejections.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        ) : null}

        {datesNeeded ? <DatesQuestion dates={dates} files={datesNeeded} onAnswer={(choice) => (datesFinished() ? onAnswerDates(choice) : undefined)} /> : null}

        {files.length > 0 ? (
          <ul aria-label="Files" className="flex flex-col">
            {files.map((file) => (
              <FileRow file={file} key={file.id} onRemove={onRemoveFile} />
            ))}
          </ul>
        ) : null}

        <FieldSet className="gap-2.5">
          <FieldLegend className="mb-2.5 font-medium data-[variant=label]:text-[13px]" variant="label">
            Who can read these
          </FieldLegend>
          <div className="w-max">
            <Segmented
              label="Who can read these"
              onChange={(value) => pickReaders(() => onScopeChange(value as UploadScope))}
              options={locked ? SCOPES.map((option) => ({ ...option, disabled: true })) : SCOPES}
              value={scope}
            />
          </div>
          {scope === "everyone" ? (
            <span className="text-xs leading-4 text-muted-foreground">
              {peopleCount === null ? "Everyone" : `All ${peopleCount} people`} at <CompanyName />.
            </span>
          ) : (
            <FilterChipGroup
              disabled={locked}
              label={scope === "roles" ? "Roles" : "Departments"}
              onToggle={(group) => pickReaders(() => onToggleGroup(group))}
              options={groups}
              value={selectedGroups}
            />
          )}
        </FieldSet>

        {locked ? (
          <span className="-mt-3 text-xs leading-4 text-muted-foreground">
            {datesFixed ? "Readers and dates are fixed once a file starts uploading." : "Readers are fixed once a file is added."}
          </span>
        ) : null}

        <div className="flex items-start gap-2 text-[13px] leading-5 text-foreground-3">
          <LayersIcon className="mt-0.5 size-[15px] shrink-0" />
          <span>Files go into a draft. Nothing changes for readers until you promote it.</span>
        </div>
      </div>

      {files.some((file) => file.error === SESSION_ENDED) ? (
        <div className="px-6 pt-5">
          <ProblemAlert>{SESSION_ENDED}</ProblemAlert>
        </div>
      ) : null}
      <DialogFooter className="mt-1 items-center pt-5 pr-4 pb-4 pl-6">
        <span className="flex-1 text-xs leading-4 text-muted-foreground">
          {files.length > 0 ? `${readyCount} of ${files.length} ready` : ""}
        </span>
        <Button onClick={onCancel} size={36} variant="secondary">
          Cancel
        </Button>
        <Button disabled={!allReady} onClick={onSubmit} size={36} variant={allReady ? "primary" : "secondary"}>
          Add to draft
        </Button>
      </DialogFooter>
    </>
  );
}
