-- After a corpus restore (docs/runbooks/restore.md, step 5), at the end of the list that documents-save.sql wrote. It
-- chooses the readers of every live document and changes none yet. Its text is that of the restored minute, so it never
-- gets more readers than it had then, nor more than it had just before the restore. Where neither fits inside the other,
-- nobody reads it until an admin decides.
-- 'd9b25f9d0ef7f23b8e3b9b3c90c0d5fa' is the acl_group of "role, and no role" (src/lib/acl/acl-group.ts).
DROP TABLE IF EXISTS restore_readers;
CREATE TABLE restore_readers AS
WITH live AS (
  SELECT k.document_id, k.access_scope, k.allowed_roles, k.allowed_departments,
         COALESCE((SELECT c.acl_group FROM chunks c WHERE c.generation_id = k.generation_id AND c.document_id = k.document_id LIMIT 1), '') AS acl_group
  FROM document_catalog k WHERE k.generation_id = (SELECT active_generation_id FROM corpus_state WHERE singleton = 1)
), compared AS (
  SELECT live.*, CASE
    WHEN t.document_id IS NULL THEN 'deleted since'
    WHEN t.access_scope = live.access_scope AND t.allowed_roles = live.allowed_roles
      AND t.allowed_departments = live.allowed_departments AND t.acl_group = live.acl_group THEN 'same'
    WHEN live.access_scope = 'public' OR (t.access_scope = 'role' AND t.allowed_roles = '[]')
      OR (t.access_scope = 'role' AND live.access_scope = 'role' AND NOT EXISTS (
        SELECT 1 FROM json_each(t.allowed_roles) WHERE value NOT IN (SELECT value FROM json_each(live.allowed_roles))))
      OR (t.access_scope = 'department' AND live.access_scope = 'department' AND NOT EXISTS (
        SELECT 1 FROM json_each(t.allowed_departments) WHERE value NOT IN (SELECT value FROM json_each(live.allowed_departments))))
      THEN 'fewer readers since'
    WHEN t.access_scope = 'public' OR (live.access_scope = 'role' AND live.allowed_roles = '[]')
      OR (t.access_scope = 'role' AND live.access_scope = 'role' AND NOT EXISTS (
        SELECT 1 FROM json_each(live.allowed_roles) WHERE value NOT IN (SELECT value FROM json_each(t.allowed_roles))))
      OR (t.access_scope = 'department' AND live.access_scope = 'department' AND NOT EXISTS (
        SELECT 1 FROM json_each(live.allowed_departments) WHERE value NOT IN (SELECT value FROM json_each(t.allowed_departments))))
      THEN 'more readers since'
    ELSE 'other readers since' END AS what
  FROM live LEFT JOIN restore_today t ON t.document_id = live.document_id
)
SELECT c.document_id, c.what,
       CASE WHEN c.what IN ('same', 'more readers since') THEN c.access_scope WHEN c.what = 'fewer readers since' THEN t.access_scope ELSE 'role' END AS access_scope,
       CASE WHEN c.what IN ('same', 'more readers since') THEN c.allowed_roles WHEN c.what = 'fewer readers since' THEN t.allowed_roles ELSE '[]' END AS allowed_roles,
       CASE WHEN c.what IN ('same', 'more readers since') THEN c.allowed_departments WHEN c.what = 'fewer readers since' THEN t.allowed_departments ELSE '[]' END AS allowed_departments,
       CASE WHEN c.what IN ('same', 'more readers since') THEN c.acl_group WHEN c.what = 'fewer readers since' THEN t.acl_group
            ELSE 'd9b25f9d0ef7f23b8e3b9b3c90c0d5fa' END AS acl_group
FROM compared c LEFT JOIN restore_today t ON t.document_id = c.document_id;
