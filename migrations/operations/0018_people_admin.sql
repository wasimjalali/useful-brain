-- Operations D1: removing people (soft) and the admin audit trail. Additive.
-- A removed person keeps their row, grants, chats and activity; disabled_at
-- set means sign-in and every session refuse them. Re-enabling clears it.
ALTER TABLE auth_users ADD COLUMN disabled_at INTEGER;
ALTER TABLE auth_users ADD COLUMN disabled_by TEXT;

-- One row per admin change, written in the same D1 batch as the change
-- (src/lib/store/admin-audit.ts). Ids have no foreign key, so removing a
-- principal or an invite never touches or blocks its history.
CREATE TABLE admin_audit (
  id TEXT PRIMARY KEY,
  admin_principal_id TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  before_json TEXT,
  after_json TEXT,
  request_id TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX admin_audit_created ON admin_audit (created_at);
