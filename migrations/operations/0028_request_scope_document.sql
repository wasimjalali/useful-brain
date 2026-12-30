-- Operations D1: the one document a requested question was asked about, kept with the request so it outlives its chat.
-- Additive: NULL is a question about every document the asker can read, and a request whose chat was already deleted.
ALTER TABLE document_requests ADD COLUMN scope_document_id TEXT;

UPDATE document_requests SET scope_document_id = (
  SELECT asked.scope_document_id FROM messages answer
  JOIN messages asked ON asked.id = answer.parent_user_message_id
  WHERE answer.id = document_requests.message_id
) WHERE message_id IS NOT NULL;
