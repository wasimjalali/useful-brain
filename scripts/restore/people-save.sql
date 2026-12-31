-- Run on the operations database BEFORE a restore (docs/runbooks/restore.md, step 3). It only reads. Each row is one
-- line of the file to run after the restore: who is removed today, and what an admin turned off. The first line lists
-- who was erased, for step 8. Roles and departments are in roles-save.sql.
SELECT '-- SELECT id, name, email FROM auth_users WHERE erased_at IS NULL AND id IN ('
       || COALESCE((SELECT group_concat(quote(id), ', ') FROM auth_users WHERE erased_at IS NOT NULL), '''''') || ')' AS sql
UNION ALL
SELECT 'UPDATE auth_users SET disabled_at = ' || disabled_at || ', disabled_by = ' || quote(disabled_by)
       || ', updated_at = unixepoch() * 1000 WHERE id = ' || quote(id) || ' AND disabled_at IS NULL;'
FROM auth_users WHERE disabled_at IS NOT NULL
UNION ALL
SELECT 'UPDATE connector_states SET status = ''revoked'', revoked_at = ' || revoked_at || ', revoked_by = ' || quote(revoked_by)
       || ', updated_at = ' || updated_at || ' WHERE connector_id = ' || quote(connector_id) || ';'
FROM connector_states WHERE status = 'revoked'
