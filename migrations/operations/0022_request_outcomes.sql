-- Operations D1: what happened to a requested document. Additive.
-- `question` is the asker's own wording; rows from before this have none and
-- show question_normalized instead. `resolved_by` has no foreign key, like
-- auth_users.disabled_by, so removing an admin never blocks this history.
ALTER TABLE document_requests ADD COLUMN question TEXT;
ALTER TABLE document_requests ADD COLUMN status TEXT NOT NULL DEFAULT 'open'
  CHECK (status IN ('open', 'answered', 'declined'));
ALTER TABLE document_requests ADD COLUMN resolved_at INTEGER;
ALTER TABLE document_requests ADD COLUMN resolved_by TEXT;
ALTER TABLE document_requests ADD COLUMN seen_at INTEGER;

-- Overview reads every open request, however old.
CREATE INDEX document_requests_open
  ON document_requests (created_at) WHERE status = 'open';
