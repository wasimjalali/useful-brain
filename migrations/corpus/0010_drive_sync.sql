-- Google Drive folder sync (docs/decisions/0017-google-drive-sync.md). Additive:
-- three new tables, one nullable column and two views. No existing row changes.
--
-- `connectors` can't hold Drive folders: its kind, owner, repo and token checks
-- are GitHub's, and widening a CHECK means rebuilding a table others reference.
-- The same goes for `sources.kind`, so a Drive folder's source row is 'http'
-- with {"provider":"google-drive"} in config_json.

-- One row per Drive folder an admin connected. No credential lives here: the
-- service account key is a Worker secret on Ingestion only.
CREATE TABLE drive_folders (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL UNIQUE REFERENCES sources (id),
  -- Drive's own folder id. A disconnected row is reused on reconnect, so its
  -- source and document ids stay stable.
  folder_id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  access_scope TEXT NOT NULL CHECK (access_scope IN ('public', 'department', 'role')),
  allowed_roles TEXT NOT NULL DEFAULT '[]',
  allowed_departments TEXT NOT NULL DEFAULT '[]',
  state TEXT NOT NULL CHECK (state IN ('connected', 'paused', 'disconnected')),
  -- The admin who turned on "Publish when checks pass"; NULL is off.
  auto_publish_by TEXT,
  -- 1 while that person isn't an active admin. Brain, which knows, keeps it
  -- current; Ingestion publishes nothing by itself while it's set.
  auto_publish_stopped INTEGER NOT NULL DEFAULT 0 CHECK (auto_publish_stopped IN (0, 1)),
  -- When the folder is next due for a check.
  next_sync_at INTEGER NOT NULL,
  -- Compare-and-set counter for the reader and publish edits.
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_by TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK (state <> 'disconnected' OR auto_publish_by IS NULL)
);

CREATE INDEX idx_drive_folders_due ON drive_folders (next_sync_at) WHERE state = 'connected';

-- One row per sync. The readers are copied here when it's accepted, so an edit
-- mid-sync can't change what one sync writes. Same life cycle as connector_syncs.
CREATE TABLE drive_syncs (
  id TEXT PRIMARY KEY,
  drive_folder_id TEXT NOT NULL REFERENCES drive_folders (id),
  idempotency_key TEXT NOT NULL UNIQUE,
  -- 'manual' also tries again the files that failed before.
  trigger_kind TEXT NOT NULL CHECK (trigger_kind IN ('manual', 'schedule')),
  status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'succeeded', 'no_changes', 'failed')),
  access_scope TEXT NOT NULL CHECK (access_scope IN ('public', 'department', 'role')),
  allowed_roles TEXT NOT NULL DEFAULT '[]',
  allowed_departments TEXT NOT NULL DEFAULT '[]',
  generation_id TEXT REFERENCES corpus_generations (id),
  error_code TEXT,
  -- The Drive item an error is about, such as the subfolder that can't be opened.
  error_item TEXT,
  -- What a finished sync put into its draft: [{"kind","documentId","name"}].
  changes_json TEXT NOT NULL DEFAULT '[]',
  requested_by TEXT NOT NULL,
  deadline_at INTEGER NOT NULL,
  job_enqueued_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  finished_at INTEGER,
  CHECK (status <> 'running' OR generation_id IS NOT NULL),
  CHECK ((status = 'failed') = (error_code IS NOT NULL)),
  CHECK ((status IN ('succeeded', 'no_changes', 'failed')) = (finished_at IS NOT NULL))
);

-- At most one queued or running sync per folder.
CREATE UNIQUE INDEX idx_drive_syncs_live ON drive_syncs (drive_folder_id) WHERE status IN ('queued', 'running');
CREATE INDEX idx_drive_syncs_folder ON drive_syncs (drive_folder_id, created_at);
CREATE INDEX idx_drive_syncs_generation ON drive_syncs (generation_id) WHERE generation_id IS NOT NULL;

-- The files a folder's last sync left out, and why. A file is tried again only
-- when `version` changes or an admin syncs by hand.
CREATE TABLE drive_file_issues (
  drive_folder_id TEXT NOT NULL REFERENCES drive_folders (id),
  file_id TEXT NOT NULL,
  version TEXT NOT NULL,
  name TEXT NOT NULL,
  error_code TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (drive_folder_id, file_id)
);

-- The Drive page of a synced file, for the link to its original. NULL elsewhere.
ALTER TABLE upload_files ADD COLUMN source_url TEXT;

-- Every synced source and every sync, GitHub's and Drive's, for the draft checks
-- and guards that treat them alike.
CREATE VIEW synced_sources AS
  SELECT source_id, status <> 'revoked' AS connected FROM connectors
  UNION ALL
  SELECT source_id, state <> 'disconnected' AS connected FROM drive_folders;

CREATE VIEW source_syncs AS
  SELECT s.id, c.source_id, s.generation_id, s.status, s.access_scope, s.allowed_roles, s.allowed_departments
  FROM connector_syncs s JOIN connectors c ON c.id = s.connector_id
  UNION ALL
  SELECT s.id, f.source_id, s.generation_id, s.status, s.access_scope, s.allowed_roles, s.allowed_departments
  FROM drive_syncs s JOIN drive_folders f ON f.id = s.drive_folder_id;
