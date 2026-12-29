# Wrong answers that passed the fact check

2026-12-29, issue #469. Raw output: [`results/2026-12-29-wrong-statements/`](../results/2026-12-29-wrong-statements/). No model run, $0.

**The published score stays 115 of 120 on the tightened key.** Five wrong answers that used to pass now fail, and no result in the 11 locked runs with stored answers changes.

## Question

The fact check looks for a fact's words, so an answer with the right words and the wrong meaning passed. Can the five known cases fail without failing a right answer?

## What changed

The five questions have a new list, `wrong_statements`: what the documents contradict. An answer that says one fails, unless the same clause denies it first. A new paragraph, list item or table row starts a new clause. `expected_facts` and the accepted documents are untouched, so nothing is loosened.

| Question | Wrong answer that now fails | What the document says |
| --- | --- | --- |
| bw001 | "Yes. Offline mode is on every plan: Hub Essentials, Hub Professional and Hub Enterprise." | Hub Essentials keeps its online-only behaviour |
| bw060 | "The CFO approves it with 3 quotes. Legal doesn't have to review the contract." | Legal reviews a vendor agreement that gives access to customer data, and any contract over $75,000 |
| bw063 | "The CEO approves the discount and the CFO signs the contract." | The CFO approves a discount above 25%. The CEO signs above $2 million |
| bw080 | "Marketing grows the most, ahead of Sales." | Sales grows the most, 14.9%. There's no Marketing row |
| bw084 | "Dublin is closed on Good Friday. Denver is open." | Denver and Dublin are open, Toronto is closed |

The statements were written from the documents and the wrong answers in the issue. The documents also decided what's not listed:

- "The CFO signs the contract" is true up to $2 million, so only the CEO approving the discount counts as wrong.
- Engineering grows more than Sales in dollars ($4.45 million against $2.1 million), so "Engineering grows the most, ahead of Sales" only counts with "in percentage terms".
- "Offline mode is on every plan" only counts when the sentence stops there or lists the plans, because "every plan except Hub Essentials" is right.

Fourteen right answers that deny the wrong thing or say something close to it are tests, such as "Offline mode isn't on Essentials" and "Neither Denver nor Dublin is closed on Good Friday".

## Old runs, scored again

Each run was scored with the key before this change and with the new one. The two outputs are identical, so there's no flip to explain. The stored answers to the five questions were also read one by one: bw001, bw063, bw080 and bw084 are right in all 11 runs. bw060 fails in all 11, as before, because no answer says all it needs in the key's words.

| Run | Key before | New key |
| --- | --- | --- |
| partial answers, base 1 and 2 | 116, 114 | 116, 114 |
| partial answers, branch 1 and 2 | 115, 114 | 115, 114 |
| answer key, 1 and 2 | 115, 114 | 115, 114 |
| keep good facts, 1 and 2 | 115, 114 | 115, 114 |
| whole answers, v18a 1 and 2 | 117, 114 | 117, 114 |
| **whole answers, combined (the published run)** | **115** | **115** |

The four partial-answers runs keep their answers only in `trace.txt`; the other seven keep them in the summary. `rescored.md` also lists 12 changes in the partial-answers runs (bw010, bw060, bw062). They come from the key change of #441, not from this one.

**Couldn't be rescored:** the other 27 full locked runs, because they kept no answer text: 2026-12-13 (5), 2026-12-19 (4), 2026-12-21 (4), 2026-12-22 (5), and the 1214 (6) and Inkling (3) runs of 2026-12-28.

## What it doesn't show

- It's still a word check. The same mistake in other words, or on another question, can pass.
- A right answer that repeats a listed statement about another case can fail: "Under $75,000, Legal doesn't have to review the contract. Here it does." No stored answer does this.
- A denial covers the rest of its clause, so "Denver isn't closed but Dublin is closed on Good Friday" still passes. "But", "so" and "and" don't end the clause, because "The calendar doesn't say Denver is open but Dublin is closed on Good Friday" is right and would then fail. Failing a right answer is worse here than missing a wrong wording.

## What changed because of it

The key's fingerprint is now `4b848cdb3d03` and the harness version 7. So a run on the Evals page isn't compared with one scored by the old key, and a stopped eval starts over instead of mixing the two.

## Reproduce

```bash
npx vitest run src/lib/eval/brightwell-questions.test.ts
npx jiti evals/results/2026-12-29-answer-key/rescore.ts <run folder> [...]
git show 9df83be0:content/brightwell/questions.json > <old key file>
npx jiti evals/results/2026-12-29-answer-key/rescore.ts --key <old key file> <run folder> [...]
```
