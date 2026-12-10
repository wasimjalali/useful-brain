# Admin: Sources and uploads

Part of the [feature map](../../FEATURE_MAP.md): read it for the entry format and the open gaps.

Sources: upload into a draft
  Path:     /admin/sources, Upload
  Selector: the upload dialog's file input
  Expected: files stream to R2 and join the one open draft generation; a duplicate in the draft is refused with a readable reason.
  Covered:  src/components/admin/sources/upload-dialog.test.tsx, src/components/admin/sources/sources-workspace.test.tsx,
            src/app/api/admin/uploads/[batchId]/files/[fileId]/route.test.ts, workers/brain/test/admin-sources.test.ts,
            src/lib/ingest/upload-validation.test.ts, workers/ingestion/test/workflow.test.ts

Sources: draft checks and promote
  Selector: buttons "Promote draft" and "Discard", progressbar "Embedding progress", radio group "Filter by status"
  Expected: the draft shows reconciliation and the retrieval and ACL guard; Promote is enabled only when both pass with 0 leaks; a failed draft leaves the active generation unchanged.
  Covered:  src/components/admin/sources/sources.test.tsx, src/components/admin/sources/sources-mappers.test.ts,
            workers/ingestion/test/draft-pipeline.test.ts, src/lib/store/generations.test.ts,
            src/lib/store/promote-auth.test.ts, workers/brain/test/promote-auth.test.ts
