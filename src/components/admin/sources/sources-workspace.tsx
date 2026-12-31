"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { ProblemAlert } from "@/components/auth/problem-alert";
import { problemText } from "@/components/auth/sign-in-again";
import type { PastGenerationView, SourceFilter, SourceRowView } from "@/lib/contracts/admin-manage-view";
import type {
  DocumentChangeResponse,
  DraftActionResponse,
  DraftDocumentResponse,
  ReindexResponse,
  RollbackResponse,
  SourcesResponse,
  UploadReaders,
} from "@/lib/contracts/sources";
import type { DocumentDates } from "@/lib/contracts/library";
import { rejectedAction, type ActionResult } from "@/lib/rag/app-errors";

import { DocumentPanel } from "@/components/chat/evidence/document-panel";
import { fetchDocumentReader, fetchReaderIndex } from "@/components/chat/late-parts";
import { markPagesChanged } from "@/components/shell/page-freshness";

import { ConfirmDialog } from "./confirm-dialog";
import { DraftCheck, type DraftCheckActions } from "./draft-check";
import { ReadersDialog } from "./readers-dialog";
import { filterRows, mapSources } from "./sources-mappers";
import { SourcesView } from "./sources-view";
import { UploadFlow, type UploadActions } from "./upload-flow";

export const SOURCES_POLL_MS = 2000;
/** 30 minutes of polling at 2s. A draft still building after that needs a manual refresh. */
export const SOURCES_MAX_POLLS = 900;

export type SourcesActions = UploadActions & DraftCheckActions & {
  loadSources: () => Promise<ActionResult<SourcesResponse>>;
  reindex: () => Promise<ActionResult<ReindexResponse>>;
  promoteDraft: (generationId: string, revision: number) => Promise<ActionResult<DraftActionResponse>>;
  discardDraft: (generationId: string, revision: number) => Promise<ActionResult<DraftActionResponse>>;
  rerunChecks: (generationId: string) => Promise<ActionResult<DraftActionResponse>>;
  readDraftDocument: (generationId: string, documentId: string) => Promise<ActionResult<DraftDocumentResponse>>;
  removeDocument: (documentId: string) => Promise<ActionResult<DocumentChangeResponse>>;
  setDocumentReaders: (
    documentId: string,
    readers: UploadReaders,
    dates?: DocumentDates,
  ) => Promise<ActionResult<DocumentChangeResponse>>;
  rollback: (generationId: string) => Promise<ActionResult<RollbackResponse>>;
};

const LOAD_REJECTED_MESSAGE = "Couldn't load the latest sources.";

/** Reads Sources. A call that never reaches the server (offline, a deploy) fails like a refused one. */
function load(actions: SourcesActions): Promise<ActionResult<SourcesResponse>> {
  return actions.loadSources().catch((error: unknown) => {
    console.error("sources_load_rejected", error);
    return { ok: false, error: { code: "INTERNAL_ERROR", message: LOAD_REJECTED_MESSAGE, retryable: true } };
  });
}

type Confirm =
  /** The draft as the admin saw it when the question opened. */
  | { kind: "promote" | "discard"; draft: { id: string; revision: number } }
  | { kind: "reindex" }
  | { kind: "remove"; row: SourceRowView }
  | { kind: "rollback"; generation: PastGenerationView }
  | null;

type OpenDocument = {
  id: string;
  title: string;
  /** Set for a file of the open draft: which draft, when the file was last read, and how to read its text there. */
  draft?: { id: string; updatedAt: number; read: () => Promise<ActionResult<DraftDocumentResponse>> };
};

export function SourcesWorkspace({
  initial,
  peopleTotal,
  actions,
  initialUploadOpen = false,
  uploadQuestion,
}: {
  initial: SourcesResponse;
  /** People who can sign in, or null when the count couldn't be loaded. */
  peopleTotal: number | null;
  actions: SourcesActions;
  initialUploadOpen?: boolean;
  /** The unanswered question the first upload is for, from Overview. */
  uploadQuestion?: string;
}) {
  const router = useRouter();
  const [data, setData] = useState(initial);
  // A refresh of the page (it was painted from the browser's cache, or something changed here) brings newer data.
  const [seenInitial, setSeenInitial] = useState(initial);
  const [filter, setFilter] = useState<SourceFilter>("all");
  const [query, setQuery] = useState("");
  const [uploadOpen, setUploadOpen] = useState(initialUploadOpen);
  // The document open in the reader beside the table.
  const [openDoc, setOpenDoc] = useState<OpenDocument | null>(null);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [readersOf, setReadersOf] = useState<SourceRowView | null>(null);
  const [busy, setBusy] = useState(false);
  // Two states, so neither hides the other: why the admin's step failed, and why the page couldn't be read again.
  // A successful read clears only the second.
  const [stepError, setStepError] = useState<string | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [retryToken, setRetryToken] = useState(0);
  if (initial !== seenInitial) {
    setSeenInitial(initial);
    setData(initial);
    setReadError(null);
    // A poll that failed stopped the polling.
    setRetryToken((token) => token + 1);
  }
  const actionsRef = useRef(actions);
  const busyRef = useRef(false);
  // A change whose reload failed still has the other kept pages to refresh.
  const refreshOwed = useRef(false);

  // The reader's code, fetched once the page is idle so a first open doesn't wait. Safari has no requestIdleCallback.
  useEffect(() => {
    const warm = () =>
      void Promise.all([fetchDocumentReader(), fetchReaderIndex()]).catch((error: unknown) => {
        console.warn("Useful Brain: fetching the reader early failed; it loads again when it's opened.", error);
      });
    if (window.requestIdleCallback) window.requestIdleCallback(warm, { timeout: 2000 });
    else setTimeout(warm, 200);
  }, []);

  useEffect(() => {
    actionsRef.current = actions;
  });

  const model = useMemo(() => mapSources(data), [data]);
  const rows = useMemo(() => filterRows(model.rows, filter, query), [model.rows, filter, query]);
  const draftState = data.draft?.state;
  // A draft's text goes away with the draft (promoted or discarded), and when its file is gone or was read again.
  const openDraft = openDoc?.draft;
  const stale =
    openDraft &&
    !(
      openDraft.id === data.draft?.id &&
      data.documents.some((file) => file.id === openDoc.id && file.draftReady && file.updatedAt === openDraft.updatedAt)
    );
  const shownDoc = stale ? null : openDoc;
  const polling = draftState === "building" || draftState === "checking";

  // Shows a successful read. Stable, so the polling effect can use it.
  const apply = useCallback(
    (next: SourcesResponse) => {
      setData(next);
      setReadError(null);
      if (refreshOwed.current) {
        refreshOwed.current = false;
        router.refresh();
      }
    },
    [router],
  );

  useEffect(() => {
    if (!polling) {
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let polls = 0;
    const next = () => {
      timer = setTimeout(async () => {
        const result = await load(actionsRef.current);
        if (cancelled) {
          return;
        }
        polls += 1;
        if (!result.ok) {
          setReadError(problemText(result.error));
          return;
        }
        apply(result.data);
        // Overview shows the draft too.
        markPagesChanged();
        const state = result.data.draft?.state;
        if ((state === "building" || state === "checking") && polls < SOURCES_MAX_POLLS) {
          next();
        }
      }, SOURCES_POLL_MS);
    };
    next();
    return () => {
      cancelled = true;
      if (timer) {
        clearTimeout(timer);
      }
    };
  }, [apply, polling, retryToken]);

  async function reload(): Promise<void> {
    const result = await load(actionsRef.current);
    if (!result.ok) {
      setReadError(problemText(result.error));
      return;
    }
    apply(result.data);
    // A poll that failed stopped the polling.
    setRetryToken((token) => token + 1);
  }

  /**
   * After a change: marks the other kept pages to be read again, in case the admin leaves before a read works, reads
   * this page again, then refreshes Overview, the Library and Activity, whose kept pages show it
   * too. Only once a read works: a refresh that can't fetch becomes a full page load, which offline replaces the page.
   */
  async function reloadChanged() {
    markPagesChanged();
    refreshOwed.current = true;
    await reload();
  }

  async function run(work: () => Promise<ActionResult<unknown>>): Promise<boolean> {
    if (busyRef.current) {
      return false;
    }
    busyRef.current = true;
    setBusy(true);
    setStepError(null);
    try {
      const result = await work().catch((error: unknown) => rejectedAction("sources_change", error));
      if (!result.ok) {
        setStepError(problemText(result.error));
        return false;
      }
      await reloadChanged();
      return true;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  function open(row: SourceRowView) {
    const draftId = data.draft?.id;
    const file = data.documents.find((document) => document.id === row.id && document.draftReady);
    setOpenDoc({
      id: row.id,
      title: row.title ?? "",
      ...(draftId && file
        ? { draft: { id: draftId, updatedAt: file.updatedAt, read: () => actions.readDraftDocument(draftId, row.id) } }
        : {}),
    });
  }

  function askAboutDraft(kind: "promote" | "discard") {
    if (data.draft) setConfirm({ kind, draft: { id: data.draft.id, revision: data.draft.revision } });
  }

  function work(step: NonNullable<Confirm>): () => Promise<ActionResult<unknown>> {
    switch (step.kind) {
      case "promote":
        return () => actions.promoteDraft(step.draft.id, step.draft.revision);
      case "discard":
        return () => actions.discardDraft(step.draft.id, step.draft.revision);
      case "reindex":
        return () => actions.reindex();
      case "remove":
        return () => actions.removeDocument(step.row.id);
      case "rollback":
        return () => actions.rollback(step.generation.id);
    }
  }

  async function confirmed() {
    // A refused step may mean the draft, or the generation to go back to, isn't what this page shows any more, so it's
    // read again.
    if (confirm && !(await run(work(confirm))) && ("draft" in confirm || confirm.kind === "rollback")) {
      await reload();
    }
    setConfirm(null);
  }

  async function saveReaders(readers: UploadReaders, dates?: DocumentDates) {
    const row = readersOf;
    if (row && (await run(() => actions.setDocumentReaders(row.id, readers, dates)))) {
      setReadersOf(null);
    }
  }

  async function uploadClosed(started: boolean) {
    setUploadOpen(false);
    if (started) await reloadChanged();
  }

  return (
    <>
      {shownDoc ? (
        <DocumentPanel
          documentId={shownDoc.id}
          key={`${shownDoc.draft?.id ?? "live"}:${shownDoc.id}`}
          onClose={() => setOpenDoc(null)}
          readDraft={shownDoc.draft?.read}
          title={shownDoc.title}
        />
      ) : null}
      <SourcesView
        active={model.active}
        busy={busy}
        counts={model.counts}
        draft={model.draft}
        draftCheck={
          data.draft?.kind === "upload" && draftState === "checks_passed" ? (
            <DraftCheck actions={actions} draftId={data.draft.id} onDraftChanged={() => void reload()} />
          ) : undefined
        }
        filter={filter}
        notice={
          stepError || readError ? (
            <div className="flex flex-col gap-2">
              {/* Said once when both failed for the same reason, such as an ended session. */}
              {stepError && stepError !== readError ? <ProblemAlert>{stepError}</ProblemAlert> : null}
              {readError ? (
                <ProblemAlert
                  action={{
                    label: "Retry",
                    onClick: () => {
                      setReadError(null);
                      // A polling page reads again on its next turn; any other has nothing that would.
                      if (polling) setRetryToken((token) => token + 1);
                      else void reload();
                    },
                  }}
                >
                  {readError}
                </ProblemAlert>
              ) : null}
            </div>
          ) : undefined
        }
        draftHistory={model.draftHistory}
        onChangeReaders={(row) => {
          setStepError(null);
          setReadersOf(row);
        }}
        onDiscard={() => askAboutDraft("discard")}
        onFilterChange={setFilter}
        onPromote={() => askAboutDraft("promote")}
        onQueryChange={setQuery}
        onReindex={() => setConfirm({ kind: "reindex" })}
        onRemove={(row) => setConfirm({ kind: "remove", row })}
        onRerunChecks={() => {
          const id = data.draft?.id;
          if (id) void run(() => actions.rerunChecks(id));
        }}
        onOpen={open}
        onRollback={(generation) => setConfirm({ kind: "rollback", generation })}
        openId={shownDoc?.id ?? null}
        onUpload={() => setUploadOpen(true)}
        pastGenerations={model.pastGenerations}
        query={query}
        rows={rows}
        syncHistory={model.syncHistory}
      />
      {confirm ? (
        <StepDialog
          busy={busy}
          draftOpen={data.draft !== null}
          onCancel={() => setConfirm(null)}
          onConfirm={() => void confirmed()}
          step={confirm}
        />
      ) : null}
      {readersOf?.changeableReaders ? (
        <ReadersDialog
          busy={busy}
          error={stepError}
          initial={readersOf.changeableReaders}
          initialDates={readersOf.dates}
          onClose={() => setReadersOf(null)}
          onSave={(readers, dates) => void saveReaders(readers, dates)}
          peopleCount={peopleTotal}
          title={readersOf.title ?? "this document"}
        />
      ) : null}
      {uploadOpen ? (
        <UploadFlow
          actions={actions}
          onAdded={() => void uploadClosed(true)}
          onBatchSent={() => void reload()}
          onClose={(started) => void uploadClosed(started)}
          peopleCount={peopleTotal}
          question={uploadQuestion}
        />
      ) : null}
    </>
  );
}

/** What a rollback does, naming what it undoes: deleted documents return and changed readers revert. */
function rollbackBody({ liveLabel, comesBack, readersChanged }: PastGenerationView): string {
  const was = liveLabel.replace(/^Live/, "live").replace(/^Replaced/, "replaced");
  return [
    `Readers switch back to the generation that was ${was}.`,
    comesBack === 1 && "1 document deleted since then comes back.",
    comesBack > 1 && `${comesBack} documents deleted since then come back.`,
    readersChanged === 1 && "1 document gets its old readers back.",
    readersChanged > 1 && `${readersChanged} documents get their old readers back.`,
    "The current generation stays available to roll back to.",
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * What each step asks before it runs. Re-index and roll back can't run while a draft is open, so for those the
 * window explains what to do first instead of offering a step the server would refuse.
 */
function StepDialog({
  step,
  draftOpen,
  busy,
  onConfirm,
  onCancel,
}: {
  step: NonNullable<Confirm>;
  draftOpen: boolean;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const shared = { busy, onCancel, onConfirm };
  switch (step.kind) {
    case "promote":
      return (
        <ConfirmDialog
          {...shared}
          body="Readers switch to this draft right away. The current generation stays available for rollback."
          confirmLabel="Promote"
          title="Promote draft"
        />
      );
    case "discard":
      return (
        <ConfirmDialog
          {...shared}
          body="The draft and the files in it are deleted. Readers aren't affected."
          confirmLabel="Discard"
          title="Discard draft"
        />
      );
    case "reindex":
      return draftOpen ? (
        <ConfirmDialog
          {...shared}
          body="A re-index builds a new draft, and only one draft can be open. Promote or discard the open draft first."
          title="A draft is open"
        />
      ) : (
        <ConfirmDialog
          {...shared}
          body="Every document is embedded again into a new draft. Readers keep the current generation until you promote it."
          confirmLabel="Re-index"
          title="Re-index all documents"
        />
      );
    case "remove":
      return (
        <ConfirmDialog
          {...shared}
          body={`${step.row.title ?? "The document"} is removed in a draft. Readers keep it until you promote the draft.`}
          confirmLabel="Delete"
          title="Delete document"
        />
      );
    case "rollback":
      return draftOpen ? (
        <ConfirmDialog
          {...shared}
          body="Rolling back changes what readers see, so it waits for the open draft. Promote or discard it first."
          title="A draft is open"
        />
      ) : (
        <ConfirmDialog
          {...shared}
          body={rollbackBody(step.generation)}
          confirmLabel="Roll back"
          title="Roll back"
        />
      );
  }
}
