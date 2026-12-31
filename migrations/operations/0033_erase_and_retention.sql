-- Operations D1: a removed person's data can be erased, and an admin chooses how long chats are kept (decision 0033).
-- Additive.

-- Set once a removed person was erased. Their account and principal rows stay, because the audit trail and documents'
-- history point at them, but hold no name, email or password any more. An erased account is never enabled again.
ALTER TABLE auth_users ADD COLUMN erased_at INTEGER;

-- How long a chat is kept after its last message. One row at most (id = 1): no row, or NULL, is until it's deleted.
-- updated_by is an audit id with no foreign key, like workspace_settings (0017).
CREATE TABLE chat_retention (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  months INTEGER CHECK (months IN (3, 6, 12)),
  updated_at INTEGER NOT NULL,
  updated_by TEXT NOT NULL
);

-- Finds the chats whose time is up without reading them all.
CREATE INDEX conversations_by_updated ON conversations (updated_at);

-- Deleting a run or a message makes D1 look for rows that still point at it. Without these, each one deleted read the
-- whole table.
CREATE INDEX tool_calls_by_run ON tool_calls (run_id);
CREATE INDEX document_requests_by_message ON document_requests (message_id);
