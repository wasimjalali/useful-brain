# Cloudflare-hosted model selection

**History since 1 January 2027.** Every model now runs through OpenRouter ([decision 0035](decisions/0035-every-model-through-openrouter.md)), and `src/lib/models/models.ts` says which. This page is how the Workers AI models before that were chosen.

Date: 2026-08-28; bake-off evidence added 2026-08-31; chat model switched 2026-10-25, moved to its 1214 release 2026-12-28

**The last chat model on Workers AI: DeepSeek V4.1 Flash**, `@cf/deepseek-ai/deepseek-v4.1-flash-1214`, $0.30 / $1.20 per M tokens. The id moved from 1017 on 2026-12-28, the day Cloudflare said it would start serving 1017 requests with 1214 (same price). On the locked 120 Brightwell questions 1214 scored 113 twice with 0 leaks (116 on 2026-12-29, on a [new answer key](../evals/system-evals/2026-12-29-answer-key.md) and [newer code](../evals/system-evals/2026-12-29-trademark-guide.md), which isn't comparable). The agent loop sends `reasoning_effort: high`: `low` and `none` averaged 111.5 and missed the gate, though `none` was 1.1 s faster at the median ([write-up](../evals/system-evals/2026-12-28-answer-model-1214.md)). The evidence below is for 1017. Wasim switched from GLM 5.3 Flash after the 120-question Northwind battery on the current build: DeepSeek 118/120 at p50 7.5 s and p95 20.4 s, GLM 117/120 at 14.3 s and 41.4 s (write-up: `evals/model-evals/2026-10-25-workers-ai-chat-models.md`). Production uses the same descriptor (`workersAiChatModel`) and extraction decoding the eval measured: DeepSeek keeps the thinking toggle off with the 1,024-token extraction cap. The Chat table and bake-off below are the 2026-08 record for GLM 5.3 Flash, which stays an eval candidate.

Wasim selected GLM 5.3 Flash for chat (2026-08-28). Embeddings and reranking stay on the locked Workers AI models from earlier phases. The 2026-08-31 bake-off below confirms that choice with measured evidence.

## Chat (2026-08 selection, superseded 2026-10-25)

| Field | Choice |
| --- | --- |
| Model | [`@cf/zai-org/glm-5.3-flash`](https://developers.cloudflare.com/workers-ai/models/glm-5.3-flash/) |
| Why | Operator choice on 2026-08-28. Function calling, reasoning, and vision. Cheaper than GLM-5.2 while remaining Cloudflare-hosted. |
| Context | 1,048,576 tokens |
| Pricing | $0.15 / $0.50 / $0.03 cached per M tokens ([Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/)) |
| Access | Workers Paid or AI Gateway credits |
| Pi catalog | Historical (Pi 0.84.3 had no 5.3-flash entry). Production now builds every chat model with `workersAiChatModel` in `src/lib/models/workers-ai-chat-model.ts`: the GLM 5.3 Flash descriptor with only id and name swapped. |

Gemma remains eligible. It was not chosen because the operator named GLM 5.3 Flash.

## Embeddings

| Field | Choice |
| --- | --- |
| Model | `@cf/baai/bge-m3` |
| Dimensions | 1024 |
| Metric | cosine |

Locked in Phase 2 as `@cf/qwen/qwen3-embedding-0.6b`. Replaced on 2026-10-25 after evals on Northwind: dense recall@3 0.990 vs 0.969, MRR 0.957 vs 0.945, query embed p95 133 ms vs 4,042 ms, indexing 15 s vs 193 s, full battery 118/120 for both. BGE-M3 takes documents and queries the same way (`contexts`, no instruction). Changing the model requires a Vectorize rebuild (see the operations runbook).

## Rerank

| Field | Choice |
| --- | --- |
| Model | `@cf/baai/bge-reranker-base` |

Locked in Phase 3.

## Runtime

Brain calls `env.AI.run()` for chat, embeddings, and rerank. Local `wrangler dev` uses `"ai": { "binding": "AI", "remote": true }` on the development Worker. Staging and production use the same binding without `remote`.

## Chat model bake-off (2026-08-31, historical)

Method: every candidate verified live in the account catalog (`npx wrangler ai models`), schema-checked for function calling, then run through the same grounded-citation loop. A loopback-only `evalModel` override on `POST /turns` (allowlisted in `src/lib/models/eval-override.ts`, 403 outside loopback, 400 off-allowlist) selects the chat model per turn; the harness fails closed when the response's `answerModel` differs from the requested model. Identical decoding everywhere: temperature 0, seed 7, thinking disabled on extraction calls. All full runs used the same corpus generation `g-8ee33d45`, hybrid retrieval, all 120 questions under each question's principal, zero skips and zero forbidden-document retrievals. One turn in the DeepSeek V4 Flash run degraded to keyword-only retrieval after a vector-channel error; the harness flags that run as not baseline-comparable on retrieval. Every other run had zero degraded turns. Scorers unchanged: multi-hop requires every gold document cited; abstention categories require `insufficient_evidence`.

Dropped before a full run:

| Candidate | Reason |
| --- | --- |
| `@cf/openai/gpt-oss-120b` | No chat-completions tool schema on Workers AI; cannot drive the `search_knowledge` loop through the existing adapter. |
| `@cf/meta/llama-4-scout-17b-16e-instruct` | Smoke 5/10; legacy input schema, skips the search tool and over-abstains with sub-second failures. |
| `@cf/moonshotai/kimi-k2.6` | Smoke 6/10; extreme latency (up to 131s per question) with a burst of remote-binding internal errors. |

Full 120-question results (run in parallel against one local worker, so latency includes contention; the earlier solo GLM segment measured p50 ~19.6s):

| Model | Pass | Factual | Trap | Permission | Unanswerable | Multi-hop | Retrieved recall | Latency p50 / p95 | Price $/M in / out |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `@cf/zai-org/glm-5.3-flash` (2026-08 production choice, historical) | **114/120 (95.0%)** | 66/70 | 17/17 | 12/13 | 10/10 | 9/10 | 0.974 | 15.6s / 56.3s | 0.15 / 0.50 |
| `@cf/zai-org/glm-5.3` | 114/120 (95.0%) | 67/70 | 17/17 | 12/13 | 10/10 | 8/10 | 0.969 | 15.3s / 56.0s | 1.40 / 4.40 |
| `@cf/deepseek-ai/deepseek-v4-flash-0731` | 109/120 (90.8%) | 64/70 | 17/17 | 12/13 | 10/10 | 6/10 | 0.943 | 11.2s / 35.9s | 0.44 / 1.32 |
| `@cf/google/gemma-4-26b-a4b-it` | 105/120 (87.5%) | 62/70 | 16/17 | 11/13 | 10/10 | 6/10 | 0.928 | 17.9s / 56.8s | 0.10 / 0.30 |
| `@cf/deepseek-ai/deepseek-v4-pro-0813` | 105/120 (87.5%) | 62/70 | 15/17 | 12/13 | 10/10 | 6/10 | 0.933 | 14.9s / 82.3s | 1.32 / 3.96 |

Recommendation: **keep GLM 5.3 Flash**. It ties GLM 5.3 on the best pass rate and the 5/5 expanded multi-hop slice, edges it on locked multi-hop (4/5 vs 3/5), and costs roughly one ninth as much. DeepSeek V4 Flash is the named latency alternative (fastest, 90.8%, with the degraded-turn caveat above) if the 15s p95 answer budget becomes binding. Questions failed by every model (q073, q100, q105, q110) point at corpus difficulty and abstention discipline rather than model choice. Prices are Cloudflare Workers AI list pricing as documented on 2026-08-31.

Cost: all seven smokes plus five full runs stayed comfortably inside the $75/month gross Workers AI safety boundary (order of a few dollars total at the documented unit prices; the harness does not meter tokens per run, so gross spend is bounded by the pricing table above rather than measured per token).

Per-model evidence lives in `eval-output/findings.<model>.json` and `eval-output/live-summary.<model>.json` (gitignored, regenerate with `npm run eval:northwind -- --live http://127.0.0.1:8789 --model <id>`).
