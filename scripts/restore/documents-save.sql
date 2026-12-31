-- Run on the corpus database BEFORE a restore (docs/runbooks/restore.md, step 3). It only reads. Each row is one line
-- of the file to run after the restore: today's documents with their readers, and today's GitHub and Drive connections.
WITH live AS (
  SELECT k.document_id, k.access_scope, k.allowed_roles, k.allowed_departments,
         (SELECT c.acl_group FROM chunks c WHERE c.generation_id = k.generation_id AND c.document_id = k.document_id LIMIT 1) AS acl_group
  FROM document_catalog k WHERE k.generation_id = (SELECT active_generation_id FROM corpus_state WHERE singleton = 1)
)
SELECT 'DROP TABLE IF EXISTS restore_readers; CREATE TABLE restore_readers (document_id TEXT PRIMARY KEY, access_scope TEXT NOT NULL,'
       || ' allowed_roles TEXT NOT NULL, allowed_departments TEXT NOT NULL, acl_group TEXT NOT NULL);' AS sql
UNION ALL
SELECT 'INSERT INTO restore_readers VALUES (' || quote(document_id) || ', ' || quote(access_scope) || ', ' || quote(allowed_roles)
       || ', ' || quote(allowed_departments) || ', ' || quote(COALESCE(acl_group, '')) || ');'
FROM live
UNION ALL
-- Paused, whatever it was: an admin looks at each folder before it brings documents in again.
SELECT 'UPDATE drive_folders SET access_scope = ' || quote(access_scope) || ', allowed_roles = ' || quote(allowed_roles)
       || ', allowed_departments = ' || quote(allowed_departments) || ', auto_publish_by = ' || quote(auto_publish_by)
       || ', state = ' || CASE state WHEN 'disconnected' THEN '''disconnected''' ELSE '''paused''' END
       || ', revision = revision + 1 WHERE id = ' || quote(id) || ';'
FROM drive_folders
UNION ALL
SELECT 'UPDATE connectors SET access_scope = ' || quote(access_scope) || ', allowed_roles = ' || quote(allowed_roles)
       || ', allowed_departments = ' || quote(allowed_departments)
       || CASE status WHEN 'revoked' THEN ', status = ''revoked'', revoked_at = ' || revoked_at
            || ', token_ciphertext = NULL, token_iv = NULL, token_wrapped_key = NULL, token_key_id = NULL' ELSE '' END
       || ', revision = revision + 1 WHERE id = ' || quote(id) || ';'
FROM connectors
