-- Which documents do stored answers cite from a generation? The scheduled job asks before it empties one (decision 0034),
-- and without this it reads every stored quote. Additive: one index, no data changes.
CREATE INDEX idx_evidence_snapshots_generation ON evidence_snapshots (generation_id, document_id);
