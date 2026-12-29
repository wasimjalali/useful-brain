-- Operations D1: the apps people connected (Claude, ChatGPT) over MCP, and what those apps looked up.
-- Additive. One append-only table is both the record and the audit, so the two can't disagree: a connection is live
-- while its `connect` row has no `disconnect` row (src/lib/store/connected-apps.ts).
-- No document text, search words or tokens. principal_id is an audit id with no foreign key, like revoked_by in 0016.
CREATE TABLE connected_app_events (
  id TEXT PRIMARY KEY,
  action TEXT NOT NULL CHECK (action IN ('register', 'connect', 'refresh', 'search', 'fetch', 'disconnect')),
  -- The `connect` row's own id. Null only for `register`, an app introducing itself before anyone signs in.
  connection_id TEXT,
  principal_id TEXT,
  -- On `connect` only: the app's id, the name it gave itself and the host it's sent back to.
  client_id TEXT,
  client_name TEXT,
  redirect_host TEXT,
  -- On `fetch` only, and only when the document's text was sent.
  document_id TEXT,
  created_at INTEGER NOT NULL,
  CHECK (action = 'register' OR (connection_id IS NOT NULL AND principal_id IS NOT NULL)),
  CHECK (
    action <> 'connect'
    OR (id = connection_id AND client_id IS NOT NULL AND client_name IS NOT NULL AND redirect_host IS NOT NULL)
  )
);

CREATE INDEX connected_app_events_connection ON connected_app_events (connection_id, action, created_at);
CREATE INDEX connected_app_events_principal ON connected_app_events (principal_id, action, created_at);
CREATE INDEX connected_app_events_registrations ON connected_app_events (created_at) WHERE action = 'register';

-- Off until an admin turns it on. Its updated_at is when it was last switched: a connection older than that is over.
INSERT INTO connector_states (connector_id, status, revoked_at, revoked_by, updated_at) VALUES
  ('connected-apps', 'revoked', CAST(strftime('%s', 'now') AS INTEGER) * 1000, 'migration-0026',
   CAST(strftime('%s', 'now') AS INTEGER) * 1000);
