-- "These documents disagree": the scans an admin asks for and the clashes they found. Additive.

-- One scan of the library, or of a draft's new documents before it's promoted. It runs in the ingestion workflow (the
-- job id is the scan id) with the read rights its admin had when it started, and never blocks a promotion.
CREATE TABLE conflict_scans (
  id TEXT PRIMARY KEY,
  generation_id TEXT NOT NULL,
  scope TEXT NOT NULL CHECK (scope IN ('library', 'draft')),
  -- For a draft: when the checks it follows ended. A draft that changed was checked again, so it's scanned again.
  checked_at INTEGER,
  requested_by TEXT NOT NULL,
  roles TEXT NOT NULL,
  departments TEXT NOT NULL,
  detector TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'done', 'failed')),
  -- Passage pairs it couldn't check: an unreadable reply, or more pairs than one scan takes.
  unchecked INTEGER NOT NULL DEFAULT 0,
  over_limit INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  finished_at INTEGER,
  CHECK ((scope = 'draft') = (checked_at IS NOT NULL)),
  CHECK ((status = 'running') = (finished_at IS NULL))
);

CREATE INDEX idx_conflict_scans_created ON conflict_scans (created_at);

-- Two passages that can't both be right. The id comes from both documents and both passages' digests, so a finding
-- holds in every generation that has both passages as they were and is gone once either changes. The quotes are
-- offsets into the passages: the text itself stays in `chunks`, under its readers.
CREATE TABLE conflicts (
  id TEXT PRIMARY KEY,
  detector TEXT NOT NULL,
  a_document_id TEXT NOT NULL,
  a_digest TEXT NOT NULL,
  a_start INTEGER NOT NULL,
  a_end INTEGER NOT NULL,
  b_document_id TEXT NOT NULL,
  b_digest TEXT NOT NULL,
  b_start INTEGER NOT NULL,
  b_end INTEGER NOT NULL,
  difference TEXT NOT NULL,
  found_at INTEGER NOT NULL
);
