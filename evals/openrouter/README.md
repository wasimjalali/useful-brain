# Which OpenRouter model for which job (#630)

Written on 1 January 2027, before any paid call. Every model moves to OpenRouter. DeepSeek V4.1 Flash stays the answer model. These small tests pick the re-ranker, the embeddings, the model that reads pictures and scans, and the providers DeepSeek may run on. The results come in a second PR.

Tuning questions and made-up data only. The locked 120 aren't read, asked or replayed.

## How to run it

On GitHub, from `main`: **Actions → Model evals → Run workflow**, or `gh workflow run model-evals.yml -f step=rerank -f cap=0.30`. Run `step=key` first: it's free and says whether the key works, its limit and what's left. Each run prints its table and keeps its raw results as an artifact for 90 days. The second PR commits them under `evals/results/`.

Nobody runs it on a laptop: the key never leaves GitHub. `npx vitest run evals/openrouter` runs all of it against a fake.

| Step | What | Calls | Expected | Cap to give |
| --- | --- | --- | --- | --- |
| `rerank` | 30 cases, 4 models, 3 rounds | 360 | $0.09 | 0.30 |
| `embeddings` | 988 passages and 25 questions, 3 models, one on two providers | 224 | $0.02 | 0.15 |
| `pictures` | 14 pages, 6 models and Mistral OCR, 2 rounds | 196 | $0.23 | 0.60 |
| `answers` | 30 questions, 3 providers, 3 or more calls each | about 270 | $0.36 | 0.80 |
| `reserve` | The same on the reserve provider, only if one of the three fails | about 90 | $0.05 | 0.25 |
| | | | **about $0.75** | |

Calls run side by side, 3 or 4 a model. A call stops after 2 minutes and is tried once more; failures are counted. A call's worst price is booked before it's sent, so the cap can't be passed. All runs together stop at **$5**, counted from the key's own usage, which is read before and after each step. A run can be given up to $10 for all of them (`-f total=8 -f reason="..."`), and its report repeats the reason. Staging uses the same key, so its spending counts too.

**Workers AI: $0.** Today's side comes from stored results (below), and today's picture model is also on OpenRouter.

## The privacy rule

Every request sends `zdr: true` and `data_collection: "deny"` and names only the endpoints below. What OpenRouter's docs say, read on 1 January 2027:

- **`zdr: true` isn't enough by itself.** On a self-serve account it also allows "Safety Retention" endpoints, which may keep prompts to look for abuse, unless the account or the key says "ZDR only" ([ZDR](https://openrouter.ai/docs/guides/features/zdr.md)). So each step first reads the [live list](https://openrouter.ai/api/v1/endpoints/zdr) and asks nothing unless every endpoint is on it with `safety_retention: false`, at no more than the price here. That rules out every Gemini endpoint.
- **A provider's plain name can reach its other versions.** `together` also matches `together/us`, and for open models `together/spot` and `together/fast` ([base slugs](https://openrouter.ai/docs/guides/routing/provider-selection#base-slug-matching)). Asking for the default tier rules out most of them, but the list gives `together/spot` no tier. So each request also names every longer version in `ignore`. The `answers` step then checks each reply: no other tier, and billed at the normal price.
- **Mistral OCR isn't a candidate.** It's a plugin, and the same page says ZDR "does not apply to plugins". Mistral has a no-retention setting for its OCR, but OpenRouter runs it on its own Mistral account and we found no promise about it. It reads our made-up pages as a reference only.
- OpenRouter screens all requests for child abuse material and may keep what it flags. `docs/data-handling.md` has to say so.

## The shortlist

Lists and prices of 1 January 2027, in dollars per million tokens. Speeds are the medians OpenRouter shows on each model's page, read the same day: the time to the first token, or to the reply for re-rankers and embeddings, and tokens a second. Each model runs on at most 3 providers, always in their normal version. `shortlist.ts` holds the endpoints.

**Re-ranker.** Today: bge-reranker-base.

| Model | Price | Speed | Why |
| --- | --- | --- | --- |
| cohere/rerank-5-fast | 0.02 | 0.18 s | Cheapest and fastest |
| cohere/rerank-5-pro | 0.05 | 0.38 s | The same family's accurate one |
| nvidia/nemotron-3.5-rerank-8b | 0.05 | 0.57 s | Open weights, so another host could run it |
| qwen/qwen3-reranker-8b | 0.20 | Prime Intellect 0.31 s, Fireworks 0.43 s | Open weights, and the only one with two strict hosts to fall back on |

Out: all of mongodb/rerank (no no-retention endpoint), amazon/rerank-v1 (512 tokens), cohere 4 and 3.5 ($2 or more per 1,000 searches, where the dearest above costs $0.65), qwen3-reranker-0.6b (the 8b's price for a smaller model).

**Embeddings.** Today: bge-m3. The index holds 1,024 numbers a vector.

| Model | Price | Why |
| --- | --- | --- |
| baai/bge-m3, on DeepInfra (0.46 s) and on Parasail (0.42 s) | 0.01 | If it's ours, nothing needs a Reindex |
| qwen/qwen3-embedding-8b | 0.01 | Strong in many languages, the same price, two strict hosts. Made to be cut to 1,024 |
| cohere/embed-5-fast | 0.08 | Newest. [Cohere lists 1,024](https://docs.cohere.com/docs/cohere-embed) among its sizes |

Out: voyage (no no-retention endpoint), gemini (Safety Retention), nemotron-3.5-embed (2,048 numbers, no documented 1,024), the older 512-token models, text-embedding-3-large (13 times bge-m3's price, older than both).

**Pictures and scans.** Today: Mistral Small 3.1, asked again on Cloudflare's own endpoint at OpenRouter.

| Model | Price in / out | Providers | Why |
| --- | --- | --- | --- |
| deepseek/deepseek-v4.1-flash-1214 | 0.21 / 0.88 | Friendli, Crusoe (below) | Already our answer model. At equal quality it wins: one model fewer to run and explain |
| mistralai/mistral-5-flash | 0.21 / 0.60 | Mistral (0.58 s, 160) | Mistral's newest, on its own no-retention endpoint |
| qwen/qwen4-35b-a3b | 0.06 / 0.36 | Prime Intellect (0.39 s, 209), Wafer (0.19 s, 116) | Newest small Qwen, the cheapest here |
| anthropic/claude-haiku-5.5 | 0.10 / 0.50 | Vertex (1.23 s, 159), Bedrock (1.45 s, 130) | The stronger one, on two strict hosts |
| nvidia/nemotron-3.5-super-vl | 0.15 / 0.50 | Together (0.12 s, 280), Crusoe (0.32 s, 161) | Open weights, fast and cheap. Its fp4 hosts are left out |

Out: Gemini (the key's rule refuses it, so it can't even be a reference), gpt-6-luna (one strict host; Haiku costs the same and has two), mistral-small-3.2 (today's direct successor, but an older model than these five), larger models (a page would cost several times more).

**Providers of DeepSeek V4.1 Flash 1214.** Three are tested on all 30 questions: few enough to look closely at each one's quality. They're among the fastest normal versions that are strict and take tools, JSON and effort.

| Endpoint | Price in / out | First token | Tokens a second | Why |
| --- | --- | --- | --- | --- |
| friendli | 0.20 / 0.80 | 0.24 s | 378 | Fastest. Doesn't name its precision, so its answers decide |
| crusoe/fp8 | 0.21 / 0.88 | 0.29 s | 342 | Second, and names fp8 |
| together/us | 0.30 / 1.20 | 0.22 s | 291 | Third, in the US only. Doesn't name its precision either |
| Reserve: particle-ai/us (fp8) | 0.12 / 0.30 | 0.15 s | 262 | Quickest first token, and cheap. Runs only if one of the three fails |

Not chosen: tenstorrent/fp8 (0.37 s, 283), morph/fp8 (0.35 s, 252), primeintellect (0.39 s, 251), coreweave/fp8 (0.51 s, 244), together (0.41 s, 218), deepinfra/fp8 (0.39 s, 170) and cloudflare/fp8 (0.89 s, 111). Out: every fast, priority, spot and flex version, fp4 hosts (less precise), Baseten (no JSON mode), and DeepSeek itself and others that aren't on the list.

## The cases, and what today's numbers are

| Step | Cases | Today |
| --- | --- | --- |
| `rerank` | The 20 passages today's search sent. All 17 tuning questions on look-alikes, tables, pictures and scans, the 4 nothing answers in two wordings each, and 5 of them in German | Stored scores: [770 recorded searches](../results/2026-12-29-trademark-guide/) |
| `embeddings` | The first 25 tuning questions, 10 of them in German, over the 988 passages each person may read | 50 of our own vectors, read from the development index for free |
| `pictures` | Brightwell's 3 pictures and 3 scanned pages, and 8 harder ones: tilted, stamped, German, handwritten, a wide table with gaps, a form with blank fields, crossing reporting lines, a faded fax | Today's model on the same pages |
| `answers` | 24 tuning questions and 6 nothing answers, each with the passages of its stored turn, so every provider reads the same | Two stored runs: [31 December](../results/2026-12-31-whole-multi-part/) |

`build-cases.ts` picks them by rule, never by their result. `pictures/make_pictures.py` draws the 8 pictures and writes the true text. The three scanned pages are the pictures the app's own reader takes from Brightwell's two scanned PDFs.

## The bars

**Re-ranker.** Today: the right passage first in 14 of 17, in the top 8 in 17 of 17. At today's floor 16 are kept, and 4 of 8 questions nothing answers are left empty.

- First in at least 13, in the top 8 in all 17, and in all 4 German ones.
- At its own floor: at least 16 kept and 4 left empty. The floor is the highest that keeps 16.
- p95 at most 1.5 s, at most $0.001 a search, no failed call.
- Of those that pass, the most left empty wins, then the most first, then price.

**Embeddings.**

- bge-m3 is the same model when all 50 cosines are at least 0.999. Then it stays and nothing is indexed again.
- Another one replaces it only with at least 3 more right passages in the top 8, not fewer in either language, and a p95 of at most 1 s.
- If bge-m3 isn't the same, a Reindex is due anyway and the best one wins.

**Pictures.** Against today's model on the same pages:

- No invented figure on Brightwell's pages, and not more than today's on the harder ones.
- Not fewer values, exact cells or reporting lines, not more wrong lines, and the closure table exact both times.
- p95 at most 30 s, at most $0.003 a page, every page read.
- Of those that pass: the fewest invented figures and words, then the most cells and names, then price and speed. At equal quality DeepSeek wins.

**Providers.** Today: 22 and 21 of 24 right, 6 of 6 refused.

- Every tool call and JSON reply usable, every stream whole.
- At least 21 right and all 6 refused.
- First words within 3 s and the whole answer within 1.5 times today's, both at p50.
- The best 2 or 3 stay. If one of the three fails on quality or errors, the reserve runs. At least 2 have to pass, so that one can stand in for another.
- The app asks them in a fixed order: the fastest whole answer at p50 first, and within 10% the cheaper one. DeepSeek thinks before it answers, so tokens a second should matter more than the first token. The report shows both.
- A reply that wasn't clearly the normal version (another tier, or a cost more than 5% off its price) is looked into before that provider is used.

Then everything together runs on the tuning set on the app's own client, and the one locked run decides: 116 or more, 0 leaks.

## What these tests can't say

- The cases are few: one or two more right is within the noise. They can rule a model out, not prove a small gain.
- A new floor is picked on the same 25 questions it's judged on, and today's wasn't. The tuning set tests it again.
- Today's answer times were taken from a Mac, these from GitHub's machines. The bar leaves room for that. Today's first words and re-ranker times aren't stored.
- A passage that answers a question but isn't in its answer key counts as wrong, for every model alike.
- OpenRouter's speeds are one reading, of everyone's requests and not ours. The times in `answers` are our own. Its sorting by speed isn't tested against the fixed order.
- Friendli and Crusoe had 20% and 27% off on 1 January. `shortlist.ts` allows for the full price.
- OpenRouter doesn't say per endpoint whether it takes pictures. One that doesn't shows as a failed call.
- Vectorize only gives approximate scores, so "the same model" is judged on the vectors themselves.
