-- Sources lifecycle: admin edits through the draft, rollback and the audit
-- trail. Additive: two new tables, two nullable columns and new indexes. No
-- existing row changes.

-- One admin request on a draft: remove a document, change a document's
-- readers, or re-run the draft's checks. Brain writes the row (with its audit
-- row, in one batch) and the ingestion workflow applies it; the row id is the
-- job id and the workflow instance id. Removals and reader changes touch only
-- the draft's own rows, never the active generation.
CREATE TABLE draft_actions (
  id TEXT PRIMARY KEY,
  generation_id TEXT NOT NULL REFERENCES corpus_generations (id),
  kind TEXT NOT NULL CHECK (kind IN ('remove', 'readers', 'recheck')),
  document_id TEXT,
  -- The new readers, for a reader change only. Same vocabulary as uploads.
  access_scope TEXT CHECK (access_scope IN ('public', 'department', 'role')),
  allowed_roles TEXT,
  allowed_departments TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending', 'done', 'failed')),
  error_code TEXT,
  requested_by TEXT NOT NULL,
  -- Durable enqueue intent, as on drafts and upload_batches.
  job_enqueued_at INTEGER,
  created_at INTEGER NOT NULL,
  finished_at INTEGER,
  CHECK ((kind = 'recheck') = (document_id IS NULL)),
  CHECK ((kind = 'readers') = (access_scope IS NOT NULL)),
  CHECK ((kind = 'readers') = (allowed_roles IS NOT NULL AND allowed_departments IS NOT NULL)),
  CHECK ((status = 'failed') = (error_code IS NOT NULL)),
  CHECK ((status = 'pending') = (finished_at IS NULL))
);

-- One change per document per draft, and one pending re-run per draft.
CREATE UNIQUE INDEX idx_draft_actions_document ON draft_actions (generation_id, document_id)
  WHERE document_id IS NOT NULL;
CREATE UNIQUE INDEX idx_draft_actions_recheck ON draft_actions (generation_id)
  WHERE kind = 'recheck' AND status = 'pending';

-- Who made a generation live and when. NULL for generations promoted before
-- this migration; the Sources history then shows what it has.
ALTER TABLE corpus_generations ADD COLUMN promoted_at INTEGER;
ALTER TABLE corpus_generations ADD COLUMN promoted_by TEXT;

-- The audit trail of admin changes to Sources. Same columns as the operations
-- database's admin_audit (operations 0018) and written by the same helper
-- (src/lib/store/admin-audit.ts), but here, so each row commits in the same
-- D1 batch as the corpus change it records: a D1 batch can't span databases.
CREATE TABLE admin_audit (
  id TEXT PRIMARY KEY,
  admin_principal_id TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  before_json TEXT,
  after_json TEXT,
  request_id TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX admin_audit_created ON admin_audit (created_at);
