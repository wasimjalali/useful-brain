-- After a corpus restore (docs/runbooks/restore.md, step 5). It only reads: what's live again and wasn't, or had other
-- readers, just before the restore.
SELECT k.document_id, CASE k.access_scope WHEN 'private' THEN '(private)' ELSE k.title END AS title, r.what,
       CASE k.access_scope WHEN 'public' THEN 'everyone' WHEN 'department' THEN k.allowed_departments WHEN 'role' THEN k.allowed_roles ELSE k.access_scope END AS readers_then,
       CASE t.access_scope WHEN 'public' THEN 'everyone' WHEN 'department' THEN t.allowed_departments WHEN 'role' THEN t.allowed_roles ELSE t.access_scope END AS readers_before_restore
FROM restore_readers r JOIN document_catalog k ON k.document_id = r.document_id LEFT JOIN restore_today t ON t.document_id = r.document_id
WHERE k.generation_id = (SELECT active_generation_id FROM corpus_state WHERE singleton = 1) AND r.what NOT IN ('same', 'kept')
ORDER BY r.what, title
