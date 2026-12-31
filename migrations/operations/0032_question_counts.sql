-- Operations D1: how many questions each person asked on a UTC day, for the daily limits. Additive.
-- Its own table: agent_runs and messages go when a chat is deleted, which would give the day's questions back.
CREATE TABLE question_counts (
  -- Days since 1970-01-01, UTC. Earlier days are pruned by Brain's cron.
  day INTEGER NOT NULL,
  principal_id TEXT NOT NULL REFERENCES principals (id),
  questions INTEGER NOT NULL DEFAULT 0,
  -- Asked by an eval run this admin started: part of the company's day, not of their own.
  eval_questions INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, principal_id)
);
