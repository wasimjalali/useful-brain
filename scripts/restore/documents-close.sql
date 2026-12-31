-- After a corpus restore (docs/runbooks/restore.md, step 5). Every live document gets the readers it had just before
-- the restore, and one that was deleted by then is closed to everyone. Its rows stay until an admin deletes it in
-- Sources: the search index still holds its passages, and search refuses an entry the database doesn't know.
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
