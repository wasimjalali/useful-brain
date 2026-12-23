-- Operations D1: questions an admin marked as fixed by a document that changed elsewhere. Additive.

-- Like question_fixes, but tied to a file that may answer several questions. Its own table, so a Brain rolled back to a
-- version that doesn't know marks leaves them alone instead of settling them wrongly.
CREATE TABLE question_marks (
  id TEXT PRIMARY KEY,
  file_id TEXT NOT NULL,
  question_normalized TEXT NOT NULL,
  generation_id TEXT NOT NULL,
  document_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'live', 'dropped')),
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  settled_at INTEGER
);

CREATE INDEX question_marks_waiting
  ON question_marks (created_at) WHERE status = 'waiting';
