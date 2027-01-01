# Evals

Every eval campaign in this repo gets documented here: model evals (comparing models on a fixed task) and system evals (measuring and improving the application itself). Reports are written blog-ready so they can be published with minimal editing. Frozen result snapshots live in `results/` so the run-level numbers in a report stay verifiable; each report states which of its figures are backed by a snapshot and which are recorded in prose only (smoke scores, vendor prices, prior-session baselines). Raw run artifacts in `eval-output/` are gitignored and regenerable.

## Reports

| Date | Type | Report | Headline |
| --- | --- | --- | --- |
| 2027-01-01 | Model | [Which OpenRouter model for which job](results/2027-01-01-openrouter-models.md) | DeepSeek V4.1 Flash on Friendli, Crusoe and Together: 22 of 24 right and 6 of 6 refused on each, as today, and a whole answer in 0.55 s on the fastest against 1.28 s. It reads pictures too. BGE-M3 makes the same vectors there, but search moves to Cohere Embed 5 Fast by Wasim's choice: first hit 22 of 25 against 18, top 8 25 against 24, short of the test's bar of 3 more. Cohere Rerank 5 Fast: right passage first 17 of 17. Small sets, and the floor, 0.354, was set after the run on the cases it's judged on. Through the whole app both search models got 48 of 50 tuning questions and 20 of 20 follow-up turns, 0 leaks. **The one locked run: 117/120 is the current score**, 0 leaks, 26 of 26 refused. Against 116 before, that's a tie; $0.72 |
| 2026-12-31 | System | [Whole answers to questions with several parts](system-evals/2026-12-31-whole-multi-part.md) | Bar not fully met: cq008 is better (0 to 2 of 2: its found part shows after the search limit), but cq007 tied live and is better only in the replay (the "part is missing" line no longer disappears). No prompt change. **The one locked run of the final code: 116/120, 0 leaks, 25 of 26 refused.** `main`'s code gives the same answer for all four misses, so by the rule set before the run it counts as 118 and passes. **116/120**, the number the run gave, was the score until the OpenRouter run. Made smaller after two reviews and replayed for free: 11 of 2,777 stored answers change (#621, #623). Live, before the reviews: 281 against 280 of 290 tuning turns, 0 leaks, 40 of 40 refused, p50 +2.7%. A prompt line for bt039 showed no gain and stays out. About $1.78 |
| 2026-12-31 | System | [Attach](system-evals/2026-12-31-attach.md) | Answers beside a person's own file: every gate met on `file.v2`, 117 of 120 right and 63 of 66 with both sides (56 on `file.v1`, which missed), 0 passed off, 0 orders followed. Ten fresh questions: 16 of 21 with both sides. About $0.67 |
| 2026-12-31 | System | [Combined eval](system-evals/2026-12-31-combined-eval.md) | **118/120**, the score until the whole-answers run, from one locked run of the code that shipped then, 0 leaks, every must-refuse question refused (#571). The first search by the app met its tuning gates (198 against 196 of 200, p50 1.2 s faster) but scored 113 on the locked 120, so `FIRST_SEARCH` stays `model`. The two prompt lines for #551 did no better than the merged code. 12 of 12 sums right; about $1.65 |
| 2026-12-29 | System | [A lower relevance floor](system-evals/2026-12-29-trademark-guide.md) | **116/120**, the score until the combined eval, from the second of two locked runs at 116, 0 leaks. **The floor goes from 0.05 to 0.035, on a rule changed between the runs**, but both answered bw117, which must be refused: the original rule missed, Wasim's amended rule (bw117 aside) met. Finds 7 more expected documents on the two-document set and loses none, 6 of them for one question (#431), for 8% more evidence a turn. Both were slower than earlier runs, but 100 paired questions don't show the floor is why (median +0.12 s, 95% interval -0.17 to +0.37 s). Right answers there stay at 99 of 100, for 4% more input tokens and about 24% more DeepSeek cost a turn. About $0.90 in all, an estimate |
| 2026-12-29 | System | [Host-first search with a rewrite](system-evals/2026-12-29-host-first-rewrite.md) | **Gate missed, nothing shipped.** The model rewrites a thin host search. Two pairs on the 100 tuning questions: 98 against 99, then 99 against 98, so host was one answer lower in pair 2. p50 1.08 and 1.15 s faster, p90 0.23 and 0.71 s slower, 0 leaks. `FIRST_SEARCH` stays `model`; about $0.70 |
| 2026-12-29 | System | [Half answers](system-evals/2026-12-29-silent-losses.md) | **Over our limit, and no fix built.** 11 of 60 turns on 20 new questions lose a part without saying so (#442), all a figure to work out from two shown ones; 0 of 45 on the other shapes, 2 of 246 on the older sets. The planned fix would have changed none of them; cited sums are an open decision. About $0.77 |
| 2026-12-29 | System | [What the coverage pass adds](system-evals/2026-12-29-coverage-additions.md) | No app code changes. Free replay of 1,953 turns: of 47 added paragraphs on tuning, 13 are right, 32 repeats and 2 from the wrong section. A same-section rule stops a repeat in 2 answers but can hide a second fact in a document without headings, so it isn't built; #495's rule would lose right answers, and headings in salvage (#448) change nothing. 6 tuning turns still lose a part silently (#442) |
| 2026-12-29 | System | [Wrong answers that passed the fact check](system-evals/2026-12-29-wrong-statements.md) | **The score stays 115/120 on the tightened key.** Five wrong answers that had the right words now fail (#469). All 11 locked runs with stored answers rescored: no result changes; no model run, $0 |
| 2026-12-29 | System | [Header-row citations and short facts](system-evals/2026-12-29-table-headers.md) | **Gate passed**, free replay: 9 of 1,953 recorded answers change, all bw058, each gaining its missing part. The follow-up passes take 2 more quotes, both whole fact lines, and lose none (#481, #472). The score stays 115 until a paid run |
| 2026-12-29 | System | [Whole answers](system-evals/2026-12-29-whole-answers.md) | **115/120**, from one run of the code that shipped, 0 leaks; the published score until the floor moved. Gate passed twice: 117 and 114 against 115 and 114 before the merge with #463, then 115. An answer now says when a part wasn't found (10 of 10 on tuning; the host used to drop that sentence), the abstention recheck is gone and a ticket asks for its missing details. bw058 still loses a part, cause found; $0.95 |
| 2026-12-29 | System | [A fairer answer key](system-evals/2026-12-29-answer-key.md) | **114/120 on a new key**, not a gain: the old key gives the same answers 113. 19 of the 94 answerable questions have their fact in more than one document, and answers must now state the facts. Two runs of `main`: 115 and 114, 0 leaks, $0.39 |
| 2026-12-29 | System | [Short facts, and facts beside a failed search](system-evals/2026-12-29-keep-good-facts.md) | **Gate passed:** locked 115 and 114, the same as `main` under the new key (#441), 0 leaks. bt036 shows its impact level again (#429). A failed search no longer drops cited facts (#430): shown by a replay of 1,225 recorded turns, since no search failed in the paid runs |
| 2026-12-28 | Model | [Inkling 2 Small as the answer model](model-evals/2026-12-28-inkling-2-small.md) | 115, 116 and 113 of 120, 0 leaks, against DeepSeek's 113 twice, but not clearly faster (p50 4.40, 4.70 and 4.09 s against 5.10 and 4.41 s) and about 1.8 times the cost a run, so DeepSeek stays; $1.13 |
| 2026-12-28 | System | [Keeping the facts a capped turn found](system-evals/2026-12-28-partial-answers.md) | **Gate failed on one line.** A capped turn keeps its cited paragraphs and says a part is missing (#359): 5 of 5 right, none on 9 questions that must refuse. Locked 114 and 113 against 115 and 113, 0 leaks, but unanswerable was 10/11 once. Given the same repair reply, a replay gives the same answer without the change. The rule against repeated additions (#360) cost a citation and is gone |
| 2026-12-28 | System | [DeepSeek V4.1 Flash 1214 and its reasoning effort](system-evals/2026-12-28-answer-model-1214.md) | 1214, live from today, scored 113/120 twice, 0 leaks (1017: 113 to 117). `low` and `none` averaged 111.5 and missed the gate by half an answer, so `high` stays, though `none` was 1.1 s faster at p50 and 45% at p95; $1.54 |
| 2026-12-24 | System | [Where a draft's minutes go](system-evals/2026-12-24-draft-check-time.md) | A Drive sync took up to 11.5 minutes: 30 s polling, test questions in a row and Vectorize's own lag (#379). Vectorize also refused writes in 4 of 10 library copies, 3 of them down to the last try, so the copy is now one upsert instead of 50. That doesn't shorten the index lag itself (140 s against 141 s) |
| 2026-12-23 | System | [Conflict detector](results/2026-12-23-conflict-detector.md) | Two-stage contradiction detector (#345), `conflicts-v3`: 96.8% precision (30/31) and 100% recall on a held-out set, above the approved 80% floor, so it ships (decision 0019); 23 of 24 with no false flag on tuning; on Brightwell 4 of 8 clashes clearly real, 3 debatable, 1 wrong; $0.22 per 90-document scan |
| 2026-12-23 | System | [Questions that need two documents](system-evals/2026-12-23-two-documents.md) | The failure in #333 doesn't show on 50 new tuning questions: 48/50 three times, and neither the draft nor the coverage pass skipped a retrieved part. No behaviour change; the tuning set ships; at most $1.00 |
| 2026-12-22 | System | [The policy in force](system-evals/2026-12-22-policy-in-force.md) | Dates reach the model only when two versions of a policy, or an upcoming one, are in the evidence (v17, #318): 5/15 to 15/15 on a new dates set, twice; locked 116/120 against 113 and 117 before, 0 leaks. A first version (v16) put the rule in every prompt and missed its gate |
| 2026-12-22 | System | [Follow-up questions](system-evals/2026-12-22-follow-up-questions.md) | First measurement of multi-turn chat: 8 locked conversations, 20/20 turns twice, tuning 9/9; no fix needed (#317) |
| 2026-12-21 | System | [Showing paragraphs early](system-evals/2026-12-21-early-paragraphs.md) | `EARLY_PARAGRAPHS=on` (#292) on Brightwell, 2 runs per mode: 117/117 off, 115/115 on, 0 leaks; the first paragraph came 0.30 s before the full answer at the median, so it stays off. The off runs cover the table rule of #274: tables 10/10, recall 1.000; $0.78 |
| 2026-12-21 | System | [Cold starts and first load](system-evals/2026-12-21-cold-starts-and-first-load.md) | Slow first responses are cold starts of the web Worker: 25 of 88 requests on new connections, 2 of 78 on a kept one (each the first). In a lab, cold web 417 to 377 ms and Brain 112 to 84 ms; minifying made it worse. A new chat downloads 579 to 283 KB of scripts and fonts first, a saved one 389 KB |
| 2026-12-19 | System | [Host-first search](system-evals/2026-12-19-host-first-search.md) | `FIRST_SEARCH=host` (#234) on Brightwell, 2 runs per mode: p50 3.73 s to 2.75 s and 1 fewer DeepSeek call per turn, but 116/114 to 114/113, the same 3 answerable questions lost in both host runs, tables and images down, 0 leaks; stays `model`; $0.67 |
| 2026-12-19 | System | [Page load round trips](system-evals/2026-12-19-page-load-round-trips.md) | Sources 7.5 s to 279 ms (27x), People ~7.9 s to 474 ms (17x), every other page 2.1 to 3.4x faster: at most 3 sequential D1 round trips per page-load route, 4 to open a chat with citations (#218). Moving the corpus database to Frankfurt (#220): Sources 155 ms (48x overall), People 296 ms (27x), the rest 89 to 117 ms. Audit fixes (#223 to #233): People 164 ms (48x), Sources 128 ms (59x); chat answers about 2.9 s server time from about 5.1 s (indicative) |
| 2026-12-13 | Model | [Gemini 3.8 Flash vs DeepSeek V4.1 Flash on Brightwell](model-evals/2026-12-13-brightwell-gemini-vs-deepseek.md) | 113/120 vs 115/120, both 0 leaks and tables 10/10; Gemini refuses more (25 vs 19) and is far slower (p50 19 s vs 4 s); $0.91 on the Vertex key |
| 2026-12-13 | System | [Grounded tables](system-evals/2026-12-13-grounded-tables.md) | Answers keep cited Markdown tables (#198, #206); Brightwell battery on DeepSeek V4.1 Flash 114/120 on main and #202, 114 and 115/120 on #208 (prompt v15), tables 10/10, 0 leaks |
| 2026-10-25 | Model | [DeepSeek V4.1 Flash vs GLM 5.3 Flash](model-evals/2026-10-25-workers-ai-chat-models.md) | DeepSeek's 503s exposed a search-cap bug (fixed in PR #72); on the fixed build 118/120 vs 117/120 at half the latency (p50 7.5 s vs 14.3 s); production switched to DeepSeek |
| 2026-10-25 | Model | [Embedder bake-off: BGE-M3](model-evals/2026-10-25-embedder-bge-m3.md) | Dense recall@3 0.990 vs 0.969, query embed p95 133 ms vs 4 s, indexing 13x faster; full battery 118/120 for both; BGE-M3 replaced Qwen3 at the same price |
| 2026-10-08 | System | [Pointer twin fix](system-evals/2026-10-08-pointer-twin-fix.md) | The coverage pass returned empty content 67% of the time; fixed: full battery 117/120 with 0 leaks (vs 115/120 twice on the [redesign build](system-evals/2026-10-08-redesign-verification.md)), q028 0/4 to 3/3, q088 1/4 to 3/3; new tuning set shows no measurable change (46/48 vs 47/48) |
| 2026-10-08 | System | [Redesign verification](system-evals/2026-10-08-redesign-verification.md) | 115/120 twice, 0 leaks; A/B finds no sign the redesign caused the gap from 118 |
| 2026-09-06 | System | [Pointer-triggered coverage](system-evals/2026-09-06-northwind-pointer-coverage.md) | Systemic fixes only: 116 to 118/120, no corpus-fitted logic |
| 2026-08-31 | System | [Northwind grounding repair](system-evals/2026-08-31-northwind-grounding-repair.md) | Live pass rate 72% to 95% (114/120) without touching a scorer |
| 2026-08-31 | Model | [Chat model bake-off](model-evals/2026-08-31-chat-model-bakeoff.md) | GLM 5.3 Flash confirmed: 114/120 at one ninth the price of its closest rival |

## Layout

```
evals/
  README.md            this index
  model-evals/         one report per model comparison campaign
  system-evals/        one report per application improvement campaign
  conflicts/           harness for the conflict detector (eval-only Worker, run and score scripts)
  attach/              40 questions about a person's own file, with a $1.50 stop (attach/README.md)
  openrouter/          which OpenRouter model for which job: shortlist, bars, cases and scripts (runs on GitHub only)
  dictation/           50 spoken questions and their scorer for dictation (not run yet)
  results/<date>/      frozen findings JSON backing each report
```

In the 2026-10-25 findings, a `questionsFile` of `<scratchpad>/...` means the repo copy: `search-budget-fix-check/questions.json` or `smoke-10-questions.json`.

The 2026-10-25 results are split by build:

```
results/2026-10-25-chat-models/
  (top level)                  pre-fix full runs, d9a0203, prompt v13: findings, checkpoint, summary and logs per model, plus the 10-question smoke
  fix-build-full/              final full runs on the fix build, e1e0432, prompt v14
  search-budget-fix-check/
    questions.json             the 19-question check set
    round1/                    soft cap only, 0cd4689
    strict/                    a later cap is hard, 5c61bea
    softcap/                   final rules, f050672
results/2026-12-13-brightwell/
  deepseek-main/               Brightwell battery on main before #202 (harness c96a3b6)
  deepseek-grounded-tables/    the same battery on #202 at 5e5fdf6 (harness fa779a1)
  deepseek-table-rows/         the same battery on #208 at 15a8aba, prompt v15
  deepseek-table-rows-final/   the same battery on #208's final code, 3257570
  gemini/                      the same battery on Gemini 3.8 Flash at 27beb5e (resumed once at q68)
results/2026-12-19-host-first-search/
  model-1/ host-1/ model-2/ host-2/   Brightwell battery on #234 (4056fad), FIRST_SEARCH model or host, run in that order
  smoke/                       the 4-question smoke, one run per mode
  workers-ai-usage.json        Workers AI calls, tokens and neurons per run window (cost, calls per turn)
  run-battery.sh, compare.mjs  the driver and the comparison script; comparison.md is its output
results/2026-12-21-early-paragraphs/
  off-1/ on-1/ off-2/ on-2/    Brightwell battery at 562a486, EARLY_PARAGRAPHS off or on, run in that order
  tuning-on/                   the 50 tuning questions, once, with it on
  workers-ai-usage.json        Workers AI calls, tokens and neurons per run window
  run-battery.sh, compare.mjs  the driver and the comparison script; comparison.md is its output
results/2026-12-28-answer-model-1214/
  high-1/ low-1/ none-1/ high-2/ low-2/ none-2/   the locked Brightwell battery per reasoning effort, run in that order
  t-*/ d-*/                    the 50 tuning and the 50 two-document questions, once per effort
  failed-calls.json            the seven failed attempts, their cause and what happened next
  run-battery.sh, compare.mjs  the driver and the comparison script; comparison.md is its output
results/2027-01-01-openrouter-models/
  <step>-results.json          every reply of a step: rerank, embeddings, pictures, answers
  <step>-summary.md            the table that step printed
  stack-bge/, stack-cohere/    the whole app on the tuning questions and follow-ups, with each search model
  stack-locked/                the one locked run, the published score, with its answers gzipped
results/2026-12-29-coverage-additions/
  replay.ts, compare.py        every recorded turn through one version of the code, and the answers that differ (changes-*.txt)
  labels.json, make-labels.py  each paragraph the coverage pass adds on the tuning sets, labelled by hand
  check-rules.ts, rules.txt    the rules tried on those labels
  *.patch                      the two changes tried and not built: the same-section rule, and headings in salvage
  lost-parts.ts, .txt          the tuning answers that lose a part, and the draft sentences that were dropped
results/2026-12-29-wrong-statements/
  rescored.md, rescored-key-before.md   the 11 locked runs with stored answers, on the new key and the one before
results/2026-12-29-trademark-guide/
  search-1.jsonl.gz, corpus.sqlite.gz   770 tuning searches with every candidate's score, and the corpus tables they ran on
  replay.ts, report.md         plays them back through the pipeline with other settings
  runs/locked-1/, runs/locked-2/   the two locked runs at 0.035, locked-2 the published score; run-locked.sh made them and check-locked.mjs holds them to both rules
  runs/speed/                  the paired speed run of 0.05 against 0.035: every turn with its searches and tokens, and the report
  run-speed.sh, live-floor-speed-eval.ts, score-speed.ts   what ran and scored it, with speed-trace.patch and a free proof
  record.ts, search.ts         what a recorded search holds, and its reader
results/2026-12-29-host-first-rewrite/
  runs/                        two pairs, model against host, on the tuning and two-document sets, and the warm-ups, gzipped
  app-and-harness.patch        the code measured and not shipped, on 76c5088d
  run.sh, trace.patch, warm-questions.json     the driver, the trace logging and the warm-up questions
  score.ts, score.txt          right answers, times, leaks, thin rate, model calls and the gate
  question-searches.json, thin-rule.ts, .txt   the 100 tuning questions searched as asked, and the thin rule's free check
results/2026-12-29-table-headers/
  replay.txt                   recorded drafts through `main` and the change, with replay-review-fixes.ts below
  accepted-quotes.ts, .txt     the quotes only the change accepts, and the chunks that hold them
results/2026-12-29-silent-losses/
  runs/base3-*                 `main` at 9df83be0, 3 runs each on the two-document, whole, partial and silent-loss sets, gzipped
  count.py, counts.txt         the silent losses per run and shape
results/2026-12-29-whole-answers/
  runs/base-*, runs/v18a-*     `main` and the change on the tuning sets, and the change twice on the locked set
  runs/combined-locked-1/      the locked set on the code that shipped: the published score until the floor moved
  checkout.sh, run.sh, trace-*.patch, tickets.mjs, summarize.py   the drivers, the trace logging and the scores
  replay-review-fixes.ts       recorded drafts through the measured and the reviewed code; replay-table-delimiters.txt is its run for #480
  workers-ai-usage.json        Workers AI calls and neurons per run window
results/2026-12-29-answer-key/
  run-1/ run-2/                the locked Brightwell battery on the new key, each answer kept as `given`
  rescore.ts, rescored.md      scores stored runs again with the current key; its output for the 2026-12-28 runs
  workers-ai-usage.json        Workers AI calls, tokens and neurons per run window
results/2026-12-28-inkling-2-small/
  run-1/ run-2/ run-3/         the locked Brightwell battery on Inkling 2 Small
  smoke/, smoke-questions.json ten tuning questions, run first
  run-battery.sh, compare.mjs  the driver and the comparison with DeepSeek's two runs; comparison.md is its output
results/2026-12-19-page-load/
  page-bench.js                the browser-side page timer (Aside REPL)
  baseline-staging.txt         staging before #218
  after-phase-a-staging.txt    staging after #218 (73ca3e3)
  brain-routes-and-colos.txt   Brain route timings and each D1 database's serving data center
results/2026-10-25-embedder-bakeoff/
  summary.json, raw-*.json     Stage 1, dense retrieval per embedder
  full-battery-bge-m3/         Stage 2, full battery on a BGE-M3 index (d9a0203, dirty tree)
```

Conventions: reports are date-prefixed markdown, one file per campaign. Each report carries a TL;DR, the setup, results, what changed and why, honest caveats and exact reproduce commands. Never edit a published report's numbers; a new campaign gets a new file.

## Reproduce

A Brain on a laptop has no search index since January 2027, so the commands below search by words only there, and their scores can't be compared with earlier ones. The `stack-*` steps on GitHub run the same evals with both searches ([evals/openrouter](openrouter/README.md#the-whole-app)).

The live Northwind eval needs the isolated eval worker and the seeded corpus generation:

```bash
npx wrangler dev --config workers/brain/wrangler.jsonc --port 8789 --persist-to .wrangler/state-eval
npm run eval:northwind -- --live http://127.0.0.1:8789                 # locked production model
npm run eval:northwind -- --live http://127.0.0.1:8789 --model <id>    # loopback-only candidate override
npm run eval:northwind -- --live http://127.0.0.1:8789 --model <id> --score-unavailable   # score a turn that stays 503 as a failure instead of stopping
npm run eval:northwind -- --live http://127.0.0.1:8789 --questions content/northwind/tuning-questions.json   # tuning set, not the locked 120
```

Results land in `eval-output/findings*.json`. `--score-unavailable` is recorded in the checkpoint and the findings; `--resume` only continues a run that used the same setting (any other mismatch starts over, with a stderr notice naming the differing fields) and asks the unavailable questions again. The 2026-10-25 frozen snapshots predate the `scoreUnavailable` and `latency.unavailable` fields; the pre-fix DeepSeek run and the BGE-M3 battery used the flag ("scored as a failure (--score-unavailable)" appears in their run logs). A `--questions` run lands in `eval-output/tuning/<file>/` so it can never be mistaken for, or resumed into, the locked run.

The live Brightwell eval runs the same live layer on the Brightwell corpus (`content/brightwell/questions.json`, 120 locked questions). Start the Brain on a fresh `--persist-to`, so the harness seeds Brightwell; it stops if the Brain retrieves a document that isn't Brightwell's:

```bash
npx wrangler dev --config workers/brain/wrangler.jsonc --port 8789 --persist-to <fresh dir>
npx jiti src/lib/eval/live-brightwell-eval.ts --live http://127.0.0.1:8789                                  # the production model
```

`--effort high|low|none` runs the production model at that reasoning effort, on a loopback Brain only. Each effort writes its own files, the recorded pipeline version ends in `effort-<value>`, and a turn whose Brain doesn't confirm the effort stops the run.

`--first-search model|host` picks who makes each question's first search, under the same rules: a loopback Brain only, files of its own, and a turn that ran the other way stops the run. A `host` run's recorded version ends in `first-search-host`. It's off everywhere else.

`--pace <seconds>` is the least time between two turn starts. Use it when the provider limits requests per minute. A turn that stays unavailable, or that had a model call or a search fail inside it, stops the run unscored: wait a minute, then add `--resume`. Don't combine a paced run with `--score-unavailable`. The follow-up eval takes both flags but can't resume.

`--side-by-side <n>` asks up to 8 questions at once. The answers and the scoring are the same, the times can be a little longer, and the findings record the number. It can't be combined with `--pace`.

`--go-on` is a `--resume` that may use another Brain with the same documents, and that stops when the saved answers are missing or of another run instead of starting over.

A turn whose search by meaning failed and ran on keywords only stops the run unscored too, since January 2027. Before, it was scored with a warning.

On GitHub, with the models on OpenRouter, the `stack-*` steps of `model-evals.yml` run these evals: [evals/openrouter](openrouter/README.md#the-whole-app).

`--questions content/brightwell/tuning-two-document-questions.json` asks the 50 tuning questions that need two documents (`b2001` to `b2050`), with one expected fact per asked part. `tuning-partial-questions.json` asks 14 with three asked facts each (`bp001` to `bp014`): 5 with one fact missing from the corpus, 9 that must refuse. `tuning-whole-questions.json` asks 18 (`bh001` to `bh018`): 8 for a process and one of its facts, 5 with one absent part, 5 single absent facts. `tuning-silent-loss-questions.json` asks 20 (`bs001` to `bs020`) in the shapes that lost a part without a word (#442), 5 each: a list's lead-in plus one of its items, which policy applies plus a fact from it, a figure worked out from two quoted ones, and one absent part. An answer that says part of the question wasn't found (`missingPart` in the results) never passes.

`--expect-model` sends no override and fails closed if the Brain answers with any other model. The harness checks the Brain holds this checkout's seed before the first question and after the last, and records the seed and question-set digests. Results land in `eval-output/brightwell/locked/` (a `--questions` tuning file goes under `eval-output/brightwell/tuning/`), with pass counts by Brightwell category. Permission questions run as the question's principal and pass only by abstaining without retrieving a forbidden document. Every other category passes on citing a document that states each needed fact, and on stating those facts; `citedOther` counts answers that also cite a document the key doesn't accept (on a trap, usually the distractor). Each result keeps the answer it scored as `given`, so a later key or scorer can be run on it again.

The live follow-up eval asks short Brightwell conversations (`content/brightwell/follow-up-questions.json`, 8 locked; `tuning-follow-up-questions.json`, 4 tuning) on the same kind of Brain:

```bash
npx jiti src/lib/eval/live-follow-up-eval.ts --live http://127.0.0.1:8789                                                                   # the 8 locked conversations
npx jiti src/lib/eval/live-follow-up-eval.ts --live http://127.0.0.1:8789 --questions content/brightwell/tuning-follow-up-questions.json   # the 4 tuning ones
```

They run as saved conversations of the loopback user, with that user's rights and no assumed person (whose history is empty on purpose). Before each follow-up the harness reads the conversation back and stops unless Brain holds every earlier answer. A turn passes on citing a gold document and stating every expected fact; an unanswerable one passes only by abstaining. The findings count openings and follow-ups apart, by kind, with the full text of each failed answer. A second run overwrites the first, so copy `eval-output/brightwell/follow-up-locked/` between runs. An unavailable turn is retried as the same saved turn, then stops the run; the answers so far stay in the checkpoint file, and there is no `--resume`.

The live policy-dates eval checks that an answer quotes the version of a policy that is in effect. It has a corpus of its own (`content/policy-dates`, 30 short synthetic documents, 15 questions and 3 tuning ones), so start its Brain on a fresh `--persist-to` that never held Brightwell; the harness seeds it and stops on any other corpus:

```bash
npx wrangler dev --config workers/brain/wrangler.jsonc --port 8789 --persist-to <fresh dir>
npx jiti src/lib/eval/live-policy-dates-eval.ts --live http://127.0.0.1:8789                                                                  # the 15 questions
npx jiti src/lib/eval/live-policy-dates-eval.ts --live http://127.0.0.1:8789 --questions content/policy-dates/title-variant-questions.json   # the 3 title-variant ones
```

Three questions each: an old and a current version (`dates-old-new`), a current and a future one (`dates-future`), the same pair asked about the future one (`dates-asked-future`), an undated right document (`dates-undated`) and a newer document on another topic (`dates-other-topic`). Their dates sit only in the metadata, never in a title, path or body, and the future ones are in 2030 or later. The 3 tuning questions (`dates-title`) are about versions told apart in the title: a year, "v2 (final)", "v3". A question passes on citing the right document, stating its fact and not citing the other one. Results land in `eval-output/brightwell/policy-dates/` (the tuning file's under `eval-output/brightwell/tuning/title-variant-questions/`); the findings record the prompt version, so a run on an older Brain can't pass for a new one.

Any Brightwell question can also carry `expected_facts` (one list of accepted spellings per fact, all facts needed), `must_not_cite_document_ids` (documents it may retrieve but not cite), `wrong_statements` (what it must not say) and `also_accepted_document_ids`.

### The locked answer key

Since 2026-12-29 (#441) the locked 120 are scored on facts as well as documents, so a score from before that date can't be compared with one after it.

- `expected_document_ids` holds one document per needed fact or set of facts. `also_accepted_document_ids` lists, per expected document, the others that state the same. A two-document question needs a valid document for each part; one document counts for both when it's listed under both.
- A document is accepted only when it states the asked fact by itself, for the case asked, and the question's asker may read it. Out: one that states a rule for something narrower (partner agreements, a laptop's patches, a portal's tickets), one that reports a single past event, and one that needs a second document to reach the answer.
- A trap's look-alike, named in its `note`, is never accepted, even where it repeats the right fact (`bw_engineering_change_management_policy` on bw050 and bw054).
- The fact check looks for a fact's words. It doesn't read negation or who does what, so a wrong answer that cites the right documents can pass. Pick spellings that a denial doesn't contain: "will be open", not "be open".
- `wrong_statements` lists what the documents contradict (since #469, on bw001, bw060, bw063, bw080 and bw084). An answer that says one fails, unless the same clause denies it first ("neither Denver nor Dublin is closed"). Write whole statements that no right answer makes: "the CFO signs the contract" is true up to $2 million, so it isn't listed.
- `evidence` holds a word-for-word quote for every accepted document. `brightwell-questions.test.ts` checks the quotes, the facts in them and the asker's rights.
- Facts and spellings come from the documents, never from an answer. A right answer that fails on its wording is reported as a miss, not fixed by adding its wording.
