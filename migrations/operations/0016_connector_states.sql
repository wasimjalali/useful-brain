-- Operations D1: live state of the connectors durable tools write through.
-- Additive. It lives here, next to the resume effects, so the approval resume
-- guard can check it in the same SQL transaction as the effect.
-- A connector with no row is treated as revoked (fail closed).
-- revoked_by is an audit id with no foreign key, so removing a principal
-- (demo visitor cleanup) never touches or blocks a connector's state.
CREATE TABLE connector_states (
  connector_id TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('active', 'revoked')),
  revoked_at INTEGER,
  revoked_by TEXT,
  updated_at INTEGER NOT NULL,
  CHECK (
    (status = 'active' AND revoked_at IS NULL AND revoked_by IS NULL)
    OR (status = 'revoked' AND revoked_at IS NOT NULL AND revoked_by IS NOT NULL)
  )
);

-- One row per connector a durable resume tool names today.
INSERT INTO connector_states (connector_id, status, updated_at) VALUES
  ('support-desk', 'active', CAST(strftime('%s', 'now') AS INTEGER) * 1000),
  ('action-sink', 'active', CAST(strftime('%s', 'now') AS INTEGER) * 1000),
  ('mcp-northwind', 'active', CAST(strftime('%s', 'now') AS INTEGER) * 1000);
