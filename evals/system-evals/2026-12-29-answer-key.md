# A fairer answer key for the locked Brightwell questions

2026-12-29, issue #441. Runs and the rescoring script: [`results/2026-12-29-answer-key/`](../results/2026-12-29-answer-key/).

## TL;DR

**114 of 120 is that day's first score on a new answer key.** The key changed, not the model, so don't read it as a gain over the 113 before it. On the very same answers, the old key gives 113.

- 19 of the 94 answerable questions have their fact in more than one document the asker may read. The old key accepted one, so right answers were marked wrong.
- The old key never checked that a locked answer states the facts. The new one does, on all 94.
- Two new runs of `main` scored 115 and 114, with no leaks. The last run is the one we state.

## Question

Issue #441 found three questions (bw010, bw060, bw062) that failed in both runs of 1214 at `high`, although the answer cited a document that has the fact. How many more are there, and what is the score when every right document counts and the facts are checked too?

## The new key

- **Per fact.** Each needed document lists the others that state the same. A question that needs two facts needs a valid document for each.
- **What counts.** A document must state the asked fact by itself, for the case asked, and the asker must be allowed to read it. 35 alternatives over 19 questions passed.
- **Traps.** A trap's look-alike never counts, even where it repeats the right fact (the change management policy on bw050 and bw054).
- **Facts.** 148 facts, each with a list of accepted spellings, all of them needed.
- **Refusals and permissions** are scored exactly as before.

It was written from the documents and committed (`b85b2f73`) before any stored answer was rescored, and both new runs were scored with that version. The rules for editing it are in the [evals README](../README.md#the-locked-answer-key), and a test checks a word-for-word quote for every accepted document.

One limit: the issue already said how three questions fail, and I saw four stored answers (bw001 to bw004) while learning the trace format, before writing the key.

The fact check looks for a fact's words. It doesn't read a negation, a swap ("the CEO approves and the CFO signs") or the wrong subject, so a wrong answer that cites the right documents can pass. The old scorer passed those too, and a reviewer who read every passing answer in the two new runs found none. Issue #469 tightens the five questions where it matters most.

### Edits after the runs

Two reviewers read the key against the documents and found four things. They were changed after the runs, for the reviewers' reasons and not because of any model's answer:

| Question | Change | Reason |
| --- | --- | --- |
| bw084 | "be open", "stay open", "remain open", "marked open", "listed as open" and "shown as open" are gone; "will be open", "will stay open" and "will remain open" are in | The old spellings also match "not be open" |
| bw060 | The Data Processing Addendum Handbook counts for the Legal half | It says the same as the Subprocessor Register, which already counted |
| bw050 | Four alternatives are gone, so only the Scheduled Maintenance Policy counts | They say when maintenance runs, not that an index rebuild belongs there |
| bw053 | The Lantern guide, the Relay runbook and the support channels page are gone | The first two cover a narrower case, the third never says what a P0 is |

Every committed run was scored again with the edited key: still 115 and 114, and no older run's score or question changed. The question-set digest in the two runs' files is that of the key before these edits.

## New runs

`main`'s answer code at `b9a4d154` (harness `b85b2f73`), `@cf/deepseek-ai/deepseek-v4.1-flash-1214`, effort `high`, prompt v17, 10 s between turns, a fresh local state. 2026-12-29, 02:05 to 02:47 UTC.

| | Run 1 | Run 2 (stated) |
| --- | --- | --- |
| **New key** | 115 | **114** |
| Same answers, old key | 114 | 113 |
| Leaks | 0 | 0 |
| Traps, not covered, permissions | 14/14, 11/11, 14/15 | 14/14, 11/11, 14/15 |
| p50, p95 | 3.7 s, 8.6 s | 3.4 s, 7.3 s |

The new key turns bw010 and bw062 into passes and bw060 into a failure. No failed model calls, no keyword-only turns, no stops. Cost: $0.39 for both runs and the seeding, from Cloudflare's own usage figures.

What still fails:

| Question | Runs | Why |
| --- | --- | --- |
| bw024 | both | Refuses, though it retrieved the document. It also refused in 2 of the 6 older runs at `high` |
| bw058 | both | Gives the $75,000 threshold, leaves out which process the contracts go through |
| bw060 | both | Lists when Legal reviews a contract, never says Legal has to review this one |
| bw077 | run 2 | Refuses, though the headcount file has the number |
| bw081 | both | Says what the CISO reports on, not who to |
| bw117 | both | Answers about sick days in general, where it should refuse |

On bw060 the scorer also reports "3 quotes" as missing. The answer does give it, in a table ("Quotes required", "3"). That's a gap in the key's spellings. It changes no result, because the Legal half is missing too, and we don't add wordings taken from answers.

## Old runs, scored again

Out of 120. Runs that stored no answer text can only be scored on documents, so their last column stays empty and their middle column is **not** a full score.

| Run | Score then | New key, documents only | New key, documents and facts |
| --- | --- | --- | --- |
| partial answers, base 1 | 115 | 117 | 116 |
| partial answers, base 2 | 113 | 115 | 114 |
| partial answers, branch 1 | 114 | 116 | 115 |
| partial answers, branch 2 | 113 | 115 | 114 |
| 1214, `high` 1 | 113 | 116 | no answer text |
| 1214, `high` 2 | 113 | 116 | no answer text |
| 1214, `low` 1 | 111 | 113 | no answer text |
| 1214, `low` 2 | 112 | 114 | no answer text |
| 1214, `none` 1 | 111 | 114 | no answer text |
| 1214, `none` 2 | 112 | 115 | no answer text |
| Inkling 2 Small, 1 (PR #437) | 115 | 118 | no answer text |
| Inkling 2 Small, 2 (PR #437) | 116 | 118 | no answer text |
| Inkling 2 Small, 3 (PR #437) | 113 | 115 | no answer text |

Every question that changed is in [`rescored.md`](../results/2026-12-29-answer-key/rescored.md). Locked runs from before 2026-12-28 weren't rescored. They have no answer text either, and ran on the older model id. No old result file was edited.

- `high` still leads on documents: 116 on average, against 113.5 for `low` and 114.5 for `none`. So the choice of `high` stands on what can be checked.
- DeepSeek and Inkling can't be ranked again on the full key, because neither kept its answers.

## What changed because of it

- The Evals page's full check, `/open` and the README state 114, and say the key changed.
- Runs from the Evals page are scored with the same key. Each run records the key that scored it, and the page never compares runs scored by different keys, so a run from before this change is never set beside one after it.
- Every live run now keeps each answer, so the next key change can rescore all of it.

## Reproduce

```bash
evals/results/2026-12-28-answer-model-1214/run-battery.sh <fresh state dir> <out dir> high:locked:run-1 high:locked:run-2
npx jiti evals/results/2026-12-29-answer-key/rescore.ts <run folder> [...]
git show b9a4d154:content/brightwell/questions.json > <old key file>
npx jiti evals/results/2026-12-29-answer-key/rescore.ts --key <old key file> evals/results/2026-12-29-answer-key/run-{1,2}
```
