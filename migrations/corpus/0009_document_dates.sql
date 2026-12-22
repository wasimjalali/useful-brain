-- Document dates: when a document takes effect and when it's due for review.
-- Additive: nullable columns only, so no existing row changes. Dates are
-- YYYY-MM-DD calendar dates, checked where a request enters Brain
-- (parseDocumentDates in src/lib/ingest/upload-validation.ts).

-- `effective_date` is there since 0004. Both dates are also kept in the row's
-- metadata and its chunks' metadata, as `effective_date` and `review_by`.
ALTER TABLE document_catalog ADD COLUMN review_by TEXT;

-- The one pair of dates an upload gives its files, part of what its
-- idempotency key is bound to. `replaced_dates` is the admin's answer when a
-- file replaces a document that has other dates: 'keep' leaves that document
-- its old pair, 'replace' gives it the batch's. NULL: nobody had to be asked.
ALTER TABLE upload_batches ADD COLUMN effective_date TEXT;
ALTER TABLE upload_batches ADD COLUMN review_by TEXT;
ALTER TABLE upload_batches ADD COLUMN replaced_dates TEXT CHECK (replaced_dates IN ('keep', 'replace'));

-- A reader change can also set the document's dates. `sets_dates` tells "clear
-- both dates" (1, with NULLs) from "leave them as they are" (0).
ALTER TABLE draft_actions ADD COLUMN sets_dates INTEGER NOT NULL DEFAULT 0
  CHECK (sets_dates = 0 OR (sets_dates = 1 AND kind = 'readers'));
ALTER TABLE draft_actions ADD COLUMN effective_date TEXT CHECK (effective_date IS NULL OR sets_dates = 1);
ALTER TABLE draft_actions ADD COLUMN review_by TEXT CHECK (review_by IS NULL OR sets_dates = 1);
