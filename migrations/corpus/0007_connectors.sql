-- Persisted connector state and the GitHub sync ledger. Additive: two new
-- tables, two nullable columns and new indexes. No existing row changes.
-- Plan: docs/plans/2026-12-10-github-connector.md (§2, §3, §5). Token storage:
-- docs/decisions/0006-github-connector-token-storage.md.

-- One row per connected source. The token is stored only as an envelope:
-- AES-256-GCM ciphertext and IV, the data key wrapped with RSA-OAEP-256 and
-- the RFC 7638 thumbprint of the wrapping key, all base64url text. These four
-- columns are the one place a connector secret may live in D1.
CREATE TABLE connectors (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('github')),
  source_id TEXT NOT NULL UNIQUE REFERENCES sources (id),
  owner TEXT NOT NULL,
  repo TEXT NOT NULL,
  branch TEXT NOT NULL,
  path_prefix TEXT NOT NULL DEFAULT '',
  access_scope TEXT NOT NULL CHECK (access_scope IN ('public', 'department', 'role')),
  allowed_roles TEXT NOT NULL DEFAULT '[]',
  allowed_departments TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL CHECK (status IN ('connected', 'needs_token', 'revoked')),
  token_ciphertext TEXT,
  token_iv TEXT,
  token_wrapped_key TEXT,
  token_key_id TEXT,
  -- Compare-and-set counter: every edit and token write is
  -- `WHERE id = ? AND revision = ?` and bumps it.
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_by TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  revoked_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  -- The envelope is whole or absent, a revoked row holds none of it and a
  -- connected row holds all of it.
  CHECK (
    (token_ciphertext IS NULL AND token_iv IS NULL AND token_wrapped_key IS NULL AND token_key_id IS NULL)
    OR (token_ciphertext IS NOT NULL AND token_iv IS NOT NULL AND token_wrapped_key IS NOT NULL AND token_key_id IS NOT NULL)
  ),
  CHECK (status <> 'revoked' OR token_ciphertext IS NULL),
  CHECK (status <> 'connected' OR token_ciphertext IS NOT NULL),
  CHECK ((status = 'revoked') = (revoked_at IS NOT NULL))
);

-- One GitHub repository per deployment in v1. A disconnected row is reused
-- on reconnect, so its source and document ids stay stable.
CREATE UNIQUE INDEX idx_connectors_one_github ON connectors (kind) WHERE kind = 'github';

-- One row per sync request. Brain copies the repository, branch, prefix and
-- readers here when it accepts the request; the workflow reads only this
-- snapshot, so an edit mid-sync can't change what one sync lists or writes.
CREATE TABLE connector_syncs (
  id TEXT PRIMARY KEY,
  connector_id TEXT NOT NULL REFERENCES connectors (id),
  idempotency_key TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'succeeded', 'no_changes', 'failed')),
  owner TEXT NOT NULL,
  repo TEXT NOT NULL,
  branch TEXT NOT NULL,
  path_prefix TEXT NOT NULL,
  access_scope TEXT NOT NULL CHECK (access_scope IN ('public', 'department', 'role')),
  allowed_roles TEXT NOT NULL DEFAULT '[]',
  allowed_departments TEXT NOT NULL DEFAULT '[]',
  -- The commit this sync pinned, once its listing step resolved the branch.
  commit_sha TEXT,
  -- The draft this sync opened and linked to. Set together with 'running'.
  generation_id TEXT REFERENCES corpus_generations (id),
  error_code TEXT,
  requested_by TEXT NOT NULL,
  -- Two hours after Brain accepted the request. Rate-limit waits count toward
  -- it, and scheduled maintenance fails a queued or running sync past it.
  deadline_at INTEGER NOT NULL,
  -- Durable enqueue intent, as on drafts and upload_batches.
  job_enqueued_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  finished_at INTEGER,
  CHECK (status <> 'running' OR generation_id IS NOT NULL),
  CHECK ((status = 'failed') = (error_code IS NOT NULL)),
  CHECK ((status IN ('succeeded', 'no_changes', 'failed')) = (finished_at IS NOT NULL))
);

-- At most one queued or running sync per connector.
CREATE UNIQUE INDEX idx_connector_syncs_live ON connector_syncs (connector_id)
  WHERE status IN ('queued', 'running');

CREATE INDEX idx_connector_syncs_generation ON connector_syncs (generation_id)
  WHERE generation_id IS NOT NULL;

-- A sync is one upload batch carrying its connector's source; a plain upload
-- leaves it NULL. One sync batch per connector source per draft.
ALTER TABLE upload_batches ADD COLUMN source_id TEXT REFERENCES sources (id);
CREATE UNIQUE INDEX idx_upload_batches_source ON upload_batches (generation_id, source_id)
  WHERE source_id IS NOT NULL;

-- The repository path of a synced file; NULL for uploads.
ALTER TABLE upload_files ADD COLUMN source_path TEXT;
