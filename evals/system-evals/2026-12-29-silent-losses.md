# Half answers: the parts that go missing without a word (#442)

**11 of 60 turns on new questions lost a part in silence, over our limit of 5, and we built no fix.** All 11 are one case: a figure the
reader has to work out from two others, which the answer shows without giving the result. On the other three shapes it was 0 of 45, and 2 of
246 on the older questions. The app's code doesn't change, and the published score stays 115 of 120.

## The question

#442 says an answer to a question with several parts sometimes leaves one out and doesn't say so. Its planned fix was to tell the coverage
pass (a second model call that looks for missed parts) which sentences of the draft had been dropped for not being exact quotes. How often does
it still happen on `main`, and would that fix help?

**A silent loss:** an asked part is neither answered nor said to be missing, and the answer isn't a refusal. An answer that shows the
two figures a result comes from, without the result, counts.

**The rule:** 5 or fewer of 60, stop. 6 or more, build a fix. The two agents on this work agreed it in their build thread before the new
questions ran. It wasn't written on GitHub. It replaced the definition on #442, which had up to 10 new questions, 3 runs before and 3 after a fix,
2 locked runs, and a gate on more complete answers.

## What ran

`main` at `9df83be0` with trace logging, DeepSeek V4.1 Flash 1214 at effort `high`, prompt v18, on 2026-12-29. Each set ran 3 times.

| Set | Questions | Turns |
| --- | --- | --- |
| Two documents, whole answers, partial answers | 50, 18 and 14 | 246 |
| New: `tuning-silent-loss-questions.json` | 20 | 60 |

The new set has 5 questions in each of the four shapes below. They were written from the documents and compared by script with the locked 120, so none repeats one.

The 306 turns cost about $0.77, estimated at $0.25 per 100 turns. The usage meter wasn't read. One more run, on the first tuning set, stopped at its first question because a search failed. It isn't
scored.

## Results

| New questions | Silent losses | Said a part wasn't found | Turns |
| --- | --- | --- | --- |
| A fact in a list's lead-in plus one of its items | 0 | 0 | 15 |
| Which policy applies, plus a fact from it | 0 | 2 | 15 |
| A figure worked out from two quoted ones | **11** | 4 | 15 |
| One part no document answers | 0 | 15 | 15 |

Every answer to the new questions was read by hand. The key gives the same 11.

- **The 11:** bs012, bs013 and bs015 in all 3 runs, bs011 in 2. For bs012, how many minutes until a page reaches the engineering
  manager, the answer quotes "after 10 minutes" and "within a further 10 minutes", and never says 20.
- **bs014 has the same gap in all 3 runs, and bs011 in 1,** but there the model said a part wasn't found.
- **The older questions: 2 silent losses in 246 turns.** 204 of those have something to answer; the other 42 must be refused, and were.
  - bh003, run 1: search returned passages that name the Data Subject Request Process and its 30 days (Privacy Policy, Support SLA Policy), but not
    the sentence that sends data complaints there. The draft gave another process and its deadline. A search had been blocked by the cap, so the
    coverage pass didn't run.
  - bh002, run 2: search never returned the passage that names the process. The coverage pass ran and reported nothing missing.
- **Three more fails there are complete answers.** b2037 (runs 1 and 2) and bh006 (run 1) take a part from another document that states it, which their key
  doesn't accept.

## Why the planned fix wasn't built

**It would have changed none of the 13.** No sentence was dropped in any of them: the drafts never held the missing part, so there was
nothing to tell the coverage pass. Joined lead-ins, the case the fix was meant for, lost nothing in these runs: when a draft joined one to its item
(bh006 run 2, bs003 run 3), quote salvage kept both facts.

**Where the checks did drop an asked part, the coverage pass put it back without being told.** That happened in two other turns: the 14 days in bs001
run 2 and the $260 hotel cap in bp003 run 1, both in tables the checks refused.

## Where we left our own rule

11 is over 5, so by the rule we'd have built a fix. We decided not to, after seeing the result. With no fix there was nothing to measure
after, so the "after" and locked runs in #442's definition didn't happen either. The reasons:

- All 11 are one thing, a sum the answer doesn't do. The reader wants "20 minutes". A line saying a part wasn't found, under the two figures
  it comes from, isn't that.
- That line could also start to show on complete answers.
- The useful fix lets an answer do a sum, which changes what counts as grounded. That's the owner's decision.

## Options, not built

1. **Sums from cited figures.** The answer may state a simple result when it cites both figures, and the host checks the sum. It gives the
   reader what they asked for, but every sentence today has to be an exact quote, so the grounding contract changes.
2. **Say the figure wasn't found.** Two steps:
   - The host shows the missing-part line when the coverage pass lists an open part. Over the 264 recorded turns with something to answer, that
     adds the line once, on bs011 run 1, rightly, and never wrongly. So it reaches 1 of the 11.
   - The coverage prompt says that a total no passage states is an open part, even with its figures shown. Its effect is unknown until a paid run.

   Proposed gate: the same 12 runs after the change, then 2 locked runs, for about $1.40. At most 5 silent losses of 60, no new missing-part line on
   a complete answer, every must-refuse question refused, locked score at least 113, 0 leaks.

## What it doesn't show

- The new questions aim at known weak spots. 11 of 60 isn't how often real questions lose a part.
- The 5 worked-out questions are additions and one multiplication. Other sums weren't tried.
- Of the 2 older losses, bh002 comes from search and bh003 from search and the draft. Nothing here changes either.
- One model wrote the questions, read the answers and wrote this.
- `main` has moved since `9df83be0`. These numbers are for that commit.
- In bs010 run 2 the missing-part line stands under an answer that shows both parts. The rule it quotes is for leavers, and the question is about a contractor.

## Reproduce

```bash
D=evals/results/2026-12-29-whole-answers; W=verify/whole-answers
git worktree add --detach $W/brain-base3 9df83be0
git -C $W/brain-base3 apply --index "$PWD/$D/trace-combined.patch"
git -C $W/brain-base3 commit -m "test: log drafts and replies" -m "Verified: nothing, a local throwaway commit"
$D/run.sh $W/brain-base3 base3 whole:1 two:1 partial:1       # then :2 and :3
# HARNESS holds the new questions: a checkout of main once #535 is merged, or of `git fetch origin pull/535/head`
HARNESS=<that checkout> $D/run.sh $W/brain-base3 base3 silent:1 silent:2 silent:3
python3 evals/results/2026-12-29-silent-losses/count.py      # counts.txt, from the stored runs, no model
```
