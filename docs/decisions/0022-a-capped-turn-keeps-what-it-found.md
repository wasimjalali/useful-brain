# 0022: A turn that runs out of searches keeps what it found

Date: 2026-12-28. Status: proposed, accepted with Wasim's yes on its PR (#359, Lane 4). Changes the answer contract: an answer can now say that a part of the question is missing.

## Context

A turn may search four times. When it wanted more, its draft counted only if every paragraph was grounded, and anything else became a refusal. A question with three asked facts often ended with two found and cited, then the not-enough-evidence sentence, and the asker got nothing.

## Decision

- **A capped draft may keep its own checked paragraphs.** The question must ask for at least three facts, the draft must end with exactly the not-enough-evidence sentence, and at least two different paragraphs must quote a passage they cite. Anything else is refused as before, and no host pass runs after the cap.
- **Brain adds one fixed last paragraph, `kind: "missing_part"`.** Like the ticket note it states no company fact and cites nothing, and only the host can add it. The model can't.
- **It's an answered turn.** The answer type stays `grounded`, so a reload, Copy, Search, follow-ups and View as treat it like any answer, and Activity counts it as Answered. The eval scorers never pass one.
- **When unsure, it refuses.** Words can't tell "two found, one missing" from a refusal that quotes two related sentences.

## What follows

- A question for one or two facts still gets the whole refusal when a part is missing.
- The check compares words, not meaning. One fact can still count as two: two documents saying it in different words, a bold heading and its sentence, a table header and one row, two pieces of one sentence, or the same words in another order.
- A partial answer offers no document request and doesn't put the question in To fix. #407 keeps a question that was refused earlier listed after a partial answer, so it merges first or together with this.
- The gate missed one line (unanswerable 10/11 in one of two runs), and Wasim's yes covers that.
- What was measured, and what couldn't be, is in the [write-up](../../evals/system-evals/2026-12-28-partial-answers.md).
