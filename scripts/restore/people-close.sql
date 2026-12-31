-- Run on the operations database RIGHT AFTER a restore, in the same command (docs/runbooks/restore.md, step 4).
-- Everything that lets someone in without a password today goes: sessions, reset links, open invites and the apps
-- people connected.
DELETE FROM auth_sessions;
DELETE FROM password_resets;
DELETE FROM invites WHERE accepted_at IS NULL;
-- A connection counts only from the moment the switch was last turned on (src/lib/store/connected-apps.ts). The next
-- full second, so one approved in this second ends too.
UPDATE connector_states SET updated_at = (unixepoch() + 1) * 1000 WHERE connector_id = 'connected-apps' AND status = 'active';
-- Brain's 5-minute job also runs while the app is offline. With no rule it deletes no chats, until an admin sets one.
DELETE FROM chat_retention;
