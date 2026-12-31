-- Run on the operations database BEFORE a restore (docs/runbooks/restore.md, step 3). It only reads. Each row is one
-- line of the file to run after the restore, unless roles or departments are what went wrong: what each person has today.
-- Someone erased has none left, and is out of it, so an erase by mistake can still be taken back.
SELECT 'DELETE FROM roles WHERE principal_id = ' || quote(id) || '; INSERT INTO roles SELECT p.id, j.value FROM principals p, json_each('
       || quote(roles) || ') j WHERE p.id = ' || quote(id) || '; DELETE FROM departments WHERE principal_id = ' || quote(id)
       || '; INSERT INTO departments SELECT p.id, j.value FROM principals p, json_each(' || quote(departments)
       || ') j WHERE p.id = ' || quote(id) || ';' AS sql
FROM (
  SELECT p.id, (SELECT json_group_array(role) FROM roles WHERE principal_id = p.id) AS roles,
         (SELECT json_group_array(department) FROM departments WHERE principal_id = p.id) AS departments
  FROM principals p LEFT JOIN auth_users u ON u.id = p.id WHERE p.kind = 'user' AND u.erased_at IS NULL
)
