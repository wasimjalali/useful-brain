# Why "how quickly does Legal answer on a press release" misses the trademark guide

**Nothing changes in retrieval.** The passage is found every time and then dropped by the reranker's relevance floor. A lower floor
brings it back and loses nothing, but the only answers it would fix are b2047's, which already passes in its four newest runs. In return
a turn would carry about 40% more evidence. One search-only run, about $0.04.

## The question

Tuning question b2047 asks three things. The third answer, "Legal aims to respond within 5 business days", closes a passage of the trademark
guide that is mostly about how partners use the logo. Most recorded turns never got it (#431). Is it missing from the candidates, or lost in
reranking? And does a small change bring it back?

## The gate, set on #431 before the run

More expected documents found, none lost on either tuning set, 0 ACL leaks and a recorded configuration version. A change that only helps
this one question doesn't ship. The locked 120 weren't used.

## What ran (2026-12-29)

- The searches the model really made in 812 recorded turns on the 100 tuning questions, plus the questions themselves: 770 searches through the
  real `CloudflareKnowledgePipeline`, on Workers AI and Vectorize, with no answer model.
- Each search recorded its vector list, what went to the reranker and every candidate's score. `replay.ts` plays that back through the same
  pipeline with other settings, for free. With today's settings it gives all 770 live results back.
- A turn may search four times, and a trace also lists the searches refused after that. The replay leaves those out: 657 searches ran.
  It then retrieves the same documents as the recording in 794 of 812 turns. The first report counted the refused ones too and put today's
  b2047 at 10 of 17 turns instead of 6.

## Where the passage is lost

- It's in the top 3 of the keyword list for every press release search, and reached the reranker in all but one of them.
- The reranker scores it 0.002 to 0.05 for most wordings, under the floor of 0.05. The four wordings that lift it over all say
  "business days", the passage's own words. Its best paragraph alone scores far higher (0.45 where the whole passage gets 0.016).
- So 6 of 17 recorded turns got it. Across both sets, all 19 expected documents a turn missed were under the floor: 11 are b2047's and 8 b2037's.

## Other settings on the same recording

| Setting | Documents found, two-document set | Passages found | b2047 turns | Lost | Evidence tokens a search | A turn |
| --- | --- | --- | --- | --- | --- | --- |
| **Today: floor 0.05** | 1,303 of 1,322 | 1,407 of 1,444 | 6 of 17 | - | 2,007 | 4,212 |
| Floor 0.04 | 1,309 | 1,413 | 12 | 0 | 2,122 | 4,434 (+5%) |
| Floor 0.02 | 1,310 | 1,416 | 12 | 0 | 2,471 | 5,175 (+23%) |
| Floor 0.015 | 1,314 | 1,420 | 16 | 0 | 2,607 | 5,435 (+29%) |
| Floor 0.01 | 1,316 | 1,428 | 16 | 0 | 2,812 | 5,892 (+40%) |
| At least 3 a search, down to 0.01 | 1,310 | 1,414 | 13 | 0 | 2,131 | 4,492 (+7%) |
| Score by best paragraph | 1,314 | 1,408 | 17 | **10** | 2,154 | 4,564 (+8%) |
| Title in the reranked text | 1,294 | 1,402 | 6 | **20** | 1,986 | 4,139 |

The 50 other tuning questions don't move at any floor: 160 of 160 documents and 158 of 160 passages. No setting returned a passage its asker
may not read. `report.md` has every row and which questions gain.

## Why none passes

- **The cheap ones only help b2047.** Floor 0.04 and "at least 3" gain nothing else.
- **The wider ones find passages nobody missed.** Floor 0.01 also gains passages for b2016, b2048 and b2049, which pass in every recorded run
  without them. b2037 gets its payroll document in 3 more of 12 turns, but its answers already state both facts, including "the 25th", which
  the onboarding guide states too. It fails on the document it cites, not on what the asker reads.
- **Weak evidence costs something.** Every turn pays for the longer evidence. By estimate, the longest b2047 turn goes from about 20,700
  to 33,600 input tokens, over the 32,000 where a turn ends as unavailable (`token-limit.md`). Empty searches, which tell the
  model there's nothing to find, drop from 22 to 7.
- **Best paragraph and title lose passages** other questions had, so they miss the gate outright.

## What it doesn't show

- What the model would do with the extra passages. Only the retrieval was measured, not answers, and only 4 tuning questions have no answer
  in the corpus.
- Whether b2047 stays fixed. It passed 4 of 4 times in the newest runs because the model's fourth search now says "business days", not because
  search improved.
- The token estimate assumes a turn's first three searches were asked together. The traces don't say.

## What to do with #431

Close it as measured. Reopen the floor when To fix or a new question set shows other people missing answers whose passage sits under it: the
recording says floor 0.015 is then the first to try. b2037's key could also accept the onboarding guide, which states the same pay date.

## Reproduce

```bash
cd evals/results/2026-12-29-trademark-guide && mkdir -p ../../../verify/trademark-guide
gunzip -c corpus.sqlite.gz > ../../../verify/trademark-guide/corpus.sqlite
gunzip -c search-1.jsonl.gz > ../../../verify/trademark-guide/search-1.jsonl && cd ../../..
npx jiti evals/results/2026-12-29-trademark-guide/replay.ts verify/trademark-guide/corpus.sqlite verify/trademark-guide/search-1.jsonl       # report.md
npx jiti evals/results/2026-12-29-trademark-guide/token-limit.ts verify/trademark-guide/corpus.sqlite verify/trademark-guide/search-1.jsonl  # token-limit.md
~/.agents/tools/heavy-lock.sh bash evals/results/2026-12-29-trademark-guide/run.sh search-2                                                   # paid, a new recording
```

`queries.json` came from `build-queries.mjs` over `evals/results` and three runs of the same day that arrive with #535.
