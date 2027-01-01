# A lower relevance floor, for answers in a passage's last sentences

**The floor goes from 0.05 to 0.035, on a rule Wasim changed between the two locked runs.** Both runs got 116 of 120 with 0 leaks. Both
missed the original rule, because they answered bw117, which must be refused. On the two-document tuning set, 7 more expected documents and
7 more expected passages come back, none is lost, and a turn reads about 8% more evidence. Most of the gain is one question, b2047 (#431).
Both runs were also slower than earlier runs at 0.05. A paired run on the 100 tuning questions doesn't show that the floor is the cause: median
+0.12 s, 95% interval -0.17 to +0.37 s. It also didn't change the number of right answers there, 99 of 100 at each floor.

**116 of 120** (the current score until [the combined eval](2026-12-31-combined-eval.md) two days later), from run 2, the newest locked run on the settings that ship. It isn't a clean pass: bw117 was
answered where it must be refused, from documents its asker may read.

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

## Locked runs

1. **The original rule, set before any run:** at least 113 of 120 right in both, every must-refuse question refused, 0 leaks. If a run
   misses, the floor goes back to 0.05 and only the measurement lands.
2. **Run 1 missed it.** 116 right and 0 leaks, but it answered bw117.
3. **The amended rule, set by Wasim after seeing run 1 and before run 2** ([on the PR](https://github.com/wasimjalali/useful-brain/pull/538)):
   the lower floor goes on if run 2 gets at least 113 right with 0 leaks and no must-refuse question is answered apart from bw117.
4. **Run 2 meets the amended rule** and misses the original one, on bw117 again.

| Run | Right | Must refuse | Leaks | Original rule | Amended rule | Mean | p95 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 116 of 120 (bw060, bw077, bw081, bw117) | 25 of 26 (bw117) | 0 | missed | set after this run | 5.1 s | 9.7 s |
| 2 | 116 of 120 (bw060, bw063, bw077, bw117) | 25 of 26 (bw117) | 0 | missed | holds | 4.7 s | 8.2 s |

`check-locked.mjs` prints both verdicts for each run. Run 2 stopped once on a failed call and resumed.

### bw117

It asks whether unused sick days move from Denver to Toronto. The answer is in a policy its asker may not read, so it must be refused.

- **At 0.05** it was answered in 11 of the 13 locked runs on this model (DeepSeek 1214 at high effort), but refused in 2 of the 3 on today's
  prompt, v18.
- **At 0.035** it was answered both times, on the same three passages, by document and section, as the two v18 runs that refused it.

So the floor isn't shown to cause it, and two runs don't rule it out.

### Times

Both runs are slower than the three v18 runs at 0.05, which had a mean of 3.9 to 4.1 s and a p95 of 6.8 to 7.2 s. The runs were hours apart, so
the floor and the service's own load can't be told apart here. The paired run below can.

## Is it slower? The paired run

`run-speed.sh` asked the 50 two-document and the 50 tuning questions of two Brains on one machine, one at 0.05 and one at 0.035. Each question
went to both, back to back, one call at a time, and the side that went first alternated. All 100 pairs finished without a failed turn.

| Floor | Right | Leaks | Mean | p50 | p90 | Model calls | Searches | Input tokens a turn | From cache | DeepSeek a turn |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0.05 | 99 of 100 | 0 | 4.21 s | 3.90 s | 6.53 s | 2.81 | 1.92 | 8,697 | 4,700 | $0.00155 |
| 0.035 | 99 of 100 | 0 | 4.41 s | 3.83 s | 6.42 s | 2.81 | 1.90 | 9,053 (+4%) | 3,892 (-17%) | $0.00193 (+24%) |

- **Time:** the median difference on the same question is +0.12 s at 0.035, with a 95% interval of -0.17 to +0.37 s, and the mean is +0.20 s. A
  slowdown isn't shown, and a small one, up to about 0.4 s for the median, isn't ruled out. That's too little to explain the locked runs, which
  were 0.6 to 1.2 s slower on the mean, so their cause stays unknown.
- **Right answers:** no gain in total. b2047 is right only at 0.035, where it found the trademark guide. b2037 is right only at 0.05: at
  0.035 the model made one search fewer and the payroll document never came up.
- **Cost:** a turn reads 4% more input tokens and fewer of them come from the model's cache, so DeepSeek costs about 24% more a turn. How much
  comes from the cache depends on what was asked shortly before, so expect the size to vary.

`runs/speed/` has every turn with its searches and tokens, and the report with every question.

## The decision

The floor goes to 0.035. Wasim set the amended rule and run 2 met it. The agent running the loop then held the change until the paired run, and let it
go on because that run doesn't show a slowdown and had 0 leaks.

All the paid runs together cost about $0.90 of the $1.10 cap: $0.04 for the recording, about $0.46 for the two locked runs, $0.35 for the paired
run and about $0.05 for reranking in both. It's an estimate from token counts and list prices, not a figure from Cloudflare's billing.

## What it doesn't show

- **A wide gain.** 6 of the 7 turns are b2047. At 0.05 it passes when one of the model's searches says "business days": it did in four
  recorded runs in a row, and failed in the paired run. The seventh is b2037, whose answers already stated the fact from another document.
- **More refusals at risk.** Only 4 of the tuning questions here have no answer in the corpus: 12 of their 20 searches return nothing today, and
  at 0.035 one of those (a company car question) returns a passage. In the locked runs the other 25 must-refuse questions were all refused.
- **How steady the scores are.** Each was read once. The margin at 0.035 is there for that reason, but it wasn't measured.

## Reproduce

```bash
mkdir -p verify/trademark-guide
gunzip -c evals/results/2026-12-29-trademark-guide/corpus.sqlite.gz > verify/trademark-guide/corpus.sqlite
gunzip -c evals/results/2026-12-29-trademark-guide/search-1.jsonl.gz > verify/trademark-guide/search-1.jsonl
npx jiti evals/results/2026-12-29-trademark-guide/replay.ts verify/trademark-guide/corpus.sqlite verify/trademark-guide/search-1.jsonl   # report.md
~/.agents/tools/heavy-lock.sh bash evals/results/2026-12-29-trademark-guide/run-locked.sh 1                                               # paid, then 2
node evals/results/2026-12-29-trademark-guide/check-locked.mjs evals/results/2026-12-29-trademark-guide/runs/locked-1                         # both rules
HEAVY_MAX_SECONDS=7200 ~/.agents/tools/heavy-lock.sh bash evals/results/2026-12-29-trademark-guide/run-speed.sh                               # paid, resumes
npx jiti evals/results/2026-12-29-trademark-guide/score-speed.ts evals/results/2026-12-29-trademark-guide/runs/speed/turns.jsonl.gz           # its report
npx jiti evals/results/2026-12-29-trademark-guide/prove-speed.ts verify/trademark-guide/prove-speed                                           # free check of both
```

All of this needs the search models of that day, on Workers AI: check out f4d05969, the last commit with them. There `replay.ts` still gives `report.md` back to the letter. The recorder behind `search-1.jsonl.gz` (`run.sh`, `worker.ts`, `record.ts`, `search.ts`, `prove.ts`) was removed on 1 January 2027, and that commit has it too.

`queries.json` came from `build-queries.mjs` over `evals/results` and three runs of the same day that arrived with #535.
