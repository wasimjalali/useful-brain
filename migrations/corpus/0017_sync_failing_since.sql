-- When a connection's syncs started failing: the first failure since its last good sync. NULL while the newest one was
-- good. A Drive folder's hourly checks leave only their last row, so the rows alone can't say. The health check tells
-- the owner after a day (docs/runbooks/operations.md, SYNC_FAILING). Additive.
ALTER TABLE drive_folders ADD COLUMN sync_failing_since INTEGER;
ALTER TABLE connectors ADD COLUMN sync_failing_since INTEGER;

-- One that's failing now counts from its last failure. The codes left out say nothing about the connection
-- (NOT_THE_CONNECTION in src/lib/store/connector-syncs.ts).
UPDATE drive_folders SET sync_failing_since = (
  SELECT CASE WHEN s.status = 'failed' AND s.error_code NOT IN
    ('DRAFT_BUSY', 'BASE_CHANGED', 'DRAFT_CLOSED', 'DISCARDED', 'SYNC_CLOSED', 'PAUSED', 'DISCONNECTED') THEN s.finished_at END
  FROM drive_syncs s WHERE s.drive_folder_id = drive_folders.id AND s.finished_at IS NOT NULL
  ORDER BY s.created_at DESC, s.rowid DESC LIMIT 1
) WHERE state = 'connected';
UPDATE connectors SET sync_failing_since = (
  SELECT CASE WHEN s.status = 'failed' AND s.error_code NOT IN
    ('DRAFT_BUSY', 'BASE_CHANGED', 'DRAFT_CLOSED', 'DISCARDED', 'SYNC_CLOSED', 'CONNECTOR_REVOKED') THEN s.finished_at END
  FROM connector_syncs s WHERE s.connector_id = connectors.id AND s.finished_at IS NOT NULL
  ORDER BY s.created_at DESC, s.rowid DESC LIMIT 1
) WHERE status <> 'revoked';
