-- Operations D1: the one file a person adds to their own chat, as text (decision 0028). Additive.
-- The file itself is never stored. A row is deleted with its chat, by its owner, when reading fails, or once it expires:
-- 24 hours after it was added, or minutes after an add that never finished.
CREATE TABLE chat_files (
  id TEXT PRIMARY KEY,
  owner_principal_id TEXT NOT NULL REFERENCES principals (id),
  -- Null until the first question of a new chat. Cascades, so an older Brain that doesn't know files still deletes chats.
  conversation_id TEXT REFERENCES conversations (id) ON DELETE CASCADE,
  -- The browser's id for this add, so a retry doesn't add it twice.
  request_id TEXT NOT NULL,
  file_name TEXT NOT NULL CHECK (length(file_name) BETWEEN 1 AND 200),
  byte_size INTEGER NOT NULL CHECK (byte_size BETWEEN 1 AND 10485760),
  state TEXT NOT NULL CHECK (state IN ('waiting', 'reading', 'ready')),
  -- Untrusted: whatever the file said.
  text TEXT CHECK (length(text) <= 100000),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  CHECK ((state = 'ready') = (text IS NOT NULL))
);

CREATE UNIQUE INDEX chat_files_one_per_chat ON chat_files (conversation_id) WHERE conversation_id IS NOT NULL;
CREATE UNIQUE INDEX chat_files_one_at_a_time ON chat_files (owner_principal_id) WHERE state <> 'ready';
CREATE UNIQUE INDEX chat_files_by_request ON chat_files (owner_principal_id, request_id);
CREATE INDEX chat_files_by_expiry ON chat_files (expires_at);

-- How many files a person added on a UTC day. Its own table, so deleting a file doesn't give the day's turn back.
CREATE TABLE chat_file_days (
  principal_id TEXT NOT NULL REFERENCES principals (id),
  day INTEGER NOT NULL,
  files INTEGER NOT NULL,
  PRIMARY KEY (principal_id, day)
);

-- Off until its own eval passes and an admin turns it on.
INSERT INTO connector_states (connector_id, status, revoked_at, revoked_by, updated_at) VALUES
  ('chat-files', 'revoked', CAST(strftime('%s', 'now') AS INTEGER) * 1000, 'migration-0029',
   CAST(strftime('%s', 'now') AS INTEGER) * 1000);
