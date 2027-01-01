# Which OpenRouter model for which job (2027-01-01)

Issue #630. Every model moves from Workers AI to OpenRouter ([decision 0035](../../docs/decisions/0035-every-model-through-openrouter.md)).

**Result.** DeepSeek V4.1 Flash answers as well on three providers as it did before, and about twice as fast on the two quickest. It also reads pictures better than today's picture model, so one model fewer runs. BGE-M3 is the same model there. Wasim still chose Cohere Embed 5 Fast for search, though it missed the test's own bar. Cohere Rerank 5 Fast replaces the re-ranker. All small tests: they rule models out, they don't prove small gains.

## Question

Which model runs each of four jobs, at which providers? The shortlist, the cases and the bars were written before the first paid call ([evals/openrouter/README.md](../openrouter/README.md), #663).

## What ran

On GitHub's machines, from `main`, each step once, on 1 January 2027. Tuning questions and made-up data only. Every endpoint was on OpenRouter's no-retention list, and only normal versions were asked.

| Step | GitHub run | What | Cost by the replies |
| --- | --- | --- | --- |
| Re-ranker | 53064869677 | 30 cases, 4 models, 3 rounds: 360 calls | $0.1221 |
| Embeddings | 53065041336 | 25 questions over 988 passages, 3 models, BGE-M3 on two hosts: 224 calls | $0.0151 |
| Pictures | 53065215173 | 14 pages, 6 models and Mistral OCR, 2 rounds: 196 calls | $0.1317 |
| Answers | 53065430018 | 30 questions on 3 providers | $0.1309 |
| | | | **$0.40** |

The key's own count said $0.27 when the last step ended. It runs behind, so the replies are the number to go by. No call failed.

To run one again: `gh workflow run model-evals.yml -f step=rerank -f cap=0.30`. The settings, prompts and prices are in `evals/openrouter/` as of #663 (f4d0596).

## Answers: DeepSeek V4.1 Flash 1214, high effort

| Provider | Right (of 24) | Refused (of 6) | Tool calls, JSON | Whole answer, middle (11 without a cache) | Answer p95 | Tokens a second | A question |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Today, Workers AI (two stored runs) | 22 and 21 | 6 and 6 | - | 1.28 s | 4.29 s | - | - |
| Friendli | 22 | 6 | 30/30, 30/30 | 0.55 s | 1.11 s | 729 | $0.00130 |
| Crusoe fp8 | 22 | 6 | 30/30, 30/30 | 0.56 s | 1.13 s | 713 | $0.00129 |
| Together US | 22 | 6 | 30/30, 30/30 | 1.01 s | 2.54 s | 420 | $0.00178 |

All three met the bar. They miss the same two questions, bs014 and bs015. Every reply came from the normal version, and no sentence had to be read by eye.

**Chosen:** all three, in this fixed order. Friendli and Crusoe are level. The rule we wrote prefers the cheaper of two that are level, which is Crusoe by a hundredth of a cent today and Friendli once both promotions end.

## Embeddings

| Model | Right passage first (of 25) | In the top 8 | Lowest cosine with our vectors (50 texts) | p50 | p95 |
| --- | --- | --- | --- | --- | --- |
| BGE-M3 on DeepInfra | 18 | 24 | 1.00000 | 0.27 s | 1.24 s |
| BGE-M3 on Parasail | 18 | 24 | 1.00000 | 0.43 s | 1.27 s |
| Qwen3 Embedding 8B | 21 | 25 | - | 0.64 s | 1.91 s |
| Cohere Embed 5 Fast | 22 | 25 | - | 0.20 s | 0.27 s |

**By the test, BGE-M3 stays.** Its vectors are the ones we have, so nothing would be indexed again. Another model had to find 3 more passages in the top 8 to be worth that. Cohere Embed 5 Fast found 1 more, 25 against 24, so **it missed the bar**. BGE-M3 missed a bar as well: a p95 of 1.24 and 1.27 s against 1 s.

**Chosen: Cohere Embed 5 Fast, by Wasim, against the test's bar.** For the better first hits (22 against 18), the speed, and a model that's kept up to date. Before 1.0.0 the change costs one Re-index on staging. Later it would cost one on every install. It's 8 times the price, about a cent for our 988 passages, and has one host.

A passage goes in as `search_document` and a question as `search_query`, each vector cut to 1,024 numbers and scaled to length 1, in the app as in the test.

## Re-ranker

| Model | Right passage first (of 17) | Top 8 | Floor by the rule | Kept (of 17) | Left empty (of 8) | p50 | p95 | A search |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Today, bge-reranker-base | 15 | 17 | 0.035 | 16 | 4 | - | - | - |
| Cohere Rerank 5 Fast | 17 | 17 | 0.538 | 16 | 8 | 0.26 s | 0.87 s | $0.00007 |
| Cohere Rerank 5 Pro | 16 | 17 | 0.532 | 16 | 8 | 0.29 s | 0.93 s | $0.00016 |
| Nemotron 3.5 Rerank 8B | 17 | 17 | 0.0943 | 16 | 8 | 1.11 s | 1.38 s | $0.00018 |
| Qwen3 Reranker 8B | 17 | 17 | 0.973 | 16 | 8 | 0.34 s | 0.62 s | $0.00096 |

**Chosen:** Cohere Rerank 5 Fast: none puts the right passage first more often, and it's the cheapest.

**The floor.** A passage that scores below it is left out. The rule was the highest floor that keeps as many right passages as today, 16 of 17. That gives 0.538, and the raw scores show what it costs:

| Floor | Right passage kept, English (of 17) | German (of 4) | Nothing answers, left empty (of 9) | Passages kept a covered question |
| --- | --- | --- | --- | --- |
| 0.30 | 17 | 4 | 9 | 3.2 |
| 0.354 | 17 | 4 | 9 | 2.8 |
| 0.45 | 17 | 4 | 9 | 2.1 |
| 0.538 | 16 | 3 | 9 | 1.8 |

The lowest right passage scores 0.496 (bt030), and the highest passage for a question nothing answers 0.212. Anywhere between, all 21 keep their right passage. At 0.538, bt030 and the German bt044 lose it. The summary's "German top 8: 4" doesn't count the floor. The 9 include the one German question nothing answers, which the rule leaves out.

**Chosen: 0.354, changed after the run.** The rule took the highest floor that still keeps 16, right at the edge of the covered questions, and two fell off it. 0.354 is the middle of the gap between 0.212 and 0.496. On these cases it gives up nothing: 21 of 21 kept and 9 of 9 left empty, against 19 of 21 and 9 of 9. But it was picked by looking at the scores, so this test can't prove it. The tuning questions through the whole app have to confirm it before the locked run.

`firstSearchMinScore`, which says when a first search found too little, is set to the floor. No test measured it.

## Pictures and scans

| Reader | Names, words, values | Cells | Reporting lines | Wrong lines | Invented figures | Invented words | p50 | p95 | A page |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Today, Mistral Small 3.1 | 455/460 | 700/700 | 60/60 | 4 | 1 | 6 | 4.10 s | 14.42 s | $0.0008 |
| DeepSeek V4.1 Flash | 460/460 | 700/700 | 60/60 | 0 | 0 | 13 | 0.57 s | 0.95 s | $0.0004 |
| Mistral 5 Flash | 460/460 | 700/700 | 60/60 | 0 | 0 | 0 | 2.59 s | 5.41 s | $0.0006 |
| Claude Haiku 5.5 | 460/460 | 700/700 | 60/60 | 0 | 0 | 0 | 1.55 s | 3.70 s | $0.0004 |
| Qwen4 35B | 433/460 | 700/700 | 37/60 | 1 | 0 | 0 | 1.08 s | 5.37 s | $0.0001 |
| Nemotron 3.5 Super VL | 458/460 | 700/700 | 17/60 | 14 | 0 | 3 | 0.87 s | 2.23 s | $0.0004 |
| Mistral OCR (reference) | 352/460 | 700/700 | 0/60 | 0 | 4 | 86 | 1.20 s | 2.21 s | $0.0020 |

**Chosen:** DeepSeek, which answers anyway. It read everything. Its 13 "invented" words are table headings and descriptions, such as "field", "value" and "boxes". By the letter of the rule, Mistral 5 Flash and Haiku made up fewer words. We count a heading as harmless and take one model fewer and the quickest reading.

The app reads with the same prompt, no thinking, temperature 0 and at most 4,096 tokens. It asks **Friendli, then Crusoe**, the two that were tested: 20 pages and 8. Together wasn't asked to read a picture, so it isn't used for them.

## What this can't say

- **The sets are small.** One or two more right is noise. BGE-M3's p95 rests on 25 questions, so its second slowest call decides it.
- **The floor was picked on the cases it's judged on,** and changed after the run. Today's floor was tuned on 100 other questions.
- **No picture is a real scan, and no handwriting is real.** A computer drew them all. Crusoe read only 8 pages, 7 different ones.
- **German is thinly covered:** one letter, 5 re-ranker questions and 10 searches.
- **Two settings were made for BGE-M3 and not tested with Cohere:** the weight of meaning against words in a search, and the similarity (0.5) from which two passages are checked for disagreeing.
- **Mistral OCR was only a reference.** It runs as a plugin, which the no-retention rule doesn't cover, so it couldn't win.
- **Times are one run each,** from GitHub's machines. Today's answer times came from a Mac. The gap is far larger than that should explain, but it isn't a like-for-like measurement.
- **None of it ran through the app.** The tests have their own small client. The 100 tuning questions through the app come next, then the one locked run decides: 116 or more, 0 leaks.

## What changed

`src/lib/models/models.ts` names these models, providers and the floor (#664). An existing install needs one Re-index for the new search model. Both search models then run the 100 tuning questions through the whole app, to compare.

Raw replies and each step's own table: [2027-01-01-openrouter-models/](2027-01-01-openrouter-models/).
