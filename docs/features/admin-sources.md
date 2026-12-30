# Admin: Sources and uploads

Part of the [feature map](../../FEATURE_MAP.md): read it for the entry format and the open gaps.

Sources: upload into a draft
  Path:     /admin/sources, Upload
  Selector: the upload dialog's file input
  Expected: files stream to R2 and join the one open draft generation; a duplicate in the draft is refused with a readable reason.
            Each file row shows its state: Uploading until its bytes land, then its stage, then Ready or its error. The optional Dates, Effective and Review by, sit above the drop zone, because a dropped file starts at once: one pair for every file added after them, on the browser's own date input. Who can read is Everyone ("All N people at" the workspace's company name, N counting people who can sign in; "Everyone at" when that count couldn't load, and the page still opens; the count is its own small read, so Sources never waits on the People list), or chosen departments or roles: a chip for every department and every role Brain accepts as a reader (`DOCUMENT_READER_ROLES`, Executives and IT admins included), named as groups (arrows move between the Everyone, Departments and Roles options and pick one; between chips they move and Space picks); it's fixed once a file starts, and so are the dates. A half-typed date starts nothing and says to finish or clear it.
            Opened from To fix's Add document, the dialog also shows the unanswered question it came from.
            Each date is a real YYYY-MM-DD day, and a retry with another date is refused. When a file would change the dates of the live document it replaces, nothing is created and the server answers with the old dates; the dialog then asks once for the batch, over the file list: it names each such file with its old dates, says what Replace does with the dates set above, which can still change until the answer, and the files say "Waiting for your answer". "Keep dates" leaves each replaced document its old dates, "Replace dates" gives it the batch's (clearing any not set), and either sends the request again with the dates as they are now and the same idempotency key. Cancel uploads none of them. Files added before the answer are a batch of their own, asked about next.
  Covered:  src/components/admin/sources/upload-dialog.test.tsx, src/components/admin/sources/sources-workspace.test.tsx,
            src/app/api/admin/uploads/[batchId]/files/[fileId]/route.test.ts, workers/brain/test/admin-sources.test.ts,
            src/lib/ingest/upload-validation.test.ts, workers/ingestion/test/workflow.test.ts, e2e/admin.spec.ts,
            src/app/(app)/admin/sources/page.test.tsx, src/lib/contracts/admin-manage-view.test.ts

Sources: what an upload can be
  Path:     /admin/sources, Upload
  Selector: the upload dialog's file input (its accept list and the "PDF, Word, Excel, CSV, images or Markdown" note)
  Expected: PDF, Word (DOCX), Excel (XLSX), CSV, PNG, JPEG, WebP, Markdown and plain text, up to 25 MB each. A spreadsheet is indexed as one line per row that names each column ("SKU: HUB-PRO; Product: Hub Professional; ..."), one section per visible sheet, with dates and percentages as Excel shows them; hidden sheets are left out.
  An image, and any PDF page with no text layer (a scan, whether it's drawn as an image, a black-and-white ImageMask or an inline image), is read by the vision model (decision 0009): the text exactly, tables as tables and an org chart's reporting lines. A scan cut into strips, vertical slices or tiles (up to 2 points apart) is joined and read as one page, in colour if any piece is.
  Tiles drawn further apart are joined too, with the gaps left white, when at least 9 of them make up the whole page as a regular grid with at least half its places filled: in line, equally spaced (at most half a tile apart), of one size (the last row and column may be smaller) and at most 512 x 512 pixels each. That's done on a page whose tiles can't be read one by one, or where some would be left out, every place in the grid has a tile and the whole is at most 2,048 pixels long and wide; and on any page in a file with too many pictures otherwise. So separate photos are read one by one. A page with a few characters of text, like a stamp or page number, keeps them beside what's read.
  A compact scan in layers (text over colours) is read from the layer with the most pixels, also when each layer is cut into slices in different places. When a page holds several separate pictures, the largest is read and any at least a quarter of its size. That includes one drawn over a larger one, like a screenshot on a slide's background. Pages side by side are each read alone. Only narrow slices (under 0.4 as wide as they're high) are joined sideways.
  A page with no text whose scan can't be read, or a file that needs more than 60 pictures read (20 scanned pages with two photos each), fails the whole file ("A scanned page in this PDF couldn't be read, or is in too many pieces"), so the other pages never pass for the whole document. Every page's pictures are counted before the first model call, and they're read two at a time, in the page's order. Pages with no text come first, so a captioned page only gets its pictures read when there's room left. Images can be up to 10 MB ("Images can be up to 10 MB"). A PDF with more than 20 scanned pages (an image and no text at all, even behind a typed cover sheet) fails with "This PDF has more than 20 scanned pages" before any model call; blank pages don't count, and a photo slide deck with a title on each page keeps its text.
  A PDF page image can be up to 12 megapixels (12.2 million pixels, so a standard 4032 x 3024 phone photo is read), and a page's images up to 24.4 million together. What they take to decode has to fit in the reader's memory too, about 109 MB less twice the file's size: 3 bytes a pixel, or more when they're stored at 16 bits a colour or packed as differences between rows. So two 12 megapixel photos on one page are over the limit.
  A picture's mask is left out and doesn't count, because what's see-through is never sent: a compact scan with a 600 dpi mask is read at its colour page's own size. Only a picture that was blended with a colour (a matte) keeps its mask, when that's the same size.
  All of it is checked before the page is read, for images whose size is in the file's plain bytes. A page with no text that is over a limit fails the file with "a PDF page image up to 12 megapixels" before any model call, also when other pages have text. A captioned photo slide or a typed page with such a photo keeps its text and the photo goes unread.
  A PDF can have up to 2,000 pages. Most PDFs that are far too large once unpacked are caught before they're read, and fail with a size message.
  CSV can be UTF-8, UTF-16 or Excel's Windows export. A file whose bytes aren't the type its name says fails as damaged, before any model call.
  Covered:  src/lib/ingest/extract-formats.test.ts, src/lib/ingest/pdf-pages.test.ts, src/lib/ingest/pdf-pictures.test.ts, workers/ingestion/test/extract.test.ts, src/components/admin/sources/upload-dialog.test.tsx

Sources: draft checks and promote
  Selector: buttons "Promote draft" and "Discard", progressbar "Embedding progress", radio group "Filter by status" (while a draft or failed document exists)
  Expected: the generation card opens with one line on where the corpus stands: "All documents are live", "No documents are live yet" or the draft's state ("Building a draft", "Building a re-index draft", "Checking the draft" (usually within 5 minutes), "A draft is ready to promote", "The draft can't go live", "The draft's checks are paused"), then what it means for readers. While a draft waits, chat keeps answering from the live documents, for admins too.
            An upload draft keeps taking files, deletions and reader or date changes until it's promoted or discarded (decision 0018). One that lands while the draft is being checked, or after it passed, sends it back to building: its old check result is gone, Promote is off and the checks run again over everything in it. A refused change leaves a checked draft as it was.
            The draft says what it holds: "2 documents, 14 chunks", "1 deleted", "1 with new readers or dates".
            A building draft shows the base Spinner (named "Building draft") and its embedding bar, when it has text to embed. Once embedded, it shows a spinner and "Running checks" until they finish. The active generation's id, promotion date, documents, chunks and retrieval sit under it; in a narrow window they and the draft's buttons wrap inside the card. In the table only a draft or failed document carries its status, beside its title; with every document live there is no status filter. The draft shows reconciliation and the retrieval and ACL guard (a passed draft reads e.g. "live recall 0.87 (floor 0.85)", rounded down); Promote is enabled only when both pass with 0 leaks; a failed draft leaves the active generation unchanged.
            Promote and Discard ask first in an alert dialog that starts on Cancel; Escape cancels and a click outside does nothing. In a draft a GitHub sync opened, every document from that repository must carry the readers the sync started with, or the draft fails with an ACL leak; uploads in the same draft and drafts with no sync aren't held to them. A sync that only removes files still counts as a change, so its draft doesn't fail as adding nothing. Reconciliation waits up to about 20 minutes for the index (waits from 5 s to 3 min); if it's still behind, "Re-run checks" reruns reconciliation and the ACL guard without embedding (re-applying new readers the index missed).
            Every check run counts toward the day's 10, whichever draft it's for: a re-run, and each run of a draft that changed and was checked again. Past that, a changed draft's checks wait for the next day and a re-run is refused with "Today's checks are used up. Try again tomorrow." They act on the draft as this page showed it: if someone changed it since, even with its checks passed again, both are refused, the page shows the new draft and nothing goes live or is lost.
  Covered:  src/components/admin/sources/sources.test.tsx, src/components/admin/sources/sources-mappers.test.ts,
            src/components/admin/sources/confirm-dialog.test.tsx, src/components/admin/sources/sources-workspace.test.tsx,
            workers/ingestion/test/draft-pipeline.test.ts, workers/ingestion/test/connector-sync.test.ts, src/lib/store/generations.test.ts,
            src/lib/store/promote-auth.test.ts, workers/brain/test/promote-auth.test.ts, workers/brain/test/admin-sources.test.ts,
            workers/ingestion/test/workflow.test.ts, e2e/admin.spec.ts, e2e/visual.spec.ts

Sources: read a document
  Path:     /admin/sources, an active document's title
  Selector: a row's title button, complementary "Document"
  Expected: the reader's code isn't in the page's first load; it's fetched once the page is idle. An active document's title opens it in the reader beside the table (the same reader as chat, with the admin-only Index when expanded, and no Copy link: no Sources URL reopens a document); the open row is marked. Narrowed by the docked reader, the table gives up Department, Chunks and Updated under 64rem of its own width, then Who can read under 42rem, so every title, and a status beside it, stays readable and clickable, at the reader's default width and its narrowest. Close puts focus back on the title. The document is read with the admin's own read rights, since the admin role grants none: one they can't read says "This document isn't available". A private document, a failed one and a draft file that isn't read yet have no title button.
  Covered:  src/components/admin/sources/sources.test.tsx, src/components/chat/evidence/document-panel.test.tsx,
            src/components/admin/sources/sources-first-load.test.ts, e2e/admin.spec.ts, e2e/visual.spec.ts

Sources: read a draft file's text before promoting
  Path:     /admin/sources, a draft file's title
  Selector: a Draft row's title button, complementary "Document"
  Expected: once a file in the open draft has been read, its title opens the text in the same reader, whole and in the document's order (a scan above all). Markdown is drawn, not shown as its source. What Markdown would hide, a link's definition or a note nothing refers to, shows as it's written. A heading with nothing under it says "Not searched", since search never finds a heading alone. The text is drawn as the Library draws a document, never as HTML. There's no Ask about this and no Download original, since both work on live documents.
            Only an admin who is among the file's readers sees the text: the admin role grants no read rights. Any other admin sees "The text is only shown to this file's readers", and the server sends nothing else. View as doesn't change this: it only applies to a question in chat, so the admin's own rights count here.
            The reader closes when the draft is promoted or discarded, and when the file leaves it or is read again. A file that isn't read yet, a failed one and a file of a closed draft can't be opened.
  Covered:  workers/brain/test/admin-sources.test.ts, workers/brain/test/admin-whoami.test.ts, workers/brain/test/admin-people.test.ts,
            src/components/admin/sources/sources.test.tsx, src/components/admin/sources/sources-workspace.test.tsx,
            src/components/chat/evidence/document-panel.test.tsx

Sources: delete a document or edit its readers and dates
  Path:     /admin/sources, a document row's actions
  Selector: buttons "Delete <title>" and "Edit readers and dates of <title>", dialog "Edit readers and dates of <title>", fields "Effective" and "Review by", button "Save changes"
  Expected: both show on hover for uploaded documents in the active generation; private and synced documents have none (a synced one is changed in GitHub or Google Drive, then synced). Once a Drive folder is disconnected, its documents get both. Delete asks first. Each opens or joins the one upload draft and changes only the draft's rows: a deleted document leaves the draft, and new readers rewrite its chunks, their ACL group and its vectors' metadata, without embedding again (values come from the live vectors when the draft's copies aren't visible yet). Readers keep the active generation until the draft passes reconciliation and the ACL guard (0 leaks) and is promoted; a reader change that leaks blocks Promote. The dialog shows every current reader as a picked chip, so saving never drops one.
            The dialog also starts from the document's Effective and Review by dates and sets or clears them; dates left as they are aren't sent. Save changes waits for a change to either. The row then reads "Removed in the draft" or "New readers or dates in the draft". A document past its Review by date says "Review overdue" on its row's second line, before the file name or the pending change, at every table width. It's due on that day and overdue from the next, by the UTC day (`src/lib/document-dates.ts`, shared with the quote card and the reader). A second change to the same document in the same draft is refused with a readable reason, and so is one while a re-index draft is open.
  Covered:  src/components/admin/sources/sources-workspace.test.tsx, src/components/admin/sources/sources-mappers.test.ts,
            src/components/admin/admin-table-weight.test.tsx, workers/brain/test/admin-sources.test.ts,
            workers/brain/test/demo-mode.test.ts, workers/ingestion/test/workflow.test.ts,
            src/components/admin/sources/readers-dialog.test.tsx, src/components/admin/sources/sources.test.tsx,
            src/lib/document-dates.test.ts, src/lib/contracts/admin-manage-view.test.ts

Sources: re-index, roll back and history
  Path:     /admin/sources, Re-index; Past generations, Roll back; Past drafts; Past syncs
  Selector: button "Re-index", button "Past generations" (opens the region of that name with its "Roll back" buttons), regions "Past drafts" and "Past syncs"
  Expected: Re-index asks first; with a draft open it explains that the draft must be promoted or discarded instead of starting. It reads each document's stored text, not the file again, except that a picture's text (by file name) gets bare "a | b" rows written as tables. Past generations, folded in the generation card, lists the generations that were live before, newest first, with no ids: when each was live, its documents and chunks and who promoted it. Roll back asks first, naming how many documents deleted since then come back and how many get their old readers back, moves readers back to that generation (its documents' dates with it) and keeps the current one to roll back to. A re-index keeps every document's dates. It is refused while a draft is open, for a generation that was never live, and when that generation's vectors are gone (re-index instead).
            Past drafts shows each closed draft with Promoted, Discarded or Failed and its check code; Past syncs lists GitHub's and Google Drive's syncs together, newest first (20 at most), each naming its repository or folder, with the status and error words Settings uses (a Drive folder that is no longer shared points to Settings, Connectors for the address). Upload, promote, discard, re-index, delete, reader changes, re-run checks and roll back each write one audit row in the corpus database, in the same batch as the change; Activity's Admin changes shows them.
  Covered:  src/components/admin/sources/sources-workspace.test.tsx, src/components/admin/sources/sources-mappers.test.ts,
            src/components/admin/sources/confirm-dialog.test.tsx, workers/brain/test/admin-sources.test.ts,
            workers/brain/test/demo-mode.test.ts, src/lib/store/generations.test.ts

Sources: a poll or reload that can't reach the server
  Path:     /admin/sources
  Selector: the alert's button "Retry"
  Expected: when reading Sources again is refused, or never reaches the server (offline, a deploy: "Couldn't load the latest sources."), an inline alert says why with Retry. The page stays; after a change, Overview, the Library and Activity are refreshed only once a read works.
            Retry reads again, and a building or checking draft goes on updating. A failed step's message and a failed read's show side by side. Any later successful read clears only the read's. Leaving Sources before a read works still leaves the other pages to be read again. An open upload window keeps asking for its files' stages through a lost connection.
            In the reader beside a table (Sources, the Library, To fix), code that can't be fetched closes only the panel, with a toast.
  Covered:  src/components/admin/sources/sources-workspace.test.tsx, src/components/chat/evidence/document-panel-load.test.tsx

Sources: a ready draft is compared with the rest
  Path:     /admin/sources, with an upload draft whose checks passed
  Selector: region "Disagreements" (status line, list "Passages that may disagree", buttons "Compare: <what differs>" and "Try again")
  Expected: opening Sources compares the draft's new documents with the rest by itself, once per admin for the draft as it stands, with that admin's own read rights. It says it's comparing, that nothing disagrees, or lists what may disagree, and Promote works the whole time: it only warns. Compare opens the window [To fix](admin-to-fix.md) uses. A fix joins the draft, which is then checked and compared again. A comparison that failed offers Try again, at most three tries. What's left when the draft goes live shows on To fix.
  Covered:  src/components/admin/sources/draft-check.test.tsx, workers/brain/test/admin-conflicts.test.ts, workers/ingestion/test/conflict-scan.test.ts

Sources: a synced GitHub draft
  Path:     /admin/sources, after Settings, GitHub, Sync now
  Selector: the documents table's file line ("owner/repo · path")
  Expected: a sync opens its own draft, only when no draft is open, and fails with nothing written if a promotion lands first. Changed files join it as one batch with the connector's readers, unchanged files are skipped and files gone from a complete listing are removed. Each synced document names its repository; uploads don't. Any failure after the sync opened its draft fails the draft, so a draft never mixes two commits; discard it and sync again. Finalize waits for a running sync, and discarding the draft ends the sync. A sync that dies is failed at its two-hour deadline by scheduled maintenance, which also republishes a sync job that never reached the queue.
  Covered:  workers/ingestion/test/connector-sync.test.ts, workers/ingestion/test/draft-pipeline.test.ts,
            workers/brain/test/admin-sources.test.ts, src/components/admin/sources/sources-mappers.test.ts

Sources: a synced Google Drive draft
  Path:     /admin/sources, after Settings, Google Drive, Connect and sync or Sync now
  Selector: the documents table's file line ("folder · file"), link "Open <title> in Google Drive"
  Expected: each synced document names its Drive folder, and a small link after its file name opens the original in Google Drive in a new tab. The link shows only for an https address on docs.google.com or drive.google.com, never on a private document. A draft a Drive sync opened is promoted or discarded like any other, unless its folder publishes by itself.
  Covered:  src/components/admin/sources/sources-mappers.test.ts, src/components/admin/sources/sources.test.tsx,
            src/lib/drive-href.test.ts
