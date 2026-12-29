# Citations on a table's header row, and short facts from the follow-up passes

**Gate passed, free replay, no model call.** Of 1,953 recorded drafts, 9 answers change. All 9 are the same question (bw058), and
each gains the part it was missing. The published score stays 115 of 120: no paid run followed this change.

## The question

- **Tables (#481):** a citation label after a header row (`| Region | Days | State | [1]`) was counted as a fourth column, so a right
  delimiter row was rewritten with 4 cells and grounding refused the table. Does counting without the label change any recorded table?
- **Short facts (#472):** the coverage and repair passes refused a quote with a sentence of one or two words ("Impact: Critical.").
  They now also take one that is a whole "Label: value" line of the passage it cites. What does that let in?

## The gate, from the task before the replay

No answer loses a paragraph or becomes a refusal, and every newly accepted quote is a whole fact line of its own passage, each one read.

## Results (2026-12-29, against `main` at `e71f42d2`)

| Line | Result |
| --- | --- |
| Answers that lose a paragraph or become a refusal | 0 of 1,953 |
| Answers that change | 9, all bw058, each with one more paragraph |
| Quotes accepted before and refused now | 0 of 124, in 1,111 recorded coverage and repair replies |
| Quotes accepted only now | 11, 2 different ones |

The two quotes, both read against the document:

- bw058, 9 times: "4. **Contracts and vendors:** the acquired company's contracts are reviewed under the Contract Review and Approval
  process, ...". The "4." of the list was the short sentence that got it refused. It names the process the question asks for.
- The Relay handshake error, twice: "- **Impact:** Critical. Relay cannot deliver sync events to Hub, ...". The answers don't change,
  because this replay's drafts already state it.

## What it doesn't show

- No recorded table has a citation on its header row, so the replay only shows that no other table changes. Unit tests cover the fix.
- bw058 is one of the locked questions. Nothing was tuned on it, and a new run is needed before its pass counts in the score.
- A trace names a passage's document and section only. The answer replay joins a section's chunks, so `accepted-quotes.ts` also checks each new
  quote against the real chunks: one chunk of the cited section holds each as a whole line.

## Reproduce

```bash
git worktree add --detach verify/before e71f42d2
npx jiti evals/results/2026-12-29-whole-answers/replay-review-fixes.ts verify/before    # replay.txt
npx jiti evals/results/2026-12-29-table-headers/accepted-quotes.ts verify/before        # accepted-quotes.txt
```
