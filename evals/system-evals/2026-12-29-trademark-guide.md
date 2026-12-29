# A lower relevance floor, for answers in a passage's last sentences

**Search passes the gate with a relevance floor of 0.035 instead of 0.05. Answers aren't measured yet: two locked runs decide whether it
ships.** On the two-document tuning set, 7 more expected documents and 7 more expected passages come back, none is lost, and a turn reads
about 8% more evidence. Most of the gain is one question, b2047 (#431). The search-only run cost about $0.04.

## The question

Tuning question b2047 asks three things. The third answer, "Legal aims to respond within 5 business days", closes a passage of the trademark
guide that is mostly about how partners use the logo. Most recorded turns never got it. Is it missing from the candidates, or lost in
reranking? And what is the smallest change that brings it back?

## The gate, set on #431 before the run

More expected sections found on the two-document set, no question losing one it had, 0 ACL leaks and a recorded configuration version. Then two
locked runs for the chosen setting. The two-document set has no expected sections, so expected documents and the quoted passages stand in.

After the searches had run, one more condition was added: a change that only helps this one question doesn't ship. An earlier version of this
report used it, called it part of the original gate and kept the floor at 0.05. It was never on #431, so it's dropped here. That version also
said longer evidence could end a turn on its token limit. That's wrong for the model we run: Workers AI usage reaches the agent as 0,
so the limit never fires.

## What ran (2026-12-29)

- The searches the model really made in 812 recorded turns on the 100 tuning questions, plus the questions themselves: 770 searches through the
  real `CloudflareKnowledgePipeline`, on Workers AI and Vectorize, with no answer model.
- Each search recorded its vector list, what went to the reranker and every candidate's score. `replay.ts` plays that back through the same
  pipeline with other settings, for free. With the settings it was recorded at it gives all 770 live results back.
- A turn may search four times, and a trace also lists the searches refused after that. The replay leaves those out: 657 searches ran.
  It then retrieves the same documents as the recording in 794 of 812 turns.
- The locked 120 questions weren't used to choose.

## Where the passage is lost

- It's in the top 3 of the keyword list for every press release search, and reached the reranker in all but one of them.
- The reranker scores it 0.002 to 0.05 for most wordings, under the floor of 0.05. The four wordings that lift it over all say
  "business days", the passage's own words. Its best paragraph alone scores far higher (0.45 where the whole passage gets 0.016).
- So 6 of 17 recorded turns got it. Across both sets, all 19 expected documents a turn missed were under the floor: 11 are b2047's and 8 b2037's.

## Settings on the same recording

| Floor | Documents found, two-document set | Passages found | b2047 turns | Newly lost | Evidence tokens a turn | Must-refuse searches that return something |
| --- | --- | --- | --- | --- | --- | --- |
| 0.05, until now | 1,303 of 1,322 | 1,407 of 1,444 | 6 of 17 | - | 4,212 | 8 of 20 |
| 0.045 | 1,303 | 1,407 | 6 | 0 | 4,317 (+2%) | 8 |
| 0.04 | 1,309 | 1,413 | 12 | 0 | 4,434 (+5%) | 8 |
| **0.035** | 1,310 | 1,414 | 12 | 0 | 4,551 (+8%) | 9 |
| 0.03 | 1,310 | 1,414 | 12 | 0 | 4,712 (+12%) | 9 |
| 0.015 | 1,314 | 1,420 | 16 | 0 | 5,435 (+29%) | 13 |

The 50 other tuning questions don't move at any floor: 160 of 160 documents and 158 of 160 passages. No setting returned a passage its asker
may not read. Two other ideas lose passages that were found: scoring by best paragraph loses 10 and adding the title to the reranked text 20.
`report.md` has every row.

## Why 0.035 and not 0.04

0.04 sits on a cliff. All six turns it brings back made the same search, "NDA required before sharing roadmap with partner joint press release",
where the passage scores 0.0409. A floor of 0.041 finds 6 of 17 turns and 0.04 finds 12. At 0.035 the same six have a margin, for 3% more
evidence. 0.03 costs more and finds nothing else. The next step is another cliff: four more turns score 0.0169, so 0.017 finds 12 and 0.016
finds 16, but by then 5 of the 12 must-refuse searches that return nothing today would return something.

## What it doesn't show yet

- **Answers.** More evidence can also invite an answer that should be a refusal. Only 4 of the tuning questions here have no answer in the
  corpus: 12 of their 20 searches return nothing today, and at 0.035 one of those (a company car question) returns a passage. The other must-refuse
  tuning questions weren't in this recording.
- **A wide gain.** 6 of the 7 turns are b2047, and it passed in its four newest runs at 0.05, because the model's fourth search now says
  "business days". The seventh is b2037, whose answers already stated the fact from another document.
- **How steady the scores are.** Each was read once. The margin at 0.035 is there for that reason, but it wasn't measured.

## Locked runs

The rule, set before either run: at least 113 of 120 right in both, every must-refuse question refused and 0 leaks. If a run misses, the floor
goes back to 0.05 and only the measurement lands. `check-locked.mjs` applies it.

| Run | Right | Must refuse | Leaks | Rule |
| --- | --- | --- | --- | --- |
| 1 | not run yet | | | |
| 2 | not run yet | | | |

For comparison, the three newest runs at 0.05, with their scores as recorded: 117, 114 and 115 right, 0 leaks, and all 26 must-refuse questions
refused in two of them. The 114 answered bw117.

## Reproduce

```bash
mkdir -p verify/trademark-guide
gunzip -c evals/results/2026-12-29-trademark-guide/corpus.sqlite.gz > verify/trademark-guide/corpus.sqlite
gunzip -c evals/results/2026-12-29-trademark-guide/search-1.jsonl.gz > verify/trademark-guide/search-1.jsonl
npx jiti evals/results/2026-12-29-trademark-guide/replay.ts verify/trademark-guide/corpus.sqlite verify/trademark-guide/search-1.jsonl   # report.md
~/.agents/tools/heavy-lock.sh bash evals/results/2026-12-29-trademark-guide/run.sh search-2                                               # paid, a new recording
~/.agents/tools/heavy-lock.sh bash evals/results/2026-12-29-trademark-guide/run-locked.sh 1                                               # paid, then 2
```

`queries.json` came from `build-queries.mjs` over `evals/results` and three runs of the same day that arrived with #535.
