-- After a corpus restore (docs/runbooks/restore.md, step 5). It only reads: what's live again and wasn't, or had other
-- readers, just before the restore.
SELECT k.document_id, CASE k.access_scope WHEN 'private' THEN '(private)' ELSE k.title END AS title,
       CASE WHEN r.document_id IS NULL THEN 'deleted since' ELSE 'other readers since' END AS what,
       CASE k.access_scope WHEN 'public' THEN 'everyone' WHEN 'department' THEN k.allowed_departments WHEN 'role' THEN k.allowed_roles ELSE k.access_scope END AS readers_then,
       CASE r.access_scope WHEN 'public' THEN 'everyone' WHEN 'department' THEN r.allowed_departments WHEN 'role' THEN r.allowed_roles ELSE r.access_scope END AS readers_before_restore
FROM document_catalog k LEFT JOIN restore_readers r ON r.document_id = k.document_id
WHERE k.generation_id = (SELECT active_generation_id FROM corpus_state WHERE singleton = 1)
  AND (r.document_id IS NULL OR r.access_scope <> k.access_scope OR r.allowed_roles <> k.allowed_roles OR r.allowed_departments <> k.allowed_departments)
ORDER BY what, title
