-- A file that replaces one named document: a corrected PDF, or a wording fix
-- accepted on To fix. Additive: one column, 0 for every batch there is.
-- 1: the batch holds exactly one file, whose `document_id` is a document of the
-- draft's base. The document keeps its title, department, source path, file
-- name, dates and readers; only its text and its stored original change.
ALTER TABLE upload_batches ADD COLUMN replaces_document INTEGER NOT NULL DEFAULT 0
  CHECK (replaces_document IN (0, 1));
