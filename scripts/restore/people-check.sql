-- After an operations restore (docs/runbooks/restore.md, steps 5 and 6). It only reads.
SELECT (SELECT COUNT(*) FROM auth_users u JOIN roles r ON r.principal_id = u.id
        WHERE r.role = 'admin' AND u.disabled_at IS NULL AND u.password_hash <> 'erased') AS admins,
       (SELECT COUNT(*) FROM auth_users u JOIN roles r ON r.principal_id = u.id
        WHERE r.role = 'admin' AND u.disabled_at IS NULL AND u.password_hash = 'erased') AS admins_need_link,
       (SELECT COUNT(*) FROM auth_sessions) AS sessions,
       (SELECT COUNT(*) FROM password_resets) AS reset_links,
       (SELECT COUNT(*) FROM invites WHERE accepted_at IS NULL) AS open_invites,
       (SELECT COUNT(*) FROM chat_retention) AS chat_rules,
       (SELECT COUNT(*) FROM auth_users WHERE disabled_at IS NOT NULL) AS removed,
       (SELECT COUNT(*) FROM auth_users) AS people,
       (SELECT COUNT(*) FROM conversations) AS chats,
       (SELECT datetime(MAX(created_at) / 1000, 'unixepoch') FROM messages) AS newest_message
