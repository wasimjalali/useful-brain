# Answers that lost a part they had found

**The bar is met, and the change has no new prompt.** A question with three parts, one of them answerable, no longer gets a refusal, and an answer that is missing a part no longer hides it. 281 of 290 tuning turns state the right facts against 280 on `main`, with 0 leaks and all 40 must-refuse turns refused. The published score stays 118 of 120: the locked questions weren't asked, read or replayed.

This is #621 (four questions from the [combined eval](2026-12-31-combined-eval.md) that lose a part) and #623 (a right answer refused because of a lead-in without a citation).

## Why the parts were lost

Read for free from 1,885 stored tuning turns. The issue suspected too few searches. That was right for none of the four.

| Question | What happened |
| --- | --- |
| cq008: the Dublin hotel cap, who signs the NDA, how fast Legal is | The person can't read the documents with the last two parts, so more searches find nothing. All six drafts gave the hotel cap with its citation. The app threw it away: after the search limit, one found part only counted for "how long" and "how much" questions |
| cq007: the referral payout and the account executive's percentage | The model said the percentage is missing. The second look for lost parts then added "up to 10%: account executive", from a list of discount limits, and that took the "part is missing" line away. It did so in 4 stored replies, and was wrong in all 4 |
| cq001: travel limits | The travel policy's flight table is cut in two when the document is split. When search only finds the lower half, there's no whole table to copy |
| bt039: the month a commission is paid | No document states it. It follows from three rules, and the model sometimes refuses instead of showing them |
| #623 | A lead-in above a cited sentence was already dropped. Above a table or a short fact it wasn't, and after the search limit never |

## What changed

1. A paragraph that cites nothing is dropped and the cited ones stay. What's left passes the same citation check as before. A lead-in that can turn the rest around ("These rates no longer apply:") keeps the old outcome.
2. After the search limit, the second look is asked which asked facts the found part leaves open. Fewer than were asked, and the part shows with the "part is missing" line. Nothing else it says is used.
3. A passage the second look adds no longer takes that line away.
4. A piece of a list comes with the line above its list: "The new hire also learns the discount approval rules:".

## Results

DeepSeek V4.1 Flash 1214 at high effort, 31 December 2026, 17:27 to 20:33 UTC, a local Brain. 145 tuning questions, twice for each version.

| | `main` | The change | With a prompt line too |
| --- | --- | --- | --- |
| Facts right, of 290 | 280 | **281** | 279 |
| The same without cq008 | 280 | 279 | 277 |
| Leaks | 0 | 0 | 0 |
| Refused as it must, of 40 | 40 | 40 | 40 |
| p50 | 3.54 s | 3.64 s (+2.7%) | 3.60 s (+1.5%) |
| p90, both runs | 6.07 and 5.79 s | 6.63 and 6.69 s | 5.86 and 6.14 s |
| cq008 | 0 of 2 | 2 of 2 | 2 of 2 |

"Facts right" is the answer key with the missing-part line taken off, because the key fails every answer that has the line, also where it belongs. The line itself was right in every answer counted here.

**One turn fewer is right outside cq008, and the change isn't why.** All 912 answered turns were played through both versions of the code with the same drafts and replies. 17 answers change: 5 are cq008 and 2 are cq007, all better. The other 10 are the same facts, with sentences kept together, quotation marks kept, or the line above a list added. The turns that got worse:

- **b2037**, twice: "monthly, on the 25th" is right, but quoted from the handbook, and the key wants the payroll calendar. Older drafts pick either one, 8 to 8.
- **b2026**: lost once and won once.
- **cq001**, once: only the lower half of the flight table was found. The answer says a part is missing.
- **bt039**, once: the model refused by itself.

**The gain on cq007 shows in the replay, not in the table.** `main` kept the line in both of its runs. In two turns of the other versions the second look added the discount limit again, and there `main`'s code would have dropped the line.

**The second look as a judge** was also tried on its own, twice on 81 cases. It accepted 0 of 70 off-topic sentences on questions that must be refused, though they were picked to share the question's words. It accepted cq008's found part every time. It's strict: of all 92 parts that do answer something it kept 36, mostly because it named another part in the same passage. Those stay a refusal, as today.

## The prompt line that didn't make it

For bt039 one line of the prompt was changed: copy the rules a figure follows from, then say it's missing. It worked 7 of 7 times. But `main` did the same in 10 of 10, after 2 refusals in 2 the day before, and the other questions scored 277 with the line against 280. A line that can't show a gain stays out. The refusal is rare and not gone: it came once more in the 2 turns of the change.

## What went wrong on the way

- **The judge's first version refused cq008.** It saw all passages and quoted an unrelated one. It now sees only the passages the found part cites.
- **One off-topic label was wrong.** "Bands are reviewed each February" does answer a question about how often bands are reviewed. It counts as a found part now.
- **The change ran after the pairs, not beside `main`.** The first pairs had the prompt line in, so the two runs of what ships came one to three hours later, and its times compare less well. The change adds one call of about half a second, only after the search limit and only when a part would have been refused.
- **The memory guard of the Mac stopped the run once.** It went on from there.

## Still open (#621)

- **cq001:** keep a PDF table in one piece when a document is split. That re-indexes every document and needs its own eval.
- **bt039:** refused in 3 of 14 turns without the prompt line, counting the combined eval.
- **cq008:** one of the 13 drafts that gave the cap drew a table with two headers and one cell. No check can read that, so it's still refused.
- The line doesn't name the missing part.

## Cost

About $1.53 of the $2 allowed: $1.50 for 912 answered turns and $0.03 for the judge.

## Files

The plan with its bars, scripts, every answer (`turns.jsonl.gz`), the judge's replies, both replays and the full report: [`evals/results/2026-12-31-whole-multi-part/`](../results/2026-12-31-whole-multi-part/).

```bash
D=evals/results/2026-12-31-whole-multi-part
python3 $D/report.py $D/turns.jsonl.gz pairs
git worktree add --detach verify/before 16962a1e
npx jiti $D/replay.ts verify/before verify/before.jsonl $D/turns.jsonl.gz   # and "." for the change; without the file: the older turns
python3 $D/compare.py verify/before.jsonl verify/after.jsonl
```
