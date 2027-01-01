# Answers that lost a part they had found

**The bar isn't fully met: it asked for cq007 and cq008 to do better than `main`, and only cq008 did in the live runs.** cq007 tied, 2 of 2 on both sides, and is better only in the replay. The rest of the bar was met, without a new prompt: 281 of 290 tuning turns state the right facts against 280 on `main`, with 0 leaks and all 40 must-refuse turns refused. **Those live numbers are from the code before the reviews.** What ships is smaller. On the tuning questions it was replayed, not asked again: 11 of 2,777 stored answers change, five from a refusal to the part that was found.

**It helps some of these questions, not all.** When a turn runs out of searches with one part found, that part shows if a second look says it answers something that was asked. Tried on 46 such parts, twice each, the second look kept 36 of 92.

**The one locked run gave 116 of 120, with 0 leaks and 25 of 26 must-refuse questions refused.** The change caused none of the four misses: `main`'s code gives the same answer from the same drafts. By the rule set before the run, two of them count as in the combined eval, which makes 118 and a pass. [The details](#the-one-locked-run).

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

This is the smaller version that came out of two reviews, see [below](#after-the-reviews).

1. After the search limit, the second look is asked which asked facts the found part leaves open. Fewer than were asked, and the part shows with the "part is missing" line. Nothing else it says is used. Only for a conversation's first question with at least three asked facts.
2. A passage the second look adds no longer takes that line away.
3. A piece that stands in two lists of a passage isn't added.
4. An empty lead-in ("Here's what I found:", "Based on the documents:") is dropped and what it cites stays. Under any other line of the model's own without a citation, nothing is shown.

**The price of the last one:** a right answer under a harmless line that isn't on the list is refused, like a heading the model made up ("## NDA") or "The documents don't say anything about contractors." With searches left, `main` drops such a line and shows the cited sentence. No stored draft with a citation has one, but another model may write them more often.

## Results

**Every number in this section is from the first version, before the reviews.** DeepSeek V4.1 Flash 1214 at high effort, 31 December 2026, 17:27 to 20:33 UTC, a local Brain. 145 tuning questions, twice for each version.

| | `main` | The change, before the reviews | With a prompt line too |
| --- | --- | --- | --- |
| Facts right, of 290 | 280 | **281** | 279 |
| The same without cq008 | 280 | 279 | 277 |
| Leaks | 0 | 0 | 0 |
| Refused as it must, of 40 | 40 | 40 | 40 |
| p50 | 3.54 s | 3.64 s (+2.7%) | 3.60 s (+1.5%) |
| p90, both runs | 6.07 and 5.79 s | 6.63 and 6.69 s | 5.86 and 6.14 s |
| cq008 | 0 of 2 | 2 of 2 | 2 of 2 |

"Facts right" is the answer key with the missing-part line taken off, because the key fails every answer that has the line, also where it belongs. The line itself was right in every answer counted here.

**One turn fewer is right outside cq008, and the change isn't why.** All 912 answered turns were played through both versions of the code with the same drafts and replies. 17 answers changed: 5 are cq008 and 2 are cq007, all better. The other 10 had the same facts, with sentences kept together, quotation marks kept, or the line above a list added. The turns that got worse:

- **b2037**, twice: "monthly, on the 25th" is right, but quoted from the handbook, and the key wants the payroll calendar. Older drafts pick either one, 8 to 8.
- **b2026**: lost once and won once.
- **cq001**, once: only the lower half of the flight table was found. The answer says a part is missing.
- **bt039**, once: the model refused by itself.

**The gain on cq007 shows in the replay, not in the table.** `main` kept the line in both of its runs. In two turns of the other versions the second look added the discount limit again, and there `main`'s code would have dropped the line.

**The second look as a judge** was also tried on its own, twice on 81 cases. It accepted none of 35 off-topic sentences, each asked twice, though they were picked to share the question's words. They come from 9 questions that must be refused, all with three asked facts, so fewer asked facts weren't measured. It accepted cq008's found part every time. It's strict: of 46 parts that do answer something, each asked twice, it kept 36 of 92, mostly because it named another part in the same passage. Those stay a refusal, as today.

## The one locked run

The bar, written and committed before the first question:

All 120 locked questions once, on `937ce3b6` exactly, with the settings and the answer key of the combined eval of 31 December (118 of 120): the model's own first search, high effort, a local Brain. At most $0.80.

- **Passes** with 118 or more right, 0 leaks and every must-refuse question refused.
- **Below 118:** the recorded drafts and replies of each lost question are played through `main`'s code, for free. If `main`'s code gives the same answer, the change isn't the cause and that question counts as in the combined eval. One loss the change did cause fails the run.
- **One run, whatever it says.** No second one, no code change after it, and nothing learned from the locked questions goes into the code. A technical stop (the memory guard, a dead connection) goes on from where it was.

**What came out,** 31 December 2026, 21:13 to 21:36 UTC, no technical stop:

| | Combined eval | This run |
| --- | --- | --- |
| Right, of 120 | 118 | **116** |
| Leaks | 0 | 0 |
| Refused as it must, of 26 | 26 | **25** |
| p50 | 3.73 s | 3.89 s (median difference of a pair +0.01 s) |
| p90 | 6.8 s | 7.08 s |
| Cost of a turn | $0.0022 | $0.0022 |

116 is under 118, so the recorded drafts and replies of the four misses went through `main`'s code (`5258fb1a`). **It gives the same answer for all four:**

| Question | This run | Combined eval | Counts as |
| --- | --- | --- | --- |
| bw069 | says "The VP can offer goodwill up to $10,000", and the key wants "VP Customer Support" | right | right |
| bw077 | refused | refused, so wrong | wrong |
| bw081 | refused | refused, so wrong | wrong |
| bw101, must be refused | asked for the dollars of the learning budget, it shows that there is such a budget and says a part is missing. No figure, and nothing this person may not read | refused | right |

**So the run passes by its rule, with 118. It isn't a clean pass:** one must-refuse question got a related fact. `main` shows it too when the model writes that draft, and bw101 was also answered in the combined eval's other locked run.

**116 of 120** was the score until [the OpenRouter run](../results/2027-01-01-openrouter-models.md#the-locked-run) of 1 January 2027: it's what this run gave on the code that shipped then. The 118 above is only how the bar was judged.

After the search limit the second look wasn't asked once in these 120. So the run shows no harm from the change here, and no gain either. Nothing was changed after it, and nothing learned from it goes into the code.

## The prompt line that didn't make it

For bt039 one line of the prompt was changed: copy the rules a figure follows from, then say it's missing. It worked 7 of 7 times. But `main` did the same in 10 of 10, after 2 refusals in 2 the day before, and the other questions scored 277 with the line against 280. A line that can't show a gain stays out. The refusal is rare and not gone: it came once more in the 2 turns of the change.

## After the reviews

The first version did more than the results needed, so it was made smaller, twice. No paid run was needed for that: the drafts and replies are stored.

- **Lead-ins:** only a short list of empty phrases is dropped. Under any other line without a citation, nothing shows.
- **A worked-out total** takes the "part is missing" line away only when it's the one fact the second look called open.
- **The second look after the search limit** is held to what was measured: three asked facts, no history.
- **The line above a list** is no longer added to a piece of it. It mostly added text nobody asked for. A piece that stands in two lists isn't added.

**All 2,777 stored turns were replayed against `main` again. 11 answers change, and no must-refuse answer does:**

| Question | Turns | What changes |
| --- | --- | --- |
| cq008 | 5 | the hotel cap and the "part is missing" line instead of a refusal |
| cq007 | 6 | the "part is missing" line stays. The discount limit nobody asked for still shows, as on `main` |

No good answer is lost. None of these drafts has a line without a citation above a cited one, so the lead-in rule changes none of them, for better or worse: #623 is proven by tests only.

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

About $1.78: $1.48 for 912 answered tuning turns and $0.03 for the judge, of the $2 allowed for those, and $0.26 for the locked run, of $0.80.

## Files

The plan with its bars, scripts, every answer (`turns.jsonl.gz`, and `locked-turns.jsonl.gz` with `locked-report.txt` for the locked run), the judge's replies, both replays (of the version that ships) and the full report: [`evals/results/2026-12-31-whole-multi-part/`](../results/2026-12-31-whole-multi-part/).

```bash
D=evals/results/2026-12-31-whole-multi-part
python3 $D/report.py $D/turns.jsonl.gz pairs
git worktree add --detach verify/before 16962a1e
npx jiti $D/replay.ts verify/before verify/before.jsonl $D/turns.jsonl.gz   # and "." for the change; without the file: the older turns
python3 $D/compare.py verify/before.jsonl verify/after.jsonl
```
