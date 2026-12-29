# Whole answers: say what wasn't found, and keep a refusal a refusal

**Status: gate written, locked runs not started.**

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
