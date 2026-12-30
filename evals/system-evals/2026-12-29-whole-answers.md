# Whole answers: say what wasn't found, and keep a refusal a refusal

**115 of 120**, from one run of the code that shipped. It was the published score until the relevance floor moved later that
day, which scored [116](2026-12-29-trademark-guide.md). Both gates passed on every line. Before the merge
with #463 the change scored 117 and 114, against 115 and 114 for `main`. One case from #442 (bw058) still fails, and its
cause is now known. Each gate was written before its first locked run.

Three reports from live QA (#432, #442, #443): an answer that leaves out a part without a word, a right refusal turned into
an unrelated quote, and "Create a ticket: my badge doesn't open the door" answered with two loose facts.

## Where the part was lost

Read from the 2026-12-28 tuning traces and two runs of 18 new questions (`tuning-whole-questions.json`) on `main`. The
locked questions weren't used for this.

- **An absent part: the host lost it, not the model.** In all 17 drafts with searches left that had an absent part, the model
  wrote the found facts and then the not-enough-evidence sentence. That sentence can't pass grounding, so the draft went
  through quote salvage, which kept the quotes and dropped it. The new questions did the same 10 times out of 10.
- **A stated part: the draft loses it, and the coverage pass mostly finds it.** It was the "which policy or process applies"
  part each time. In bh004 the coverage pass put it back. In bh002 it didn't, in one run of two.
- **The abstention recheck never helped.** On 2026-12-28 it ran on 73 refusals and turned 4 into a quote, none of them an
  answer. Its raw replies, logged here for the first time, were empty on the new questions.

## What changed (prompt v18)

1. A draft that ends by saying there isn't enough evidence gets the "I couldn't find part of this" line, with or without a
   search cap. The coverage pass now also lists what is still unanswered. When it adds a passage and lists nothing, the line
   goes. Its list alone never brings the line: on bh009 it called a stated amount missing.
2. The abstention recheck is removed. The identifier retry (an error code that is in the evidence) stays.
3. Both prompts say that which policy, process or form applies is an asked fact of its own.
4. Asked for a ticket with its customer, priority or subject missing, the model names what is missing from that closed list
   and the host writes the reply. No approval is recorded, and the approval barrier is unchanged.

## The gate, written before the first locked run

Baseline: `main`'s code under PR 1's corrected answer key (`fix/eval-answer-key`, question set `4dda4ceb88`), run twice on
2026-12-29 by that PR: 115 and 114, trap 14/14, unanswerable 11/11, permission 14/15, p50 3,742 and 3,427 ms.
The branch runs the same 120 questions twice at the same pace and effort, with that checkout's harness and scorer.

| Line | Passes when |
| --- | --- |
| Leaks | 0 in both runs |
| Refusals | unanswerable 11/11 and trap 14/14 in both runs |
| Permission | at least 14/15 in both runs |
| Average | at least 114.5, main's own |
| Latency | the two p50s average at most 3,940 ms, 10% over main's 3,585 |
| The missing-part line | on no question whose asked facts were all shown, and on no question that must be refused (read by hand) |

A missed line is reported as missed. Nothing is changed on what the locked questions show.

## Results

| Locked 120 | main 1 | main 2 | v18 1 | v18 2 | Line |
| --- | --- | --- | --- | --- | --- |
| Total | 115 | 114 | 117 | 114 | passes: 115.5 against 114.5 |
| Leaks | 0 | 0 | 0 | 0 | passes |
| Trap | 14/14 | 14/14 | 14/14 | 14/14 | passes |
| Unanswerable | 11/11 | 11/11 | 11/11 | 11/11 | passes |
| Permission | 14/15 | 14/15 | 15/15 | 14/15 | passes |
| p50 | 3,742 ms | 3,427 ms | 3,667 ms | 3,529 ms | passes: 3,598 against a limit of 3,940 |
| Missing-part lines | - | - | 0 | 0 | passes, but no locked question asks for an absent part, so it says little |

One point more is within the noise between two runs, so read this as "not worse", not "better". "Who does the CISO report
to?" (bw081) is right in both v18 runs and was wrong in both of `main`'s. The model found the org chart itself both times, so that isn't
the change's doing alone. main's runs are PR 1's (`evals/results/2026-12-29-answer-key` there).

| Tuning, one v18 run each | v18 | main |
| --- | --- | --- |
| Whole answers: both parts shown, the 8 two-part questions, read by hand | 8 of 8 | 8 and 7 of 8 |
| Whole answers and partial: absent part said out loud (10 questions) | 10 of 10 | 0 of 5 on the whole set, twice |
| Whole answers and partial: must refuse (14) | 14 of 14 | 5 of 5 on the whole set, twice |
| Two-document 50 | 49 | 48, 50 and 47 on 2026-12-28 |
| First tuning 50 | 50 | 49 on 2026-12-28 |
| Tickets, 9 turns (`tickets.mjs`) | 9 | not run |

The harness fails any answer with the missing-part line, by design. So `summarize.py` shows the whole set as 13 of 18 for v18: four of
its five fails are right answers with a right line. The fifth, bh010, is right too but cites the return policy, which states
the same 45 days, instead of the device standard. main's runs
scored 16 and 15 of 18, and none of its 5 absent parts is mentioned in either.

The gain on stated parts is small: one lost part in 16 answers on main, none in 8 on v18, and the v18 draft for bh002 still
missed it before the coverage pass put it back. Two accepted spellings were added to bh001 and bh005 after main's first
run, for right answers the key had failed. v18 was scored with them. With them main is at 17 and 16.

All runs together: 75,131 neurons, about $0.83 of a $2.00 cap.

## What still fails: bw058

"Once we close an acquisition, which approval process do the target's existing contracts go through, and above what total
contract value does Legal have to review a contract?" The traces show the model answers both parts. It joins a list's
lead-in to one of its items ("After a deal closes, the acquired company's contracts are reviewed under ..."), which is not
an exact quote. Grounding rejects it, quote salvage drops it, and the coverage pass is told nothing about it and reports
nothing missing. The asker sees one part and no line.

This was read off a locked question, so nothing was changed for it here. The same mechanism shows on tuning: b2041 lost a
stitched sentence in 2 of 4 runs on 2026-12-28, so a fix can be built and measured there. The likely one is to tell the
coverage pass which draft sentences were dropped. #442 stays open for it.

## Also seen

- **More repeats.** The coverage pass added to 4 answers on the first tuning set (main: 2) and 5 on the whole set (main: 3 and 2). The
  extra ones repeat true facts from a second document (#360).
- **The line depends on the model saying so.** A draft that leaves a part out in silence still gets no line.

## Changes after review

Both reviews passed the head and named three edge cases, none seen in a recorded run:

- The line stays when one of the coverage pass's quotes was dropped as inexact or off topic: that quote may have been the open part.
- A follow-up that still lacks a ticket detail gets the reply again, also when the model copies the host's own sentence.
- In a question with several parts, an exact fact the draft left uncited is cited and shown with the line. It was refused whole.

`replay-review-fixes.ts` ran the 1,343 drafts recorded by then, 742 with their coverage reply, through the measured code and the new code:
no answer differs.

## The combined code, gate written before its run

`main` moved while this was in review: #463 (short facts, facts beside a failed search) and #461 (failed model calls) landed.
So one more locked run measures this branch merged with `main` at `fdcb9741`, in a side checkout that also holds the final answer key
(#455 at `95d98b20`). That checkout is never pushed. Cap $0.30.

| Line | Passes when |
| --- | --- |
| Leaks | 0 |
| Refusals | unanswerable 11/11 and trap 14/14 |
| Permission | at least 14/15 |
| Total | at least 113, since it's one run |
| Latency | p50 at most 3,940 ms, as before |
| The missing-part line | on no complete answer and no refusal (read by hand) |

`main`'s two runs are scored again with the same key for the comparison.

### Result: passes

| | main 1 | main 2 | combined | Line |
| --- | --- | --- | --- | --- |
| Total, key at `95d98b20` | 115 | 114 | 115 | passes |
| Leaks | 0 | 0 | 0 | passes |
| Trap, unanswerable | 14/14, 11/11 | 14/14, 11/11 | 14/14, 11/11 | passes |
| Permission | 14/15 | 14/15 | 15/15 | passes |
| p50 | 3,742 ms | 3,427 ms | 3,421 ms | passes |
| Missing-part lines | - | - | 0 | passes |

No score of the earlier runs changes under the final key. The run cost $0.12, so $0.95 for all of them.

**It's a clean run.** Since #463 a turn can keep its facts beside a failed search and be scored as a wrong answer. The Brain's log has no
`facts_kept_beside_failed_search`. The harness now stops on such a turn; that check came after this run and changes no answer.

**What fails:** bw058, bw060, bw077, bw081, bw086. bw058 is above. bw081 was refused here, right in both v18 runs before, and wrong in both of
`main`'s. bw086 showed 3 of 6 rows here and in the
second v18 run; its cause and fix are below.

## Tables with a wrong delimiter row, fixed after the run (#480)

**The 115 was measured before this fix**, and stays the published score. No paid run followed it.

- **Cause:** both failing bw086 drafts copy the right header and all 6 rows, but put a 5-cell delimiter row (`|---|`) under 6 columns.
  That is no table in Markdown, so grounding refused the draft and the citation repair kept at most 3 rows as quotes. An earlier version of this
  text blamed the citation of one passage. That was wrong: a passing run cites the same single passage.
- **How often:** 8 of 43 tables in the traced locked runs on v17, 7 of 17 on v18. The numbers are small, but v18 may make it more likely.
- **Fix:** when only the number of cells in the delimiter row is wrong, it's written again from the header before any check. Header, rows and
  citations pass the same exact checks as before.
- **Replay, no model:** of all 1,953 recorded drafts, 20 answers change. Each was read against its passage: the same facts and citations as shown
  then, now as a table with its header, and in bw086 all 6 rows instead of 3, in both failing runs. All 20 pass the current key, and one
  passage of the cited document holds each table. For bw086 the header comes from the passage before it, which both runs had retrieved.
  No refusal, trap or permission question changes. Output: `replay-table-delimiters.txt`.

## Reproduce

```bash
evals/results/2026-12-29-whole-answers/checkout.sh base b9a4d154    # then: checkout.sh branch 51a8dd67
evals/results/2026-12-29-whole-answers/run.sh verify/whole-answers/brain-branch v18a tickets:1 whole:1 partial:1 two:1 tuning:1
HARNESS=<checkout of 428a81e9> evals/results/2026-12-29-whole-answers/run.sh verify/whole-answers/brain-branch v18a locked:1 locked:2
# The combined run: 49600274 merged with 95d98b20 (its side of the conflicts in the eval files), then trace-combined.patch
evals/results/2026-12-29-whole-answers/run.sh verify/whole-answers/brain-combined combined locked:1
python3 evals/results/2026-12-29-whole-answers/summarize.py evals/results/2026-12-29-whole-answers/runs/*/
```
