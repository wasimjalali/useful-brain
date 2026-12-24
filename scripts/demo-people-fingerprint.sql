SELECT json_array(auth_users.id, auth_users.email, auth_users.name,
    (SELECT json_group_array(department) FROM (SELECT department FROM departments WHERE principal_id = auth_users.id ORDER BY department)),
    (SELECT json_group_array(role) FROM (SELECT role FROM roles WHERE principal_id = auth_users.id ORDER BY role))) AS line
  FROM auth_users WHERE email LIKE '%@brightwell.example'
-- The synthetic people, one line each, without passwords and times. Same use as demo-corpus-fingerprint.sql.
ORDER BY line
