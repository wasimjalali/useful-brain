-- After a corpus restore (docs/runbooks/restore.md, step 6). It only reads. still_open must be 0: live documents that
-- aren't in the list or don't have the readers chosen for them, pieces of text that don't, and every draft and sync that
-- could still go live. Without the list there's no number at all, only an error.
WITH live AS (SELECT active_generation_id AS id FROM corpus_state WHERE singleton = 1)
SELECT (SELECT COUNT(*) FROM document_catalog WHERE generation_id = (SELECT id FROM live)) AS live_documents,
       (SELECT COUNT(*) FROM restore_today) AS documents_before_restore,
       (SELECT COUNT(*) FROM document_catalog k LEFT JOIN restore_readers r ON r.document_id = k.document_id
        WHERE k.generation_id = (SELECT id FROM live) AND (r.document_id IS NULL OR (r.what <> 'kept'
          AND (r.access_scope <> k.access_scope OR r.allowed_roles <> k.allowed_roles OR r.allowed_departments <> k.allowed_departments))))
       + (SELECT COUNT(*) FROM chunks c JOIN restore_readers r ON r.document_id = c.document_id
          WHERE c.generation_id = (SELECT id FROM live) AND r.what <> 'kept' AND r.acl_group <> c.acl_group)
       + (SELECT COUNT(*) FROM drafts WHERE closed_at IS NULL)
       + (SELECT COUNT(*) FROM corpus_generations WHERE state IN ('draft', 'indexing', 'reconciling', 'ready'))
       + (SELECT COUNT(*) FROM connector_syncs WHERE status IN ('queued', 'running'))
       + (SELECT COUNT(*) FROM drive_syncs WHERE status IN ('queued', 'running')) AS still_open
