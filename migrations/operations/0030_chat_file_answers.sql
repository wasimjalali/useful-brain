-- Operations D1: answers that also quote a person's own file (decision 0028). Additive.
-- Which file a question was asked with, on its user message. An id only, kept after the file is gone: it says that a file
-- was used, never which name or words it had. No foreign key, so deleting the file leaves the question as it was.
ALTER TABLE messages ADD COLUMN chat_file_id TEXT;

-- What an answer quoted from the file, in the file's own words. Apart from evidence_snapshots on purpose: an older Brain
-- shows anything in there as company evidence. A quote is part of the file's text, so it goes when the file does, at the
-- latest 24 hours after the file was added, and with its answer.
CREATE TABLE chat_file_quotes (
  message_id TEXT NOT NULL REFERENCES messages (id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  chat_file_id TEXT NOT NULL REFERENCES chat_files (id) ON DELETE CASCADE,
  text TEXT NOT NULL CHECK (length(text) BETWEEN 1 AND 1300),
  PRIMARY KEY (message_id, position)
);

CREATE INDEX chat_file_quotes_by_file ON chat_file_quotes (chat_file_id);
