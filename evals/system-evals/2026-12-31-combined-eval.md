# Combined eval: 118 of 120, and a faster search that didn't hold up

**118 of 120** was the score until [the whole-answers run](2026-12-31-whole-multi-part.md) later on 31 December, from one locked run of the code that shipped on 30 December 2026: 0 leaks, and every question that must be refused was refused. The run answers #571, which put off all measuring of loop 4 and the first wave of loop 5 to one place.

Two changes were on trial, and neither ships:

- **The first search by the app** met all its gates on the 100 tuning questions, then scored 113 on the locked 120 against 118 without it. `FIRST_SEARCH` stays `model`.
- **Two extra prompt lines for questions with one answerable part (A6, #551)** did no better than the merged code. They aren't merged.

## What ran

30 December 2026, 22:14 to 31 December, 01:21 UTC, in a local Brain with DeepSeek V4.1 Flash 1214 at high effort. 1,001 answered turns, about $1.65 by the usage in each reply; the cap was $3.50.

Not measured: dictation, which #571 also listed. It's #617 now.

| Code | Commit | What it is |
| --- | --- | --- |
| main | `e364e084` | loop 4 and the first wave of loop 5: sums (#442), partial answers, tables in Word files, first-search code |
| a6 | the same with `a6.patch` | two more prompt lines |
| old | `c4850c25` | the code before loop 4 |

Nothing merged after `e364e084` and before this write-up changes how a question without a file is answered.

## Results

| Step | Code | Turns | Facts right | Leaks | p50 | p90 | A turn |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Hard questions, 3 rounds | main | 135 | 124 | 0 | 5.0 s | 7.1 s | $0.0014 |
| 32 of them where something is missing | a6 | 96 | 92 | 0 | 5.2 s | 8.1 s | $0.0013 |
| Hard questions | old | 72 | 41 | 0 | 5.1 s | 9.7 s | $0.0019 |
| 12 conversations, one follow-up of each asked again | main | 41 | 41 | 0 | 2.9 s | 4.1 s | $0.0015 |
| Tickets | main | 9 | 9 | 0 | 3.9 s | 9.1 s | $0.0022 |
| **Locked 120, as it ships** | main | 120 | **118** | 0 | 3.7 s | 6.8 s | $0.0022 |
| Locked 120, first search by the app | main | 120 | 113 | 0 | 3.0 s | 5.4 s | $0.0015 |

**What loop 4 brought,** on the same kind of question: limits and lists went from 0 of 15 to 13 of 15. Of the 18 sums asked, 12 are worked out and all 12 are right. The other six (bs014 and bs015) are figures the app can't prove belong together, so it shows both instead of a sum. bs014 also says that a part is missing.

**Refusals:** all 131 questions in the tuning steps that must be refused were.

## The first search by the app

Today the model's first call only writes a search. With `FIRST_SEARCH=host` the app searches a conversation's first question as asked, and the model's first call writes the answer.

| | Model searches | App searches | Gate |
| --- | --- | --- | --- |
| Tuning, 100 questions twice | 196 of 200 | 198 of 200 | at most 2 fewer: met |
| p50 | 3.66 s | 2.47 s | at least 0.8 s faster: met |
| p90 | 6.05 s | 6.52 s | at most 0.5 s slower: met |
| Leaks | 0 | 0 | 0: met |
| **Locked 120** | **118** | **113** | at least 113, 0 leaks, bw117 the only wrong answer to a question that must be refused: **missed**, bw101 was answered too |

| Question | Model searches | App searches |
| --- | --- | --- |
| bw014 | right | refused, though the answer is there |
| bw060 | right | leaves out the approver and the quotes |
| bw084 | right | shows the table row, leaves out that the office is open |
| bw087 | right | the right fact from another document than the key names |
| bw101 | refused, as it must be | gives a general sentence and says a part is missing |
| bw117 | refused, as it must be | the same |
| bw077 | refused | refused |
| bw081 | refused | right |

bw014, bw084, bw087 and bw101 passed in all 11 locked runs of 28 and 29 December. That points to the switch, but one run per side can't prove it (six lost against one gained is p = 0.125 in an exact paired test). bw060 and bw117 say less: both also failed most locked runs of 29 December with the model's search, so passing both here is partly luck in the 118 too. The gate was set before the run, and it decides.

**This is the third try that misses** (19 and 29 December were the others). The tuning questions don't show the loss: they name what they want in the documents' own words, while some locked questions need the model to put them differently first. Another try needs tuning questions of that kind, written before anything is changed.

## A6

| | main | a6 |
| --- | --- | --- |
| cq006, the question of #551 | 3 of 3 | 2 of 3 |
| cq007 | 1 of 3 | 2 of 3 |
| cq008 | 0 of 3 | 0 of 3 |
| The other 29 | all | all |

A6 met its gate (2 of 3, nothing refused by main is answered). It isn't better than what's merged, so it stays out. #551 is fixed by the merged code.

## What's still wrong

- **cq008** is refused in all six runs: the turn runs out of searches with no draft that passes the checks.
- **cq007** leaves a part out without saying so in 2 of 3.
- **cq001** leaves the flight class out in 2 of 3, in an answer that asks for five things.
- **bt039** is refused by the model in both runs, though the answer is in two documents.
- **Tables:** 68 of the 96 on main have no line of text directly above.
- **Spreadsheet rows:** 16 of 46 show a piece of the row, mostly the price asked for.

## What was changed on the way

- **The locked row ran on the app's first search,** since that was to ship. The plan said the merged code as it is. It was changed before the row ran and is written in the run plan.
- **Then the row of the plan ran after all,** once, because the first result couldn't tell the switch from the merged code. So the locked questions were asked twice, on two settings. Nothing was tuned on them.
- **The run stopped once,** at a two-hour limit of the tool that started it, and went on where it was. Five searches failed at the service and were asked again.

## Files

The plan with its gates, every script, all answers with their cost (`turns.jsonl.gz`) and the full report are in [`evals/results/2026-12-30-combined-eval/`](../results/2026-12-30-combined-eval/). To score them again: `report.ts <turns.jsonl> <a checkout of e364e084>`.
