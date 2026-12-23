-- Operations D1: the admin's "To fix" screen. Additive.

-- A fix for a question that waits in the corpus draft. Its id is the corpus job that carries it (an upload file or a
-- draft action), so recording it twice is one row. Settled once: live when the draft goes live, else dropped.
CREATE TABLE question_fixes (
  id TEXT PRIMARY KEY,
  question_normalized TEXT NOT NULL,
  generation_id TEXT NOT NULL,
  document_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'live', 'dropped')),
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  settled_at INTEGER
);

CREATE INDEX question_fixes_waiting
  ON question_fixes (created_at) WHERE status = 'waiting';

-- A problem an admin put aside. `through` is the newest event it covers: a question asked again after it is a problem
-- again. A pair of passages is keyed by their digests, so it comes back when either one changes.
CREATE TABLE dismissed_problems (
  kind TEXT NOT NULL CHECK (kind IN ('question', 'conflict')),
  problem_key TEXT NOT NULL,
  through INTEGER NOT NULL,
  dismissed_by TEXT NOT NULL,
  dismissed_at INTEGER NOT NULL,
  PRIMARY KEY (kind, problem_key)
);
