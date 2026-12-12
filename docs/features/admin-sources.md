# Admin: Sources and uploads

Part of the [feature map](../../FEATURE_MAP.md): read it for the entry format and the open gaps.

Sources: upload into a draft
  Path:     /admin/sources, Upload
  Selector: the upload dialog's file input
  Expected: files stream to R2 and join the one open draft generation; a duplicate in the draft is refused with a readable reason. Each file row shows its state: Uploading until its bytes land, then its stage, then Ready or its error. Who can read is Everyone ("All N people at" the workspace's company name), or chosen departments or roles (arrows move between the Everyone, Departments and Roles options and pick one; between chips they move and Space picks); it's fixed once a file starts. Opened from Overview's Add document, the dialog also shows the unanswered question it came from.
  Covered:  src/components/admin/sources/upload-dialog.test.tsx, src/components/admin/sources/sources-workspace.test.tsx,
            src/app/api/admin/uploads/[batchId]/files/[fileId]/route.test.ts, workers/brain/test/admin-sources.test.ts,
            src/lib/ingest/upload-validation.test.ts, workers/ingestion/test/workflow.test.ts, e2e/admin.spec.ts

Sources: draft checks and promote
  Selector: buttons "Promote draft" and "Discard", progressbar "Embedding progress", radio group "Filter by status"
  Expected: a building draft shows the base Spinner (named "Building draft") and its embedding bar. The draft shows reconciliation and the retrieval and ACL guard; Promote is enabled only when both pass with 0 leaks; a failed draft leaves the active generation unchanged. Promote and Discard ask first in an alert dialog that starts on Cancel; Escape cancels and a click outside does nothing. In a draft a GitHub sync opened, every document from that repository must carry the readers the sync started with, or the draft fails with an ACL leak; uploads in the same draft and drafts with no sync aren't held to them. A sync that only removes files still counts as a change, so its draft doesn't fail as adding nothing.
  Covered:  src/components/admin/sources/sources.test.tsx, src/components/admin/sources/sources-mappers.test.ts,
            src/components/admin/sources/confirm-dialog.test.tsx, src/components/admin/sources/sources-workspace.test.tsx,
            workers/ingestion/test/draft-pipeline.test.ts, workers/ingestion/test/connector-sync.test.ts, src/lib/store/generations.test.ts,
            src/lib/store/promote-auth.test.ts, workers/brain/test/promote-auth.test.ts, e2e/admin.spec.ts, e2e/visual.spec.ts

Sources: a synced GitHub draft
  Path:     /admin/sources, after Settings, GitHub, Sync now
  Selector: the documents table's file line ("owner/repo · path")
  Expected: a sync opens its own draft, only when no draft is open, and fails with nothing written if a promotion lands first. Changed files join it as one batch with the connector's readers, unchanged files are skipped and files gone from a complete listing are removed. Each synced document names its repository; uploads don't. Any failure after the sync opened its draft fails the draft, so a draft never mixes two commits; discard it and sync again. Finalize waits for a running sync, and discarding the draft ends the sync. A sync that dies is failed at its two-hour deadline by scheduled maintenance, which also republishes a sync job that never reached the queue.
  Covered:  workers/ingestion/test/connector-sync.test.ts, workers/ingestion/test/draft-pipeline.test.ts,
            workers/brain/test/admin-sources.test.ts, src/components/admin/sources/sources-mappers.test.ts
