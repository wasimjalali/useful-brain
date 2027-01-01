# 0035: Every model runs through OpenRouter

Date: 2027-01-01. Status: accepted by Wasim for build loop 6 (tracking issue #630, Lane 4). Replaces [0008](0008-gemini-on-vertex-through-ai-gateway.md), and what [0009](0009-images-scans-and-spreadsheets.md) says about the model that reads pictures. 0009's limits on files stay.

## Context

Answers, embeddings, re-ranking and picture reading ran on Workers AI. It allows 20 calls a minute to the answer model for a whole account, serves it from one place, and since 1 December 2026 isn't covered by our credits. 0008 had added a second path, Gemini through AI Gateway, that no environment used. OpenRouter reaches the same open models at many providers with one key, and says what each call cost.

## Decision

- **One client** (`src/lib/models/openrouter.ts`) for every job, on plain `fetch`, with no new package. Two paths to a model would be two to keep safe.
- **One list** (`src/lib/models/models.ts`): each model's id, the name people see, its providers, and the re-ranker's floor. Changing a model is a change there with an eval behind it, never a setting.
- **Only providers that keep nothing.** Every request carries `zdr: true` and `data_collection: "deny"`, and the one to three providers that may run the model. The client sets this last, so no caller can loosen it. None of them free is an error people see, never another provider. A guardrail on the key holds OpenRouter to the same from its side.
- **Fast, in the normal version.** Each model's providers are asked in a fixed order, the fastest first, and the next only when one is down. Fast, priority and flex tiers are left out with `service_tier: "default"`. Spot versions don't count as a tier, so every request names the ones to skip (`ignore`).
- **Nothing about who asks.** No user id, and no app name or address.
- **No plugins.** Every chat request turns off the ones it can, and the install guide keeps them off in the account.
- **Errors become our own codes** before anything is logged or stored: key refused, credits used up, request refused, no provider, rate limited, timed out. OpenRouter's message and the platform's error are dropped, since either can hold a header or a piece of text. People read one plain sentence.
- **No retry in the client.** OpenRouter already tries the next provider. Only the work that repeated itself before still does, and Ingestion waits out a `Retry-After` of up to a minute.
- **A key for each install**, as `OPENROUTER_API_KEY` in its own GitHub Environment. Without it a deploy stops before it changes anything, and Brain and Ingestion refuse to start. The demo never gets one.
- **Vectors of two setups never mix.** A generation keeps the id of the model that embedded it. One that isn't today's is searched by keyword until a Reindex, unless an eval found both make the same vectors (`sameVectorsAs`). None does for Cohere Embed 5 Fast, so an existing install needs one Re-index.
- **Cohere Embed 5 Fast for search, by Wasim's choice.** The test's own bar for leaving BGE-M3 was 3 more right passages in the top 8 of 25 questions, and it found 1 more, 25 against 24. So by the test alone BGE-M3 would have stayed. Wasim chose it for the better first hits (22 against 18), the speed (a p95 of 0.27 s against 1.24 s) and a model that's kept up to date, and now, because after 1.0.0 every install would have to index again. Cohere is its only host.
- **Admins see what it costs and who served it:** the cost on Overview, the provider in Activity's trace. Members see neither.

Vectorize, D1, R2 and Queues stay on Cloudflare. Dictation stays in the browser.

## Rejected

- **Workers AI as a fallback.** Two backends give two qualities of answer, and nobody would notice which one ran. A switch back by hand existed while staging moved over. It's gone, and no Worker has an `ai` binding: a test holds that.
- **Any provider that keeps nothing.** The same model answers differently from one to the next, and a company should be able to read where its text goes.
- **OpenRouter's or another SDK.** Four request shapes don't need a package, and its errors would have to be reduced anyway.
- **The EU address.** It needs OpenRouter's Business plan. It can come as a setting when a company asks.

## What follows

- The models and their providers come from [small tests on 1 January 2027](../../evals/results/2027-01-01-openrouter-models.md). DeepSeek V4.1 Flash answers and reads pictures. Cohere Embed 5 Fast and Cohere Rerank 5 Fast search. The re-ranker's floor, 0.354, was set after the run on few cases. Through the whole app it held: 48 of 50 tuning questions and 0 leaks, the same with BGE-M3 and with Cohere. Then the one locked run passed its bar of 116: 117 of 120, 0 leaks.
- We can't check that a provider keeps nothing. We rely on OpenRouter's list, and [data-handling.md](../data-handling.md#what-goes-to-the-ai-models) says so.
- Cohere down means no answers too: it runs both search models, and a search without the re-ranker fails rather than guess. With only the embedding model down, search goes by words.
- OpenRouter down means no answers. Before, Workers AI down meant the same.
