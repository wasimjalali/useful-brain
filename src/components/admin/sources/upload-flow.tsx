"use client";

import { useEffect, useRef, useState } from "react";

import { problemText, SESSION_ENDED } from "@/components/auth/sign-in-again";
import { readersFor, type UploadFileView, type UploadScope, type UploadStage } from "@/lib/contracts/admin-manage-view";
import type { DocumentDates } from "@/lib/contracts/library";
import type {
  ReplacedDatesChoice,
  UploadDatesNeeded,
  UploadRequest,
  UploadResponse,
  UploadStatus,
} from "@/lib/contracts/sources";
import { rejectedAction, type ActionResult } from "@/lib/rag/app-errors";

import { UploadDialog, UploadForm } from "./upload-dialog";

const UPLOAD_POLL_MS = 1000;
/** Five minutes of polling. A file still working after that is left to the Sources page. */
export const UPLOAD_MAX_POLLS = 300;
const MAX_STATUS_FAILURES = 3;

export type UploadActions = {
  createUpload: (request: UploadRequest) => Promise<ActionResult<UploadResponse>>;
  uploadStatus: (batchId: string) => Promise<ActionResult<UploadStatus>>;
  /** Streams one file to /api/admin/uploads/:batchId/files/:fileId. */
  putFile: (batchId: string, fileId: string, file: File) => Promise<{ ok: true } | { ok: false; message: string }>;
};

function sizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

type Entry = {
  key: string;
  file: File;
  started: boolean;
  /** Its bytes reached the server. */
  sent?: boolean;
  readers?: string;
  note?: string;
  batchId?: string;
  fileId?: string;
  stage: UploadStage;
  error?: string;
  /** The server itself reported this file failed, so it holds nothing in the draft. */
  serverFailed?: boolean;
};

const STILL_PROCESSING = "Still processing, check Sources";
const STATUS_UNAVAILABLE = "Status unavailable, check Sources";

const ASKING = "Waiting for your answer";

/** A batch Brain created nothing for yet: its files replace documents whose dates differ. */
type DatesAsk = { pending: Entry[]; request: UploadRequest } & UploadDatesNeeded;

const isTerminal = (entry: Entry) => entry.stage === "ready" || entry.stage === "failed";

/**
 * A started file keeps the readers fixed unless it failed before reaching the
 * server, or the server said it failed. A failure seen only here (a refused
 * transfer whose bytes may still have landed) does not prove it left the draft.
 */
const holdsReaders = (entry: Entry) =>
  entry.started && (entry.stage !== "failed" || (entry.fileId !== undefined && !entry.serverFailed));

export function UploadFlow({
  actions,
  peopleCount,
  onClose,
  onAdded,
  onBatchSent,
  inPage = false,
  question,
}: {
  actions: UploadActions;
  /** People who can sign in, or null when unknown: the label then names no number. */
  peopleCount: number | null;
  /** The unanswered question this upload is for, shown as context. */
  question?: string;
  /** Closed without adding; `started` is true when a batch already created a draft. */
  onClose: (started: boolean) => void;
  onAdded: () => void;
  /** All files of a batch were sent, even if the dialog was closed meanwhile. */
  onBatchSent?: () => void;
  /** Without a window of its own: the page around it has the heading and the way back. */
  inPage?: boolean;
}) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [scope, setScope] = useState<UploadScope>("everyone");
  const [groups, setGroups] = useState<string[]>([]);
  const [dates, setDates] = useState<DocumentDates>({ effectiveDate: null, reviewBy: null });
  // Files added while a question is open are their own batch and can need their own answer: asked in turn.
  const [asks, setAsks] = useState<DatesAsk[]>([]);
  const entriesRef = useRef<Entry[]>([]);
  const mounted = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const failures = useRef(0);
  const polls = useRef(0);
  const polling = useRef(false);
  const actionsRef = useRef(actions);
  const batchSentRef = useRef(onBatchSent);

  useEffect(() => {
    actionsRef.current = actions;
    batchSentRef.current = onBatchSent;
  });

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (timer.current) {
        clearTimeout(timer.current);
        timer.current = null;
      }
    };
  }, []);

  function commit(next: Entry[]) {
    entriesRef.current = next;
    if (mounted.current) {
      setEntries(next);
    }
  }

  function patch(keys: string[], change: Partial<Entry> | ((entry: Entry) => Partial<Entry>)) {
    commit(
      entriesRef.current.map((entry) =>
        keys.includes(entry.key)
          ? { ...entry, ...(typeof change === "function" ? change(entry) : change) }
          : entry,
      ),
    );
  }

  function schedulePoll() {
    if (timer.current || !mounted.current) {
      return;
    }
    timer.current = setTimeout(() => {
      timer.current = null;
      void poll();
    }, UPLOAD_POLL_MS);
  }

  async function poll() {
    if (polling.current) {
      return;
    }
    polling.current = true;
    try {
      const open = entriesRef.current.filter((entry) => entry.batchId && entry.fileId && !isTerminal(entry));
      const batchIds = [...new Set(open.map((entry) => entry.batchId as string))];
      for (const batchId of batchIds) {
        const result = await actionsRef.current
          .uploadStatus(batchId)
          .catch((error: unknown) => rejectedAction("upload_status", error));
        if (!mounted.current) {
          return;
        }
        const keys = open.filter((entry) => entry.batchId === batchId).map((entry) => entry.key);
        if (!result.ok) {
          // A lost status read says nothing about the file: it keeps its stage
          // (and the readers stay locked) while polling goes on.
          failures.current += 1;
          if (failures.current >= MAX_STATUS_FAILURES) {
            patch(keys, (entry) => (isTerminal(entry) ? {} : { note: STATUS_UNAVAILABLE }));
          }
          continue;
        }
        failures.current = 0;
        const byFile = new Map(result.data.files.map((file) => [file.id, file]));
        patch(keys, (entry) => {
          const status = byFile.get(entry.fileId as string);
          return status && !isTerminal(entry)
            ? { stage: status.stage, error: status.errorMessage, note: undefined, serverFailed: status.stage === "failed" }
            : {};
        });
      }
      polls.current += 1;
      const stillOpen = entriesRef.current.some((entry) => entry.batchId && !isTerminal(entry));
      if (mounted.current && stillOpen) {
        if (polls.current >= UPLOAD_MAX_POLLS) {
          patch(
            entriesRef.current.filter((entry) => entry.batchId && !isTerminal(entry)).map((entry) => entry.key),
            { note: STILL_PROCESSING },
          );
        } else {
          schedulePoll();
        }
      }
    } finally {
      polling.current = false;
    }
  }

  async function sendBatch(pending: Entry[], request: UploadRequest) {
    const keys = pending.map((entry) => entry.key);
    polls.current = 0;
    const created = await actionsRef.current
      .createUpload(request)
      .catch((error: unknown) => rejectedAction("upload_create", error));
    if (!created.ok) {
      patch(keys, { stage: "failed", error: problemText(created.error) });
      return;
    }
    if ("datesNeeded" in created.data) {
      const { datesNeeded } = created.data;
      patch(keys, { note: ASKING });
      setAsks((list) => [...list, { pending, request, datesNeeded }]);
      return;
    }
    const { batchId, files } = created.data;
    pending.forEach((entry, index) => {
      const fileId = files[index]?.id;
      patch([entry.key], fileId ? { batchId, fileId } : { stage: "failed", error: "Couldn't start this file." });
    });
    // The transfers keep going if the dialog closes: the draft already exists and
    // a file that never gets its bytes would leave it building forever.
    for (const [index, entry] of pending.entries()) {
      const fileId = files[index]?.id;
      if (!fileId) {
        continue;
      }
      const sent = await actionsRef.current.putFile(batchId, fileId, entry.file);
      patch([entry.key], sent.ok ? { sent: true } : { stage: "failed", error: sent.message });
    }
    batchSentRef.current?.();
    schedulePoll();
  }

  /** The same request again, now saying which dates win. They may have changed since: Brain created nothing yet. */
  function answerDates(choice: ReplacedDatesChoice) {
    const [ask] = asks;
    if (!ask) {
      return;
    }
    setAsks((list) => list.filter((item) => item !== ask));
    patch(ask.pending.map((entry) => entry.key), { note: undefined });
    const { readers, idempotencyKey, files } = ask.request;
    void sendBatch(ask.pending, { readers, idempotencyKey, files, ...datesOf(), replacedDates: choice });
  }

  function datesOf(): Pick<UploadRequest, "dates"> {
    return dates.effectiveDate || dates.reviewBy ? { dates } : {};
  }

  function flush(nextScope: UploadScope, nextGroups: string[]) {
    const readers = readersFor(nextScope, nextGroups);
    const pending = entriesRef.current.filter((entry) => !entry.started);
    if (!readers || pending.length === 0) {
      return;
    }
    patch(pending.map((entry) => entry.key), {
      started: true,
      readers: nextScope === "everyone" ? "Everyone" : nextGroups.join(", "),
    });
    void sendBatch(pending, {
      readers,
      idempotencyKey: crypto.randomUUID(),
      files: pending.map((entry) => ({ name: entry.file.name, size: entry.file.size })),
      ...datesOf(),
    });
  }

  function addFiles(files: File[]) {
    commit([
      ...entriesRef.current,
      ...files.map((file) => ({ key: crypto.randomUUID(), file, started: false, stage: "parsing" as const })),
    ]);
    flush(scope, groups);
  }

  function removeEntry(key: string) {
    commit(entriesRef.current.filter((entry) => entry.key !== key));
  }

  function changeScope(next: UploadScope) {
    setScope(next);
    setGroups([]);
    flush(next, []);
  }

  function toggleGroup(group: string) {
    const next = groups.includes(group) ? groups.filter((item) => item !== group) : [...groups, group];
    setGroups(next);
    flush(scope, next);
  }

  const views: UploadFileView[] = entries.map((entry) => ({
    id: entry.key,
    name: entry.file.name,
    sizeLabel: sizeLabel(entry.file.size),
    stage: entry.stage,
    uploading: entry.started && !entry.sent,
    error: entry.error,
    readers: entry.readers,
    note: entry.note,
  }));
  const locked = entries.some(holdsReaders);

  const Upload = inPage ? UploadForm : UploadDialog;
  return (
    <Upload
      dates={dates}
      datesNeeded={asks[0]?.datesNeeded}
      files={views}
      locked={locked}
      onAnswerDates={answerDates}
      onCancel={() => onClose(entries.some((entry) => entry.batchId !== undefined))}
      onDatesChange={setDates}
      onFilesAdded={addFiles}
      onRemoveFile={removeEntry}
      onScopeChange={changeScope}
      onSubmit={onAdded}
      onToggleGroup={toggleGroup}
      peopleCount={peopleCount}
      question={question}
      scope={scope}
      selectedGroups={groups}
    />
  );
}

/** Browser-side PUT to the Next route, which streams the file on to Brain. */
export async function putFileToRoute(
  batchId: string,
  fileId: string,
  file: File,
): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    const response = await fetch(
      `/api/admin/uploads/${encodeURIComponent(batchId)}/files/${encodeURIComponent(fileId)}`,
      { method: "PUT", body: file, headers: { "content-type": "application/octet-stream" } },
    );
    if (response.ok) {
      return { ok: true };
    }
    if (response.status === 401) return { ok: false, message: SESSION_ENDED };
    const body: unknown = await response.json().catch(() => null);
    const message = body && typeof body === "object" ? (body as { message?: unknown }).message : null;
    return { ok: false, message: typeof message === "string" ? message : "The file couldn't be uploaded." };
  } catch {
    return { ok: false, message: "The file couldn't be uploaded. Check your connection." };
  }
}
