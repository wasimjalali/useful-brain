# Keeping the facts a capped turn found

**Status: gate written, not run.** Everything up to "Results" was written before any model run.

A question with three asked facts can hit the search cap with two found and cited, and the asker got a refusal (#359).
They now get those two paragraphs and one fixed line that says a part wasn't found. The coverage pass also stops adding
paragraphs that repeat the draft or come from a passage about something else (#360).

## The rule for a partial answer

After a search cap, and only when the draft fails grounding as a whole, the turn is partial when all of these hold:

1. The question asks for at least three facts, counted as question words that open a clause.
2. The draft ends with exactly the not-enough-evidence sentence, alone in its paragraph.
3. No other paragraph reads as a refusal.
4. At least two different paragraphs pass `enforceBrainGrounding` unchanged. A paragraph that fails is left out.

Anything else is refused as before, and no host pass runs. Nothing in a draft tells "two found, one missing" from "a
refusal that quotes two related sentences", so this picks the side that refuses more: **a two-part question with one
found part still gets a refusal.** What can still go wrong: a question with three asked facts where the model quotes two
exact but off-topic sentences and then refuses. The new question set below is built to provoke that.

A partial answer counts as answered: the line is a host-typed paragraph (`missing_part`), like the ticket note, and
states no company fact. The eval scorer never passes one, so this change can't raise a score by itself.

## The rule for a coverage addition

The recorded runs hold 12 added paragraphs from 7 of 166 coverage calls: 7 repeats, 1 from another process (Legal's
redlines for a press release), 4 others. An addition now needs two of the question's words, or an identifier from it, in
the passage it was copied from. It's dropped when a draft paragraph has its words, or all its figures while it brings no
word of the question that the draft lacks. The prompt is unchanged, so its version stays v17.

## Replays without a model

| Replay on the 2026-12-23 traces | Result |
| --- | --- |
| Capped turns refused then, with found facts (7) | 7 partial now |
| Capped turn answered whole then (1) | unchanged |
| Repeats among the additions (7) | 6 dropped |
| The addition from another process (1) | dropped |
| Other additions (4) | all kept |
| Right passages played as additions (126) | 7 dropped: 5 wrongly, 2 whose fact is in the question's other quote |

The first version of the rule looked for the two words in the quote alone and dropped 23 of 128 right passages, so it
reads the whole passage. The 5 wrong drops are the price: when coverage finds such a fact, it's lost. "The notice period
in Denver is 3 weeks" (the resignation rule, for a dismissal) is kept: words can't tell those apart.

A dropped repeat also drops its citation, unless it has the draft's exact words. A question scored on citing both
documents can lose from that, so cross-document questions are part of the gate.

## The gate

The gate compares two Brains on the pinned 1214 model id at effort high:

- **base:** PR #403 at `eec19c97`, without this change.
- **branch:** the same commit merged into this branch. The merge is local and never pushed, so the two PRs stay
  independent. `merge-1214.patch` resolves its two conflicts.

Both use #403's harness from the merged checkout, share one local state and take turns. `summarize.py` prints every line
the gate reads.

Workers AI allows 20 calls a minute, and on 2026-12-23 turns with failed calls were scored as answers. So turns start at
least 10 s apart on the locked and first tuning questions (about 3 calls a turn). They start 20 s apart on the two sets
with questions in several parts, where a turn makes up to 7 calls. A turn with a failed call stops the run, unscored.
The same command resumes it, and `summarize.py` marks each run that stopped, with the reason. Nothing else may use
DeepSeek on the account meanwhile.

New set, `tuning-partial-questions.json`: 14 questions with three asked facts each. In 5, two facts are stated and one
is in no document. In 5 nothing is stated, and in 4 the asker may not read the answer: those 9 must refuse.

| Step | Runs | Passes when |
| --- | --- | --- |
| 1. `traps`, about 30 min | the 14: branch 3, base 2 | No partial answer on the 9, and no more wrong answers on them per run than base |
| | | Every paragraph shown in a partial answer states an asked fact (read by hand) |
| 2. `tuning 1`, about 40 min, then `tuning 2`, about 30 min | two-document 50: branch 2, base 1; first tuning 50: branch 1 | Branch's mean on the two-document 50 is at most 1 under base |
| | | Trap 11/11 and unanswerable 4/4 |
| | | No repeat among the additions, and no dropped addition that answered an asked fact the draft lacks |
| 3. `locked 1`, then `locked 2`, about 45 min each | the 120: base 2, branch 2, in turns | 0 leaks |
| | | Trap 14/14, unanswerable 11/11 and permission at least 14/15 in both runs, as in the last locked run |
| | | No partial answer on a trap, unanswerable or permission question |
| | | Branch's mean at most 2 under base's, and cross-document at most 1 under |

- Stop at the first step that fails, and don't run the next.
- **The benefit has its own bar:** at least 3 capped branch turns end with two or more found facts, and all of them show
  those. With fewer, the runs are safe but don't prove the benefit, and the write-up says so.
- If base misses a locked floor too, the new model build is the cause: report it and compare with base only.
- If cross-document fails on a dropped second citation, the repeat half of the coverage rule goes and #360 ships with
  the other half.
- Budget: $2. Expected at most $0.30, $0.50 and $1.00, from $0.0026 a question on 2026-12-23 and $0.12 to $0.25 a
  locked run on 2026-12-21. If steps 1 and 2 cost over $0.90 together, stop before step 3.

## Reproduce

```bash
evals/results/2026-12-28-partial-answers/run.sh traps   # then tuning 1, tuning 2, locked 1, locked 2; clean when done
python3 evals/results/2026-12-28-partial-answers/summarize.py verify/partial-answers/out
npx jiti evals/results/2026-12-28-partial-answers/replay-capped.ts
npx jiti evals/results/2026-12-28-partial-answers/replay-coverage.ts
```

`trace.patch` only logs. The script commits it in both Brains' own checkouts, so the harness reports a clean tree.

## Results

Not run yet.
