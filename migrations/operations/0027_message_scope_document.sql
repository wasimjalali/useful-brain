-- Operations D1: the one document a question was asked about. Additive: set on user messages only; NULL is a question
-- about every document the asker can read, which is also what every older row reads as.
ALTER TABLE messages ADD COLUMN scope_document_id TEXT;
