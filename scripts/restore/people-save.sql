-- Run on the operations database BEFORE a restore (docs/runbooks/restore.md, step 3). It only reads. Each row is one
-- line of the file to run after the restore: who is removed today, everyone's role and departments, and what an admin
-- turned off. The first line lists who was erased, for step 6.
WITH person AS (
  SELECT p.id, u.disabled_at, u.disabled_by,
         (SELECT json_group_array(role) FROM roles WHERE principal_id = p.id) AS roles,
         (SELECT json_group_array(department) FROM departments WHERE principal_id = p.id) AS departments
  FROM principals p LEFT JOIN auth_users u ON u.id = p.id WHERE p.kind = 'user'
)
SELECT '-- SELECT id, name, email FROM auth_users WHERE erased_at IS NULL AND id IN ('
       || COALESCE((SELECT group_concat(quote(id), ', ') FROM auth_users WHERE erased_at IS NOT NULL), '''''') || ')' AS sql
UNION ALL
SELECT 'UPDATE auth_users SET disabled_at = ' || disabled_at || ', disabled_by = ' || quote(disabled_by)
       || ', updated_at = unixepoch() * 1000 WHERE id = ' || quote(id) || ' AND disabled_at IS NULL;'
FROM person WHERE disabled_at IS NOT NULL
UNION ALL
SELECT 'DELETE FROM roles WHERE principal_id = ' || quote(id) || '; INSERT INTO roles SELECT p.id, j.value FROM principals p, json_each('
       || quote(roles) || ') j WHERE p.id = ' || quote(id) || '; DELETE FROM departments WHERE principal_id = ' || quote(id)
       || '; INSERT INTO departments SELECT p.id, j.value FROM principals p, json_each(' || quote(departments)
       || ') j WHERE p.id = ' || quote(id) || ';'
FROM person
UNION ALL
SELECT 'UPDATE connector_states SET status = ''revoked'', revoked_at = ' || revoked_at || ', revoked_by = ' || quote(revoked_by)
       || ', updated_at = ' || updated_at || ' WHERE connector_id = ' || quote(connector_id) || ';'
FROM connector_states WHERE status = 'revoked'
