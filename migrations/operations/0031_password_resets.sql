-- Operations D1: one-time links that set a new password. Additive.
-- Only the sha256 of a link's token is stored; the link is shown once. One row per person, so a newer link replaces the
-- older one. Using a link deletes its row.
CREATE TABLE password_resets (
  user_id TEXT PRIMARY KEY REFERENCES auth_users (id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at INTEGER NOT NULL,
  created_by TEXT NOT NULL REFERENCES principals (id),
  created_at INTEGER NOT NULL
);
