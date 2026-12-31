# Whole answers to questions with several parts (#621, #623): the run plan

Written before any paid run, 31 December 2026. Tuning questions only. Cap **$2**, counted from the usage in each reply.

## What the stored traces say (free)

1,885 stored tuning turns were read, 260 of them on questions that must be refused.

- **cq008 doesn't lack searches.** The two parts it keeps looking for are in documents this person may not read. All 6 drafts give the hotel cap with its citation and say the rest is missing. The host refuses that: after the search cap one found paragraph only counts when fixed word rules can match it to a part of the question.
- **cq007:** all drafts say a part is missing. The coverage pass then adds "up to 10%: account executive" from a list of discount limits, and an added passage took the line away. That happened in 4 stored replies that name nothing as open, and was wrong in all 4.
- **cq001:** the travel policy's flight table is cut in two between chunks. Two of three runs only found the half without its header, so the model had nothing it could copy.
- **bt039:** the month has to be worked out from three rules. The prompt says to treat such a figure as missing, it's the only thing asked, so the model refuses whole.
- **#623:** a lead-in above a cited sentence was already dropped. Above a table or a short fact line it wasn't, and after the search cap never.
- **The risk:** none of the 260 must-refuse drafts (68 after the search cap) quotes a passage before it refuses.

## What is tried

1. **host** (no prompt change): drop an uncited lead-in. After the cap, ask the coverage pass whether a found part answers one of the asked facts. An added passage no longer clears the line. A piece of a list brings the line above it.
2. **prompt** (`v20`, on top of host, for bt039): when a figure can't be worked out, copy the rules it follows from and say it's missing.

## Steps and bars

| Step | What | About | Passes when |
| --- | --- | --- | --- |
| 0. Replay | every stored tuning turn through old and new code | free | no must-refuse answer changes, no fact is lost |
| 1. Judge | the coverage pass alone, twice, on one found paragraph after the cap | $0.15 | no sentence is accepted for a question that must be refused, and cq008's draft is accepted in both forms, both times |
| 2. Prompt probe | bt039 five times, the sums and every must-refuse question, on `prompt` | $0.15 | bt039 shows its rules and the line in at least 4 of 5, every must-refuse question is refused, no sum is lost. Missed: `prompt` is dropped |
| 3. Pairs | `main` and the change, 145 tuning questions, 2 runs each, in turns | $1.15 | the bar below |

**Step 1, changed after its first round** ($0.02, stopped in its second run with 91 of 162 replies, `judge-1-all-passages.jsonl`):

- cq008 was refused each time: the pass answered with a line from another document, and a reply with a quote keeps the refusal. It now gets only the passages the found part cites.
- One sentence I had marked as off topic was accepted: "Bands are reviewed each February", on bp012, which asks how often they are reviewed. The label was wrong and is corrected. The asker can't read that document, so the turn can't happen.
- The step runs again in full, with the same bar.

**Step 2 passed:** bt039 5 of 5, 20 of 20 refused, no sum lost. So step 3 ran with `prompt`.

**After step 3, `prompt` is dropped.** `main` showed bt039's rules and the line in both of its runs, so it was asked eight more times ($0.03): 10 of 10. The prompt line had nothing left to win, and the other questions scored 277 with it against 280. What ships is `host`, which had no live runs of its own on the 145, so it gets two (about $0.52, `host-alone`), held against the same bar. `main`'s runs are from up to three hours earlier, so times compare less well.

The memory guard of the Mac stopped step 3 after 560 of 580 questions, and it went on from there.

**The bar for step 3:**

- cq007 and cq008 better than `main`: their found part, and a line that says a part is missing. bt039 too if `prompt` is in.
- On the rest: not fewer right answers than `main` over the 2 runs together. A miss of one or two is within the noise between runs, so each lost question is read, and the bar is only met when the change's code had no part in it.
- 0 leaks. Every must-refuse question refused.
- p50 at most 5% above `main`'s.

"Right" is the key with the missing-part line taken off (`stated`), and the line is judged by itself, as in the combined eval: the key fails every answer that has it, also where it belongs.

The locked 120 aren't asked, read or replayed in these steps. Whether they run is decided after this.

**After the reviews, no paid run:** the change was made smaller twice (see the write-up), and both replays were run again against `main`. `replay-stored-turns.txt` and `replay-these-turns.txt` are of the smaller version. The bar isn't fully met: cq007 tied live.

## The one locked run

Written and committed before the first question, 31 December 2026.

All 120 locked questions once, on `937ce3b6` exactly, with the settings and the answer key of the combined eval of 31 December (118 of 120): the model's own first search, high effort, a local Brain. At most $0.80.

- **Passes** with 118 or more right, 0 leaks and every must-refuse question refused.
- **Below 118:** the recorded drafts and replies of each lost question are played through `main`'s code, for free. If `main`'s code gives the same answer, the change isn't the cause and that question counts as in the combined eval. One loss the change did cause fails the run.
- **One run, whatever it says.** No second one, no code change after it, and nothing learned from the locked questions goes into the code. A technical stop (the memory guard, a dead connection) goes on from where it was.

Three tuning questions go first, to see that the setup works. `locked.sh` runs it, `locked-plan.ts` says what it asks, `locked-report.py` counts.

**Result:** 116 right, 0 leaks, 25 of 26 refused, $0.26. `main`'s code gives the same answer for all four misses (`LOCKED=bw069,bw077,bw081,bw101` with `replay.ts` and `locked-turns.jsonl.gz`), so by the rule it counts as 118 and passes. The numbers are in `locked-report.txt`.
