-- Operations D1: why the asker marked an answer bad. Additive: NULL is a vote with no reason. Brain only stores one
-- with a down vote and clears it in the same statement as any other vote.
ALTER TABLE message_feedback ADD COLUMN reason TEXT CHECK (reason IN ('wrong', 'outdated', 'incomplete', 'missing_source'));
