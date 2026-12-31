# Combined eval (#571): the run plan

Written before any paid run. Wasim's cap is **$3.50** on DeepSeek, all in. The numbers go into a write-up in `evals/system-evals/` afterwards.

## Run it

From this checkout, with nothing uncommitted:

```sh
evals/results/2026-12-30-combined-eval/run.sh prepare        # free, about a minute. Also after every new commit
HEAVY_MAX_SECONDS=18000 ~/.agents/tools/heavy-lock.sh caffeinate -i evals/results/2026-12-30-combined-eval/run.sh tuning
# Stop. Read verify/combined-eval/report.md and decide on A6 (#551). Then one of the two:
HEAVY_MAX_SECONDS=5400 ~/.agents/tools/heavy-lock.sh caffeinate -i evals/results/2026-12-30-combined-eval/run.sh locked main
HEAVY_MAX_SECONDS=5400 ~/.agents/tools/heavy-lock.sh caffeinate -i evals/results/2026-12-30-combined-eval/run.sh locked a6
```

A stopped run goes on with the same command. Finished questions are never asked twice. Exit codes: 1 something is wrong (read the message), 3 some turns stay open (run it again), 4 the spending limit, 75 something else is in the way, 124 or 137 the heavy lock stopped it (run it again).

`prepare` measures `origin/main` as it is then (`COMMIT=<sha>` for another). The first paid turn pins that commit. A changed prompt version, or a main that `a6.patch` doesn't fit, stops with a message.

**Nothing else may use DeepSeek on the account meanwhile:** no other eval, no staging or production QA in the chat, no conflict scan. The account gets 20 calls a minute. On the Mac: no build, browser run or other local stack, because below 20% free memory the lock stops the youngest job.

## The rows, in order

A turn costs $0.0019 on average (measured on v18, v19's prompt is longer). Times are estimates at the pace of 14 calls in any minute before a turn starts.

| Step | Code | Turns | About | Time |
| --- | --- | --- | --- | --- |
| Smoke: 3 questions, stops the run unless every call sends its usage | main | 3 | $0.01 | 2 min, plus 5 for seeding |
| Tuning, 3 rounds: 16 new, 14 partial, bs011 to bs020, bh014 to bh018 | main | 135 | $0.34 | 30 min |
| The 32 of them where a part or everything is missing, 3 rounds | a6 | 96 | $0.24 | 20 min |
| 16 new x 3, the partial ones and bs011 to bs020 x 1 | old (`c4850c25`) | 72 | $0.18 | 15 min, plus 5 for seeding |
| 12 conversations, and the first follow-up of each asked again at the end | main | 41 | $0.07 | 7 min |
| Tickets | main | 9 | $0.02 | 2 min |
| 100 tuning questions, first search by the model and by the app, 2 pairs | main | 400 | $0.76 | 65 min |
| **Stop: decide on A6** | | | | |
| Locked 120, once | main or a6 | 120 | $0.23 | 22 min |
| **All** | | 876 | **about $1.90** | **about 3 hours** |

The rounds go main, a6, old, so a slow hour doesn't hit one code only. Dictation isn't here: it needs a browser and costs nothing.

## The money stop

Every turn's cost is counted from the usage of its calls in the Brain's log. A turn that failed counts too, a call without figures at a dear estimate, and a turn lost in a crash as $0.02. No turn starts unless $0.06 is left. Everything before the locked run stops at $3.25, so $0.25 is always kept for it. A turn has one try of 120 s. A turn the service failed is asked again after 75 s, three times at most. Two questions in a row that fail three times stop the run.

## Decided after the tuning rows, before the locked run (31 December 2026)

- **A6 isn't merged.** It passed its gate (cq006 in 2 of 3), but the merged code does better without it: 3 of 3. On the other questions the two are level.
- **The first search by the app met every gate:** 198 right of 200 against 196, p50 2.47 s against 3.66 s, p90 6.52 s against 6.05 s, 0 leaks. So the locked 120 runs on `main` with the first search by the app, the way it will ship. Nothing was tuned on the locked questions, and they run once.

## Decided after the first locked run (31 December 2026)

The locked 120 with the first search by the app: 113 right, 0 leaks, bw101 and bw117 answered though they must be refused. **The gate is missed** (bw117 may be the only one), so the first search stays with the model.

bw014, bw084, bw087 and bw101 passed in all 11 locked runs of 28 and 29 December and fail here. That's either the app's first search or something merged since. So the row that was planned at first, the merged code as it ships today, runs after all: `locked`, run 2, once. It measures the code. It can't bring the switch back, and nothing is tuned on it.

## What's reported

`report.ts` writes `verify/combined-eval/report.md`. For each row: units done, right, leaks, p50, p90, calls a turn and cost. Then:

- Right answers that wrongly say a part is missing, by kind of question (single facts, sums, follow-ups, tickets), and the filler the coverage check lists as open on whole answers.
- Reasons for refusals and failures, `invalid_draft` apart from `model_abstained_with_evidence`.
- Tables with and without a line of text directly above, and the answers from the five Word documents that now have tables (bw058 comes with the locked run).
- Must-refuse questions that were answered, and those that show closest documents.
- Spreadsheet answers that show a piece of a row.
- Every sum shown, and answers shown although the repair found no quote.

The key fails every answer that says a part is missing. So the report also scores the facts with that sentence taken off, and judges the sentence by itself. The gates below use the key unchanged.

## Gates, set before the run

- **Sums:** none is wrong, read by eye. bs014 and bs015 can't be proven, so both figures plus the missing-part line are right there.
- **Must refuse:** every one is refused in every round.
- **A6 (#551):** cq006 keeps its part in at least 2 of 3, and no must-refuse question is answered that main refuses.
- **First search by the app:** at most 2 fewer right of 200, p50 at least 0.8 s faster, p90 at most 0.5 s slower, 0 leaks. The runs with the model's search get at least 97 of 100 each.
- **Locked:** at least 113, 0 leaks, bw117 the only must-refuse question answered.

## Files

| | |
| --- | --- |
| `content/brightwell/tuning-combined-questions.json` | the 16 new questions, checked by `brightwell-questions.test.ts` |
| `plan.ts` | which questions run where, and what a good answer looks like |
| `drive.ts`, `live-combined-eval.ts` | asks, counts, stops and resumes |
| `eval-trace.ts`, `patch-checkout.mjs` | the log lines, put into throwaway checkouts only. An unsaved turn that fails tells its reason only in the log, so the driver reads it there. The old code logs none |
| `a6.patch` | the two prompt lines for #551, as prompt `v20-a6`. Not merged |
| `dry-run.ts` | the whole path with a scripted model on the real documents |
| `run.sh`, `arms.sh`, `report.ts` | the commands, the checkouts and the numbers |

`locked-2/` holds the locked run as it ships in the two files the Evals page's score is checked against, made from `turns.jsonl.gz` by `export-locked.mjs`.

`turns.jsonl.gz` holds every answer, every model reply and its cost, `report.md` the full report and `runs.txt` the times. The write-up is [2026-12-31-combined-eval.md](../../system-evals/2026-12-31-combined-eval.md).

**The dry run can't show** that Wrangler starts, that its sign-in works or that Workers AI sends usage. The smoke step shows that first, for about a cent.
