# 0024: An answer may state a figure no document states, when code works it out

Date: 2026-12-30. Status: accepted. Wasim said yes on 2026-12-29 (#442) and to this content on 2026-12-30 (#555). Changes the answer contract: until now every sentence with a company fact was an exact quote.

## Context

11 of 60 turns on new questions lost a part in silence, and all 11 were a sum ([write-up](../../evals/system-evals/2026-12-29-silent-losses.md)). Asked how many minutes until a page reaches the engineering manager, the answer quoted "after 10 minutes" and "within a further 10 minutes" and never said 20.

## Decision

- **The model points, the host calculates.** The draft may hold one line: `CALC: 10 minutes [2] + 10 minutes [2]`. It has two figures, each with its label, and `+`, `-` or `x`. A line with a result, or anything else in it, is dropped. The reader never sees the line.
- **The host writes the sentence:** "Worked out from the figures above: 10 minutes + 10 minutes = 20 minutes." It cites both passages, stands under the quoted paragraphs and has its own type, `worked_out`. The model can't make one: a type it writes is ignored, and its sentence stands in no passage.
- **Only add, subtract and multiply,** in exact decimals. No percentages, averages, dates, ranges or mixed units. Business, calendar, working and plain days are four units.
- **In doubt, no sum.** A line that fails a check goes silently, and the rest of the answer stands as it was.

## What stops a wrong sum

Combining figures of different rules is the main danger.

| Danger | What the host checks |
|---|---|
| A figure nobody wrote | It stands word for word in the passage it cites, as a whole figure, in a sentence the answer quotes under that label |
| An old and a new policy, or two similar processes | Both figures come from one document |
| Two alternatives | No figures from a table, none from two bullets, and none from a sentence with "or" before a figure, "either", "instead", "unless", "previously" and the like |
| Two places, plans or priorities | Refused when each sentence names something the other doesn't ("Dublin" and "Denver", "P1" and "P2") |
| One rule said twice | Two equal figures only add up when one is "a further", "another", "an additional" or "an extra" one |
| A rate times the wrong count | The rate's sentence has to name the thing counted ("$2,500 for each new customer", "a flat payout of"), with the same kind of day |
| A limit read as exact | "At most" and "at least" carry over to the result. Two opposite limits, or a limit in a subtraction, are refused |
| A figure nobody asked for | The question asks for an amount or a time, in that unit when it names one |
| A search that failed | No sum, since it may have held the rule that applies. None beside a ticket either |

**Only the prompt prevents these:** two rules in one document, in plain sentences that name nothing ("New staff get 20 days. Managers get 25 days."), alternatives in a numbered list, steps that overlap instead of following each other, and a sum that is right but isn't what was asked. The reader sees both quoted sentences above it.

## What follows

- It's lost when a figure is written as a word ("three years"), stands in a table or comes from another document. Three figures don't add up either.
- The sum is stored, copied, searched and sent to the next turn like any paragraph. It marks nothing in the documents, and only a change to a quoted sentence makes the answer old.
- The coverage pass reads the sum with the draft, so it doesn't look for that figure.
- Prompt `grounded-answer.v19`. **No eval has run:** Wasim deferred evals for this loop on 2026-12-30, and the combined eval measures it.
