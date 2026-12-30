# 0024: An answer may state a figure no document states, when code works it out

Date: 2026-12-30. Status: accepted. Wasim said yes on 2026-12-29 (#442) and to this content on 2026-12-30 (#555). Changes the answer contract: until now every sentence with a company fact was an exact quote.

## Context

11 of 60 turns on new questions lost a part in silence, and all 11 were a sum ([write-up](../../evals/system-evals/2026-12-29-silent-losses.md)). Asked how many minutes until a page reaches the engineering manager, the answer quoted "after 10 minutes" and "within a further 10 minutes" and never said 20.

## Decision

- **The model points, the host calculates.** The draft may hold one line: `CALC: 10 minutes [2] + 10 minutes [2]`. It has two figures, each with its label, and `+`, `-` or `x`. A line with a result or other words in it gives no sum. It stands on a line of its own, and the word "CALC" inside a sentence is the document's and stays. The reader never sees the line, however it's marked up. Figures written behind a quote's label instead leave the answer too, and give no sum.
- **The host writes the sentence:** "Worked out from the figures above: 10 minutes + 10 minutes = 20 minutes." It cites the passages, stands under the quoted paragraphs and has its own type, `worked_out`. The model can't make one: a type it writes is ignored, and its sentence stands in no passage.
- **A sum needs proof in the quoted sentences** that the two figures belong together. Without it there's no sum, and the rest of the answer stands as it was. A wrong total in a cited answer is far worse than no total. An earlier draft of this rule listed wordings that forbid a sum instead, and review found wrong sums it let through.
- **Exact decimals, one unit.** No percentages, averages, dates, ranges or mixed units. Business, calendar, working and plain days are four units.

## The proof

| | What the second sentence, or the rate, has to say |
|---|---|
| Add | Its figure comes on top: "a further", "an additional", "another" or "an extra", right before it |
| Subtract | Its figure is a part: "20 days of that period". The question also has to ask what's left |
| Multiply | The rate names the thing counted: "$40 a day" and 3 days, "a flat payout of $2,500" and 5 payouts |

For adding and subtracting, both sentences stand in one paragraph or list, in that order. Each figure is the only time, or the only amount of money, in its sentence.

**No other step.** When another sentence of that paragraph or list holds a time (for money, an amount) or something "further", there's no sum: "Filing takes 3 days" would be missing from the total. Only a sentence that tells the first figure again is fine. That's one before it about the same thing ("must acknowledge a page within 10 minutes"), or one in the same list item that writes it in words ("waits two hours").

**No extra for someone else.** The word that opens the second sentence has to stand in the question or in the first sentence. So "Managers wait for an additional 5 days" and "A complex request takes an additional 60 days" only count when the question asks about managers or complex requests. The figure on top follows a plain word too, and ends its sentence or its "if" part. So "can approve an extra", "is not an additional", "leave for managers lasts an additional" and "a further 2 days, if legal asks" give nothing.

"A further" is the only one of the four that joins two figures in the Brightwell documents. "An extra $12,000 a year" is the other one that's used, for a separate payment, and gets no sum.

**These checks stay, because the proof doesn't cover them:**

- Each figure stands word for word in its passage, in a sentence the answer quotes under that label.
- Both come from one document, so never from an old and a new policy.
- The first figure follows a plain word such as "after", "for" or "takes". So "about 5 days", "every 5 days" and "3 to 5 days" don't count.
- Neither figure repeats ("$50 monthly") or is an average, and neither sentence has "or", "either", "unless", "instead" or "except".
- Both sentences name the same places, plans and codes.
- For multiplying, the count's sentence has to open with something the question or the rate names, and a deadline ("within 45 days") is no count. "$60 a day for each person" is a rate for two things and gives no sum.
- "At most" carries over to a multiplied result. No other limit is used.
- The question asks for an amount or a time, in that unit when it names one.
- No sum when the question is about another step of the same paragraph or list: "until it reaches the VP Engineering", when the two figures only reach the manager.
- None after a failed search or beside a ticket.

**Only the prompt prevents these:** a step the question needs that stands outside the paragraph, or that it names in other words than the document. A total that only holds for some people when the sentence doesn't open with them ("Staff abroad wait for an additional 5 days"), a total that only holds in some cases when the first sentence says nothing of them ("A request takes 30 days. When the request is complex, it takes a further 60 days" gives 90 days to someone with a plain request), a rate for one person that the document doesn't say is for one, a count that doesn't apply to the asker, and a sum that is right but isn't what was asked. The reader sees both quoted sentences above it.

## What it gives

Every pair of figures in the 91 documents was tried without a model: 4,166 additions, 7,473 subtractions and 16,542 multiplications, each with a bare question and with ones that name what both sentences are about. The host accepts three, and all three are right: 4 hours for a canary rollout, 20 minutes until a page reaches the engineering manager, and at most $12,500 of referral payouts a year.

Three of the five tuning questions that need a sum get it: bs011, bs012 and bs013. Two right sums are lost, because their sentences don't say that one figure follows the other: 22 weeks (bs014, 18 weeks of leave and "the first 4 weeks back") and 45 days (bs015, 30 days and "a 15-day grace period").

## What follows

- It's also lost when a figure is written as a word ("three years"), stands in a table or comes from another document. Three figures don't add up either.
- The prompt says to treat a figure without that proof as missing, so the answer should then say that a part wasn't found.
- The sum is stored, copied, searched and sent to the next turn like any paragraph. It marks nothing in the documents, and only a change to a quoted sentence makes the answer old.
- The coverage pass reads the sum with the draft, so it doesn't look for that figure.
- Prompt `grounded-answer.v19`. **No eval has run:** Wasim deferred evals for this loop on 2026-12-30, and the combined eval measures it.
