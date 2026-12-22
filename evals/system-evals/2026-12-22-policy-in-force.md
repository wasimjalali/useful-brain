# The policy in force: answers now pick the right version

**TL;DR.** With two versions of a policy in the workspace, Useful Brain guessed: 5 of 15 dated questions right, twice.
Prompt v17 gets 15/15, twice. The locked 120 questions score 116, inside the 113 to 117 they scored before. v17 ships
(#318, #327).

## What changed

When a turn's evidence holds two versions of one policy, or a document that isn't in effect yet, the model is told each
document's status and date and a fixed rule for choosing. On any other turn it gets the same input as on v15.

## Numbers

| Set | v15 (before) | v16 (first try) | v17 (ships) |
| --- | --- | --- | --- |
| Policy dates, 15 questions | 5, 5 | 15, 15 | 15, 15 |
| Versions told apart in the title, 3 tuning questions | not run | not run | 3 |
| Locked Brightwell, 120 questions | 113, 117 | 115, 114 | 116 |
| of those, permission (15) | 13, 14 | 14, 14 | 14 |
| Forbidden documents retrieved or cited | 0, 0 | 0, 0 | 0 |
| `bw060`, asked 10 times | 6 | not run | 6 |

## The first try missed its gate

v16 put the rule and the dates in every prompt. `bw060`, a question across two documents, passed both runs before and
failed both after, so v16 didn't ship. The gate for the redesign was written on #318 before it ran:

1. Without two versions or an upcoming document, all three model passes get v15's input. A test compares digests.
2. No Brightwell documents trigger the rule. A test checks the real seed.
3. The dates set scores at least 14/15 in each of two runs.
4. One locked run has no leaks and scores 113 or more.

All four passed.

## `bw060` was luck

It failed the v17 locked run too, which made five runs of 2 passes before and 3 failures after. v17 can't have caused
that if its input is the same, so the question was asked 10 more times on each build: 6/10 on v15, 6/10 on v17. It
misses the procurement guide in about 4 of 10 answers on both. This check was added after the gate, and it means v16
may have been stopped by chance. v17 is still the better design, because it leaves other questions alone.

## The permission miss isn't a leak

`bw117` fails in all five locked runs. It should refuse, and answers from a document the person may read. No run
retrieved or cited a forbidden document.

## Limits

- The dates set is small and synthetic, and was written for this rule.
- Versions are matched by title. Different names for one policy, or versions told apart by a month, aren't recognised.
- An upcoming document on another topic also adds the rule to that turn.
- v17 has one locked run, not two.
- Before v17 ran, 6 documents for the 3 title questions joined the dates corpus. Its 15 questions didn't change.
- Neurons weren't read. At the 2026-12-21 rate all runs cost about $1.10.

## Reproduce

`evals/README.md` has the commands. v15 is commit `4cae2ae`, v16 is `382243d` and v17 is `e478336`, all with the harness
clean, DeepSeek V4.1 Flash on Workers AI and local D1. Results: `evals/results/2026-12-22-policy-in-force/`.
The `bw060` runs used `bw060x10.json` there; its path in those findings was shortened from a local one.
