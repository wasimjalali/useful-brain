-- Operations D1: the workspace's company and product name, shown across the app.
-- Additive. One row at most (id = 1). With no row the app shows the defaults
-- (src/lib/workspace-branding.ts), so nothing changes until an admin saves.
-- updated_by is an audit id with no foreign key, so removing a principal
-- (demo visitor cleanup) never touches or blocks this row.
CREATE TABLE workspace_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  company_name TEXT NOT NULL CHECK (length(company_name) BETWEEN 1 AND 60),
  product_name TEXT NOT NULL CHECK (length(product_name) BETWEEN 1 AND 60),
  updated_at INTEGER NOT NULL,
  updated_by TEXT NOT NULL
);
