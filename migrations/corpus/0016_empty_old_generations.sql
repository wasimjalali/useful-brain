-- Old generations are emptied by the scheduled job (decision 0034). Additive: four nullable columns, four indexes and
-- one repair of file keys.

-- Set before the first row goes. From then on the generation is never whole again, so it can't be live: the CHECK
-- refuses a rollback to it whatever the code does.
ALTER TABLE corpus_generations ADD COLUMN emptying_since INTEGER
  CHECK (emptying_since IS NULL OR state IN ('archived', 'failed'));
-- Set once its rows, its vectors and its words in the full-text index are gone.
ALTER TABLE corpus_generations ADD COLUMN emptied_at INTEGER
  CHECK (emptied_at IS NULL OR emptying_since IS NOT NULL);
-- How many documents it held, for the history. NULL until it's emptied: the rows are counted.
ALTER TABLE corpus_generations ADD COLUMN document_count INTEGER;

-- Whether the draft's base already held this file's document, so a file counts as changed, not added. NULL until that
-- base is emptied: the base says.
ALTER TABLE upload_files ADD COLUMN in_base INTEGER CHECK (in_base IN (0, 1));

CREATE INDEX idx_document_bodies_generation ON document_bodies (generation_id);
CREATE INDEX idx_document_versions_generation ON document_versions (generation_id);
-- Is this stored file still used?
CREATE INDEX idx_document_versions_r2_key ON document_versions (r2_key);
CREATE INDEX idx_upload_files_r2_key ON upload_files (r2_key) WHERE r2_key IS NOT NULL;

-- Re-indexing once lost a document's file key, and the original was found through the generations the draft was built
-- on (src/lib/store/originals.ts). Those can be emptied now, so each such row gets the key that search finds.
UPDATE document_versions SET r2_key = COALESCE((
  WITH RECURSIVE lineage (generation_id, r2_key) AS (
    SELECT document_versions.generation_id, document_versions.r2_key
    UNION
    SELECT v.generation_id, v.r2_key FROM lineage l
    JOIN drafts d ON d.generation_id = l.generation_id
    JOIN document_versions v ON v.generation_id = d.base_generation_id AND v.document_id = document_versions.document_id
    WHERE NOT (l.r2_key GLOB 'uploads/*' OR l.r2_key GLOB 'connectors/*')
  )
  SELECT r2_key FROM lineage WHERE r2_key GLOB 'uploads/*' OR r2_key GLOB 'connectors/*'
), r2_key)
WHERE NOT (r2_key GLOB 'uploads/*' OR r2_key GLOB 'connectors/*');
