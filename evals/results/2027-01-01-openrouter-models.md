# Which OpenRouter model for which job (2027-01-01)

Issue #630. Every model moves from Workers AI to OpenRouter ([decision 0035](../../docs/decisions/0035-every-model-through-openrouter.md)).

**Result.** DeepSeek V4.1 Flash answers as well on three providers as it did before, and about twice as fast on the two quickest. It also reads pictures better than today's picture model, so one model fewer runs. BGE-M3 is the same model there. Wasim still chose Cohere Embed 5 Fast for search, though it missed the test's own bar. With it, the search for passages that disagree missed its bar too, over one debatable clash, and keeps its settings. Cohere Rerank 5 Fast replaces the re-ranker. All small tests: they rule models out, they don't prove small gains. Through the whole app, both search models got the same 48 of 50 tuning questions, with 0 leaks. The one locked run then gave **117 of 120**, with 0 leaks: a tie with the 116 before the move.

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

**Chosen: 0.354, changed after the run.** The rule took the highest floor that still keeps 16, right at the edge of the covered questions, and two fell off it. 0.354 is the middle of the gap between 0.212 and 0.496. On these cases it gives up nothing: 21 of 21 kept and 9 of 9 left empty, against 19 of 21 and 9 of 9. But it was picked by looking at the scores, so this test can't prove it. The tuning questions through the whole app passed with it afterwards ([below](#through-the-whole-app)).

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

## Through the whole app

The same day, the real Brain ran on GitHub with each search model in turn: the 50 tuning questions and the 20 turns of the tuning follow-ups. The answer model, the re-ranker and its floor of 0.354 were the same.

| | BGE-M3 | Cohere Embed 5 Fast |
| --- | --- | --- |
| Tuning questions right (of 50) | 48 | 48 |
| Must be refused, and were (of 4) | 4 | 4 |
| Follow-up turns right (of 20) | 20 | 20 |
| Leaks | 0 | 0 |
| Whole answer, tuning, p50 and p95 | 1.35 s, 2.56 s | 1.19 s, 2.39 s |
| Whole answer, follow-ups, p50 and p95 | 1.31 s, 1.73 s | 1.32 s, 1.83 s |
| Cost of both by the replies | $0.07 | $0.09 |
| GitHub runs | 53071718791, 53072071714 | 53073236557, 53073520275 |

**A tie.** Both miss the same two. On bt037 the answer is right but cites another document that holds the same rule. On bt039 it gives the three rules and doesn't work out the month. So Cohere's better first hits didn't show in the answers here. Nothing speaks against the floor of 0.354 either: every question but those two passed with both.

One run each. The code was a commit apart (#665, #666), and the vectors were searched exactly and in memory, not in Vectorize.

## Passages that disagree

The app looks for contradictions among each passage's 4 closest in other documents, from a similarity of 0.5 on. That was set for BGE-M3. The bar, written before the run: lose no known clash that BGE-M3 keeps at 0.5, and send at most a quarter more pairs to the model (GitHub run 53073033944, $0.01).

**No floor met it**, from 0.20 to 0.70. At 0.5:

| | BGE-M3 | Cohere Embed 5 Fast |
| --- | --- | --- |
| Known clashes kept, tuning (of 24) | 24 | 24 |
| Known clashes kept, Brightwell (of 8) | 8 | 7 |
| Pairs to read, tuning | 692 | 385 |
| Pairs to read, Brightwell (a scan reads 1,600 at most) | 3,040 | 2,348 |

The lost one is Brightwell 5. The two passages are 0.634 alike, well over the floor, but one is now only the other's 6th closest, and the app asks for 4. So no floor brings it back.

**Chosen: nothing changes, 0.5 and 4 neighbours, against the bar.** The detector's write-up calls that clash debatable. All 24 of the tuning set and Brightwell's 4 real ones stay (two of its 8 rows are the same clash), with fewer pairs to read. Asking for 6 neighbours would make every scan read more for one debatable pair. The lowest known clash sits at 0.551, so 0.5 leaves a little room. The values are the same, but the new model picks other neighbours. So the detector's version is now `conflicts-v4`, and the next check reads every pair afresh.

## The locked run

**117 of 120 is the current score**, with 0 leaks. The bar was 116 or more and 0 leaks, so it passed. It ran once, on GitHub (run 53078614580), on the code that ships (#668, `c3c4efe1`) with Cohere Embed 5 Fast.

| Kind | Before, 31 December | Now |
| --- | --- | --- |
| One document | 40 of 40 | 40 of 40 |
| Two documents | 15 of 16 | 15 of 16 |
| Look-alikes | 14 of 14 | 14 of 14 |
| Tables | 9 of 10 | 8 of 10 |
| Images | 7 of 8 | 8 of 8 |
| Scans | 6 of 6 | 6 of 6 |
| Not covered | 11 of 11 | 11 of 11 |
| Permissions | 14 of 15 | 15 of 15 |
| **All** | **116 of 120** | **117 of 120** |

**This is a tie, not an improvement.** One run is one run, and one question more or less is within the noise: the last three published runs gave 118, 116 and now 117. What it shows is that the move lost nothing we can see.

- **Refused:** all 26 questions it had to refuse.
- **Missed:** bw077 (a table) was refused though the documents answer it, as before the move. bw060 (two documents) and bw076 (a table) cite the right documents and leave out a fact the key asks for.
- **Time for a whole answer:** 1.30 s at p50, 2.83 s at p95, from GitHub's machines with four questions at once. Earlier locked runs came from a Mac, so the times don't compare.
- **Cost:** $0.1451 by the replies, about $0.0012 a question with its searches.

**Search was exact and in memory, not in Vectorize.** Vectorize finds nearly the same passages, not always all of them, so the live app can differ a little. No call failed, and no question was searched by words only.

## What this can't say

- **The sets are small.** One or two more right is noise. BGE-M3's p95 rests on 25 questions, so its second slowest call decides it.
- **The floor was picked on the cases it's judged on,** and changed after the run. Today's floor was tuned on 100 other questions.
- **No picture is a real scan, and no handwriting is real.** A computer drew them all. Crusoe read only 8 pages, 7 different ones.
- **German is thinly covered:** one letter, 5 re-ranker questions and 10 searches.
- **One setting was made for BGE-M3 and not tested with Cohere:** the weight of meaning against words in a search.
- **Mistral OCR was only a reference.** It runs as a plugin, which the no-retention rule doesn't cover, so it couldn't win.
- **Times are one run each,** from GitHub's machines. Today's answer times came from a Mac. The gap is far larger than that should explain, but it isn't a like-for-like measurement.
- **The tests of each job didn't run through the app.** They have their own small client. Only the runs under "Through the whole app" and the locked run did.

## What changed

`src/lib/models/models.ts` names these models, providers and the floor (#664). An existing install needs one Re-index for the new search model.

Raw replies and each step's own table: [2027-01-01-openrouter-models/](2027-01-01-openrouter-models/).
