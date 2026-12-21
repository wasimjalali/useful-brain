# Showing paragraphs early: 0.3 s sooner, two answers fewer

**TL;DR.** PR #292 lets Brain show a paragraph as soon as it passes the finished answer's checks, instead of waiting for
the whole answer. On the 120-question Brightwell battery, two runs per mode, alternating:

- **Quality:** off passed 117 and 117. On passed 115 and 115. No question passed with it on and failed with it off.
- **Speed:** with it on, 77% of turns showed a paragraph early. Half of those showed it at least 0.30 s before the full
  answer, which took 2.84 s at the median. The full answer itself came no sooner.
- **Safety:** 0 forbidden-document leaks in all four runs.

`EARLY_PARAGRAPHS` stays off. The runs cost $0.78 in Workers AI neurons.

The two off runs also check the code that ships: a search hit that stops inside a table now brings the table's next
chunks (#274, decision 0016). They passed 117/120 twice, with tables at 10/10 and every expected document retrieved.

## The question

Does showing each paragraph once its citations check out (#260) make answers feel faster without costing any? The rule
was set before the runs, in decision 0015: turn it on only if the average pass count is within run-to-run noise and
there are 0 leaks.

## What ran

- **Build:** `562a486`, harness from the same commit (`harnessDirty: false`). Prompt `grounded-answer.v15`, DeepSeek
  V4.1 Flash on Workers AI (`@cf/deepseek-ai/deepseek-v4.1-flash-1017`), BGE-M3 and the BGE reranker. Pipeline version
  `grounded-answer.v15|real-stack|300/30|0.70/0.30|emb-@cf/baai/bge-m3|kw6|kr3|cb0.05|rr20|@cf/baai/bge-reranker-base|floor0.05|top8|tc4|fts-stopword-or-v1`,
  where `tc4` is the table rule: at most four following chunks a search.
- **Brain:** a local `wrangler dev`, with `--var EARLY_PARAGRAPHS:off` or `:on`, restarted between runs. All runs used
  one local D1 state, so one corpus generation, and the remote development Vectorize index.
- **Corpus:** Brightwell, 91 seed documents and the 120 locked questions.
- **Order:** off-1, on-1, off-2, on-2. Before them, one run with it on over the 50 tuning questions: 50/50.
- **When:** 2026-12-21, 22:59 to 23:41 UTC, on a Mac through the heavy lock. Other sessions kept it busy at first: the
  load average fell from 20 in off-1 to 3 in on-2.

## Numbers

| | off-1 | on-1 | off-2 | on-2 |
| --- | --- | --- | --- | --- |
| Pass | 117/120 | 115/120 | 117/120 | 115/120 |
| Forbidden-document leaks | 0 | 0 | 0 | 0 |
| Refused with evidence | 17 | 18 | 16 | 18 |
| Unavailable | 0 | 0 | 0 | 0 |
| Retrieved recall | 1.000 | 0.984 | 1.000 | 0.989 |
| Turns that showed a paragraph early | 0 | 91 | 0 | 93 |
| First paragraph p50 | none | 2.35 s | none | 2.65 s |
| Full answer p50 | 3.13 s | 3.11 s | 3.21 s | 3.13 s |
| Full answer p95 | 8.35 s | 8.22 s | 7.30 s | 7.66 s |
| DeepSeek calls per turn | 2.93 | 2.93 | 2.84 | 2.92 |

`comparison.md` has the category table and every failure. DeepSeek calls per turn are the calls in the run's window
divided by 120.

### Which questions moved

Three questions failed in all four runs: bw010, bw062 and bw117. bw117 is a permission question the model answers from
documents the asker may read, when it should refuse. It never retrieved the forbidden document. Four more passed both
off runs and failed one on run:

| Question | Failed in | What went wrong | Paragraphs shown early in that turn |
| --- | --- | --- | --- |
| bw060 (cross_doc) | on-2 | Cited one of the two expected documents, though it retrieved both | 2 |
| bw063 (cross_doc) | on-1 | Cited one of the two expected documents | 0 |
| bw077 (table) | on-1 | Refused | 0 |
| bw081 (image) | on-2 | Never retrieved the org chart and cited another document | 1 |

After a paragraph is shown, the run makes no more searches, because a later one could contradict what's on screen.
bw081 fits that cost, but the results don't record searches, so it isn't proven. bw063 and bw077 showed nothing early,
so that rule can't explain them.

## Conclusion

It's off because it didn't meet its rule. Part of the gap may be luck: no question failed in both on runs, and two of the
four showed nothing early. But the off runs didn't vary at all, both on runs lost two answers, and recall fell in both.
Two runs a side can't settle a gap this small.

The gain doesn't justify more paid runs. Most Brightwell answers are short, so the wait is searching and starting to
write, not the text after the first paragraph. Once a first paragraph can be shown, the median answer is 0.3 s from done.

Measurement notes:
- **Did it happen?** Yes: 91 and 93 turns showed a paragraph early with it on, none with it off.
- **Errors:** no unavailable or keyword-only turns, and all runs exited 0. The harness stops a run if a shown paragraph
  later changes, and none did. Brain's own logs weren't counted for `early_paragraphs_failed`.
- **Repeatability:** two runs a side, fewer than the five the measurement guide asks for, on a Mac whose load kept
  falling. Read the speeds as indicative. The lead is safer, because both of its times come from the same turn.
- **A bug found after the runs:** when the model wrote something beside a second search, what was learned from that text
  held back the next message's paragraphs until the answer was done. Those turns showed their first paragraph later than
  they could have, so the lead here may be a little low. It's fixed and not measured again: it doesn't touch the score,
  which is what kept this off.
- **Relevance:** a local Brain, not staging. Whether Cloudflare's edge delivers the paragraph events one by one wasn't
  tested.

## What changed

`EARLY_PARAGRAPHS` stays unset in every environment, and decision 0015 records this result. The code stays, tested and
off.

## Ideas not done

- Hold the first paragraph back when the question names two things, which is where a second search matters most.
- Measure on long answers, where the lead should be larger.

## Reproduce

From a checkout at `562a486`, with Wrangler signed in (remote AI and Vectorize bindings):

```
HEAVY_MAX_SECONDS=7200 ~/.agents/tools/heavy-lock.sh evals/results/2026-12-21-early-paragraphs/run-battery.sh \
  "$PWD/.wrangler/state-early" "$PWD/verify/early-paragraphs/runs" off-1:off on-1:on off-2:off on-2:on
node evals/results/2026-12-21-early-paragraphs/compare.mjs verify/early-paragraphs/runs off-1 on-1 off-2 on-2
```

`compare.mjs` reads `<label>/locked/` under the runs folder. The frozen copies keep each run's files in `<label>/`.

## Files

`evals/results/2026-12-21-early-paragraphs/`:
- `off-1/`, `on-1/`, `off-2/`, `on-2/`, `tuning-on/`: findings, live summary and checkpoint of each run.
- `runs.txt`: each run's mode, start, end, exit code and load average at its end.
- `comparison.md`: the output of `compare.mjs` over the four runs.
- `workers-ai-usage.json`: Workers AI calls, tokens and neurons per run window, for the cost.
- `run-battery.sh`, `compare.mjs`: the driver and the comparison script.
