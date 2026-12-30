"use client";

import {
  createUploadAction,
  discardDraftAction,
  loadSourcesAction,
  promoteDraftAction,
  readDraftDocumentAction,
  reindexAction,
  removeDocumentAction,
  rerunChecksAction,
  rollbackAction,
  setDocumentReadersAction,
  uploadStatusAction,
} from "@/app/admin-sources-actions";
import {
  addFixAction,
  checkDocumentsAction,
  loadDraftCheckAction,
  notAConflictAction,
  replaceDocumentAction,
  suggestFixAction,
} from "@/app/admin-to-fix-actions";
import type { SourcesResponse } from "@/lib/contracts/sources";

import { SourcesWorkspace } from "./sources-workspace";
import { putFileToRoute } from "./upload-flow";

/** Binds the server actions and the browser upload so the server page stays a plain component. */
export function SourcesPageClient({
  initial,
  peopleTotal,
  initialUploadOpen,
  uploadQuestion,
}: {
  initial: SourcesResponse;
  /** People who can sign in, or null when the count couldn't be loaded. */
  peopleTotal: number | null;
  initialUploadOpen: boolean;
  uploadQuestion?: string;
}) {
  return (
    <SourcesWorkspace
      actions={{
        loadSources: loadSourcesAction,
        reindex: reindexAction,
        promoteDraft: promoteDraftAction,
        discardDraft: discardDraftAction,
        rerunChecks: rerunChecksAction,
        readDraftDocument: readDraftDocumentAction,
        removeDocument: removeDocumentAction,
        setDocumentReaders: setDocumentReadersAction,
        rollback: rollbackAction,
        createUpload: createUploadAction,
        uploadStatus: uploadStatusAction,
        putFile: putFileToRoute,
        loadDraftCheck: loadDraftCheckAction,
        startCheck: checkDocumentsAction,
        notAConflict: notAConflictAction,
        suggestFix: suggestFixAction,
        addFix: addFixAction,
        replaceDocument: replaceDocumentAction,
      }}
      initial={initial}
      initialUploadOpen={initialUploadOpen}
      uploadQuestion={uploadQuestion}
      peopleTotal={peopleTotal}
    />
  );
}
