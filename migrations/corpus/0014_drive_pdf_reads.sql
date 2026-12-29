-- The PDFs of a Drive folder that the sync read again with a version of the PDF reader, without changing a document: the
-- file failed, or read the same as the live text, or couldn't be read that time. A document that did change says which
-- version read it in its own metadata (`pdf_reader`), so rolling back to an older text has the file read again. Additive.
CREATE TABLE drive_pdf_reads (
  drive_folder_id TEXT NOT NULL REFERENCES drive_folders (id),
  file_id TEXT NOT NULL,
  -- The file's version, as in drive_file_issues, and PDF_READER (src/lib/ingest/pdf-reader.ts) when it was tried.
  version TEXT NOT NULL,
  reader INTEGER NOT NULL,
  -- 0 once it was read. Otherwise how many syncs couldn't, for a reason that may pass.
  failed_tries INTEGER NOT NULL DEFAULT 0,
  tried_at INTEGER NOT NULL,
  -- The sync that tried last, so a step that runs twice counts once.
  sync_id TEXT NOT NULL,
  PRIMARY KEY (drive_folder_id, file_id)
);
