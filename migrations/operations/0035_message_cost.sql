-- Operations D1: what an answer cost in US dollars, as OpenRouter reported it, summed over every model call of its turn
-- (its searches included). Additive only. NULL means a call didn't report its cost; never read it as 0.
ALTER TABLE messages ADD COLUMN cost_usd REAL CHECK (cost_usd IS NULL OR cost_usd >= 0);
