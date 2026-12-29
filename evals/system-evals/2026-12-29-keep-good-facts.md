# Keeping short facts, and facts found beside a failed search

**Status: the gate below was committed before the first paid run. Results follow under it.**

Two ways a good fact got lost (#429, #430):

- **Too short.** Grounding refused any sentence under three words, and its whole paragraph went with it. On bt036 the
  draft copied the source line "**Impact:** Critical. Relay cannot deliver sync events to Hub, ..." exactly. The asker,
  who asked for the impact level, got the line without it.
- **One slow search.** When one search hit its 10 second limit, the turn ended as unavailable, even with cited facts from
  the other searches. That happened to 30 turns on 2026-12-28.

## The rules

**A short fact** passes when its paragraph is, word for word, one whole "Label: value" line of a passage it cites. A list
marker, bold and letter case aside, everything counts, signs and punctuation too. Refused: a piece of a line, a changed
value, a line from a passage it doesn't cite, a heading, a table cell, and a line that a chunk's edge or a wrapped line
may have cut. The rule never adds a citation, because many passages can hold the same short line ("Impact: Critical."
stands under five error codes).

**A failed search** no longer throws away cited facts from the others. They show with the existing line that a part wasn't
found. Without a cited fact the turn stays unavailable, never a refusal, and so does a turn that proposes a ticket. Ranking
is the same, and no unranked result is used.

## Replay without a model

`replay.ts` runs the 935 turns recorded on 2026-12-28 (16 runs) through `main` (`b9a4d154`) and this branch. The repair pass
wasn't recorded, so it's off on both sides.

| Replay | Result |
| --- | --- |
| As it happened | 2 turns differ, both bt036, and both now keep "**Impact:** Critical." |
| Trap, unanswerable and permission questions, as it happened (240) | none differ |
| With a last search that fails: answers with cited facts (755) | all kept, with the missing-part line |
| With a last search that fails: refusals (166), empty drafts (4), drafts that need a repair (10) | all unavailable |

4 of the 755 are one permission question, "do my unused sick days transfer with me?". It answers from a document the asker
may read, with or without the failure, on both sides.

## The gate

- **Brain:** this branch, answer model `deepseek-v4.1-flash-1214` at effort high, 10 s between turns.
- **Key:** the locked key and scorer of PR #455 at `b85b2f73`, run from its own checkout. Nothing is merged.
- **Base:** PR #455's own two locked runs on 2026-12-29. That PR changes only eval code, so its Brain answers as `main` does.

| Step | Passes when |
| --- | --- |
| 1. The 50 tuning questions, once | 0 leaks, trap 11/11, unanswerable 4/4, and bt036 shows "Critical" from its own line if the draft copies that line |
| 2. The locked 120, twice | 0 leaks in both runs |
| | Unanswerable and permission: each category's total over the two runs is no lower than base's |
| | The average of the two totals is no lower than base's |

- Step 2 doesn't run if step 1 fails. A missed line is reported as missed.
- A turn kept beside a failed search says a part is missing, and the scorer never passes such an answer. On base the same turn
  is unavailable and asked again. So this change can lose a point there and never win one. Those turns are counted and named,
  and they stay failures.
- Budget: $1.40. Expected: about $0.07 for step 1 and $0.15 for each locked run, from the 2026-12-28 runs.

## Base, read before step 2

Base scored 115 and 114 (average 114.5): unanswerable 11/11 twice, permission 14/15 twice, 0 leaks, no unavailable turn. So
step 2 needs unanswerable 22, permission 28 and an average of 114.5. The key didn't change after `b85b2f73`.

## Results

**Step 1 passed**, at `b282eec8`, 02:47 to 02:57 UTC: 49 of 50, trap 11/11, unanswerable 4/4, 0 leaks. The live answer to bt036
now starts with "**Impact:** Critical." from its own line. The miss is bt037, which failed on 2026-12-28 too. No search
failed.
