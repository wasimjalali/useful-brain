-- Run on the operations database BEFORE a restore (docs/runbooks/restore.md, step 3). It only reads. Each row is one
-- line of the file to run after the restore: whose account changed since, who is removed today, and what an admin
-- turned off. The first two lines are for step 8: who was erased, and how long chats are kept. Roles and departments are
-- in roles-save.sql.
SELECT '-- SELECT id, name, email FROM auth_users WHERE erased_at IS NULL AND id IN ('
       || COALESCE((SELECT group_concat(quote(id), ', ') FROM auth_users WHERE erased_at IS NOT NULL), '''''') || ')' AS sql
UNION ALL
SELECT '-- Keep chats for: ' || COALESCE((SELECT months FROM chat_retention WHERE id = 1) || ' months', 'until deleted')
UNION ALL
-- An account that changed since the restored minute may have a newer password, so the restored one never works again.
-- 'erased' is no hash, so nothing matches it (src/lib/auth/password.ts). Before the removals, which move updated_at.
SELECT 'UPDATE auth_users SET password_hash = ''erased'', updated_at = ' || updated_at || ' WHERE id = ' || quote(id)
       || ' AND updated_at < ' || updated_at || ';'
FROM auth_users
UNION ALL
SELECT 'UPDATE auth_users SET disabled_at = ' || disabled_at || ', disabled_by = ' || quote(disabled_by)
       || ', updated_at = unixepoch() * 1000 WHERE id = ' || quote(id) || ' AND disabled_at IS NULL;'
FROM auth_users WHERE disabled_at IS NOT NULL
UNION ALL
SELECT 'UPDATE connector_states SET status = ''revoked'', revoked_at = ' || revoked_at || ', revoked_by = ' || quote(revoked_by)
       || ', updated_at = ' || updated_at || ' WHERE connector_id = ' || quote(connector_id) || ';'
FROM connector_states WHERE status = 'revoked'
