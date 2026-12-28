-- Which pairs of passages the detector has already answered for, kept apart from what it found (`conflicts`) and from
-- what an admin put aside (`dismissed_problems` in Operations). Additive.

-- From here on a finding's id is its pair's id plus its quotes' place, so one pair can hold several. A finding stored
-- before has the bare pair id, which reads as the same pair.
CREATE TABLE conflict_pair_checks (
  -- Both passages with their headings and which one of its likes each is, which a finding's pair id leaves out: a
  -- document can say the same thing twice.
  passages_digest TEXT NOT NULL,
  detector TEXT NOT NULL,
  a_document_id TEXT NOT NULL,
  a_digest TEXT NOT NULL,
  b_document_id TEXT NOT NULL,
  b_digest TEXT NOT NULL,
  -- Both documents as the detector read them: a clash can come or go with the text around a passage.
  documents_digest TEXT NOT NULL,
  -- Whether that full answer held a clash. Then it stands as long as both passages do, else as long as both documents.
  found INTEGER NOT NULL CHECK (found IN (0, 1)),
  checked_at INTEGER NOT NULL,
  PRIMARY KEY (passages_digest, detector)
);
