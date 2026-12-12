-- Operations D1: tokens each answer spent, summed over every chat call of its
-- turn (the agent loop, citation repair and coverage). Additive only.
-- NULL means the provider did not report that figure (or the turn never
-- reached a model, like the demo); never read it as 0.
-- input_tokens counts every prompt token and cached_tokens the cached part of
-- it; output_tokens counts every completion token and reasoning_tokens the
-- thinking part of it.
ALTER TABLE messages ADD COLUMN input_tokens INTEGER CHECK (input_tokens IS NULL OR input_tokens >= 0);
ALTER TABLE messages ADD COLUMN output_tokens INTEGER CHECK (output_tokens IS NULL OR output_tokens >= 0);
ALTER TABLE messages ADD COLUMN cached_tokens INTEGER CHECK (cached_tokens IS NULL OR cached_tokens >= 0);
ALTER TABLE messages ADD COLUMN reasoning_tokens INTEGER CHECK (reasoning_tokens IS NULL OR reasoning_tokens >= 0);
