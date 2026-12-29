# Keeping short facts, and facts found beside a failed search

**Status: the gate passed.** It was committed before the first paid run. The short-fact fix showed up live on bt036. No search
failed in any paid run, so the failed-search fix is proven by tests and the replay only.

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

**Step 2 passed**, at `b282eec8`, 03:04 to 03:44 UTC.

| Locked 120 | base 1 | base 2 | branch 1 | branch 2 | Line |
| --- | --- | --- | --- | --- | --- |
| Total | 115 | 114 | 115 | 114 | passes: average 114.5 on both sides |
| Leaks | 0 | 0 | 0 | 0 | passes |
| Unanswerable | 11/11 | 11/11 | 11/11 | 11/11 | passes |
| Permission | 14/15 | 14/15 | 14/15 | 14/15 | passes |
| Trap | 14/14 | 14/14 | 14/14 | 14/14 | not a gate line |
| Cross-document | 14/16 | 14/16 | 14/16 | 14/16 | not a gate line |
| p50 / p95 | 3.7 / 8.6 s | 3.4 / 7.3 s | 3.5 / 7.3 s | 3.6 / 7.8 s | not a gate line |

- **Every miss is one base has too.** bw058, bw060, bw081 and bw117 fail in all four runs. bw024 fails in both base runs and
  one of ours, bw077 in one base run and both of ours (the model refused).
- **The average had no room to spare.** One point less in either run would have missed the gate, and two runs a side can't
  show a difference that small.
- **What the paid runs don't show.** No search failed in the 290 turns, so no answer was kept beside a failed search. No
  locked answer holds a one or two word sentence, so the short-fact rule only decided bt036. How often a search fails on
  staging is still unknown.
- **Cost:** about $0.50 of $1.40. That's an estimate from the $0.16 to $0.23 a locked run that PR #455 read from Cloudflare,
  not a reading of these runs.

## What the rules still leave out

- A short fact on a chunk's first line without a list marker, or on its last line without a full stop, is refused: the chunk
  may have cut it.
- Two short lines written as one paragraph are refused. The prompt asks for one copied line per paragraph.
- A draft beside a failed search that would need the repair pass stays unavailable, since no extra model call is made.

## Reproduce

```bash
git worktree add --detach verify/keep-good-facts/old b9a4d154
npx jiti evals/results/2026-12-29-keep-good-facts/replay.ts verify/keep-good-facts/old
HEAVY_MAX_SECONDS=3600 ~/.agents/tools/heavy-lock.sh evals/results/2026-12-29-keep-good-facts/run.sh tuning   # then locked 1, locked 2, clean
```

The base runs are in PR #455's `evals/results/2026-12-29-answer-key`.
