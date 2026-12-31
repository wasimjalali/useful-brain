-- After an operations restore (docs/runbooks/restore.md, steps 5 and 8). It only reads: who can't sign in until they get
-- a reset link, admins first.
SELECT u.name, u.email, EXISTS (SELECT 1 FROM roles WHERE principal_id = u.id AND role = 'admin') AS admin
FROM auth_users u WHERE u.password_hash = 'erased' AND u.disabled_at IS NULL
ORDER BY admin DESC, u.name
