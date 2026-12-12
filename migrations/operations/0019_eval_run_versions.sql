-- Operations D1: what each eval run ran against, and a heartbeat for background runs.
-- Additive only. Older runs keep NULL in the new columns. owner_principal_id is who started the run.
ALTER TABLE eval_runs ADD COLUMN corpus_generation_id TEXT;
ALTER TABLE eval_runs ADD COLUMN answer_model TEXT;
ALTER TABLE eval_runs ADD COLUMN prompt_version TEXT;
ALTER TABLE eval_runs ADD COLUMN retrieval_config_version TEXT;
-- Set when the run starts and after every case. A running run with an old heartbeat is interrupted.
ALTER TABLE eval_runs ADD COLUMN heartbeat_at INTEGER;

-- The runs list for every admin and the one-run-at-a-time check.
CREATE INDEX eval_runs_by_started ON eval_runs (started_at);
CREATE INDEX eval_runs_by_status ON eval_runs (status);
