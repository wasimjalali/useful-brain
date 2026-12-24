SELECT json_array('chunk', document_id, chunk_index, heading, start_offset, end_offset, content_digest, acl_group,
    access_scope, allowed_roles, allowed_departments, metadata) AS line
  FROM chunks WHERE generation_id = (SELECT active_generation_id FROM corpus_state)
-- What the live corpus holds, one line per chunk, catalog row and document, without the ids and times that differ on
-- every build. Two corpora with the same lines hold the same data, so .github/actions/demo-data can skip a reload
-- that would only break open citations. A new column the seed fills belongs here.
UNION ALL
SELECT json_array('catalog', document_id, title, department, version, effective_date, review_by, headings_json,
    access_scope, allowed_roles, allowed_departments, metadata, chunk_count, file_name)
  FROM document_catalog WHERE generation_id = (SELECT active_generation_id FROM corpus_state)
UNION ALL
SELECT json_array('document', documents.id, documents.path, document_versions.content_digest)
  FROM document_versions JOIN documents ON documents.id = document_versions.document_id
  WHERE document_versions.generation_id = (SELECT active_generation_id FROM corpus_state)
UNION ALL
SELECT json_array('body', document_id, length(body), reconstructed)
  FROM document_bodies WHERE generation_id = (SELECT active_generation_id FROM corpus_state)
ORDER BY line
