-- Operations D1: one document can fix several questions. Additive.

-- The upload file that carries the fix, for a question an admin marked as fixed. Null: the row's id is the file.
ALTER TABLE question_fixes ADD COLUMN file_id TEXT;
