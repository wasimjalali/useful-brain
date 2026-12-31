-- After a corpus restore (docs/runbooks/restore.md, step 5).
-- First, no draft or sync from before the restore can go live: each holds its own copy of the readers. This is what the
-- app's own Discard writes (claimDiscard in src/lib/store/drafts.ts), and Brain's 5-minute job then empties the draft.
UPDATE corpus_generations SET state = 'failed', error_code = 'DISCARDED', updated_at = unixepoch() * 1000
WHERE state IN ('draft', 'indexing', 'reconciling', 'ready');
UPDATE drafts SET closed_at = unixepoch() * 1000 WHERE closed_at IS NULL;
UPDATE upload_files SET stage = 'failed', error_code = 'DRAFT_CLOSED', updated_at = unixepoch() * 1000 WHERE stage NOT IN ('ready', 'failed');
UPDATE draft_actions SET status = 'failed', error_code = 'DISCARDED', finished_at = unixepoch() * 1000 WHERE status = 'pending';
UPDATE connector_syncs SET status = 'failed', error_code = 'DISCARDED', finished_at = unixepoch() * 1000, updated_at = unixepoch() * 1000
WHERE status IN ('queued', 'running');
UPDATE drive_syncs SET status = 'failed', error_code = 'DISCARDED', finished_at = unixepoch() * 1000, updated_at = unixepoch() * 1000
WHERE status IN ('queued', 'running');
-- Then every live document gets the readers it had just before the restore, and one that was deleted by then is closed
-- to everyone. Its rows stay until an admin deletes it in Sources: the search index still holds its passages, and search
-- refuses an entry the database doesn't know.
-- 'd9b25f9d0ef7f23b8e3b9b3c90c0d5fa' is the acl_group of "role, and no role" (src/lib/acl/acl-group.ts).
UPDATE chunks SET access_scope = r.access_scope, allowed_roles = r.allowed_roles, allowed_departments = r.allowed_departments, acl_group = r.acl_group
FROM restore_readers r
WHERE r.document_id = chunks.document_id AND r.acl_group <> chunks.acl_group
  AND chunks.generation_id = (SELECT active_generation_id FROM corpus_state WHERE singleton = 1);
UPDATE chunks SET access_scope = 'role', allowed_roles = '[]', allowed_departments = '[]', acl_group = 'd9b25f9d0ef7f23b8e3b9b3c90c0d5fa'
WHERE document_id NOT IN (SELECT document_id FROM restore_readers)
  AND generation_id = (SELECT active_generation_id FROM corpus_state WHERE singleton = 1);
UPDATE document_catalog SET access_scope = r.access_scope, allowed_roles = r.allowed_roles, allowed_departments = r.allowed_departments
FROM restore_readers r
WHERE r.document_id = document_catalog.document_id
  AND document_catalog.generation_id = (SELECT active_generation_id FROM corpus_state WHERE singleton = 1);
UPDATE document_catalog SET access_scope = 'role', allowed_roles = '[]', allowed_departments = '[]'
WHERE document_id NOT IN (SELECT document_id FROM restore_readers)
  AND generation_id = (SELECT active_generation_id FROM corpus_state WHERE singleton = 1);
DROP TABLE restore_readers;
