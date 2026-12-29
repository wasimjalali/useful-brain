# Inkling 2 Small as the answer model

**TL;DR.** Inkling 2 Small passed 115, 116 and 113 of 120 with 0 leaks, an average of 114.7 against 113 for DeepSeek V4.1
Flash 1214. It isn't clearly faster: its p50 was 4.40, 4.70 and 4.09 s, against 5.10 and 4.41 s. DeepSeek runs closer to
Inkling's in time were as fast or faster. A switch needed a clearly lower p50, so DeepSeek stays. Inkling also costs about 1.8
times as much a run. The whole eval cost $1.13.

## The question

Thinking Machines' Inkling 2 Small is on Workers AI. Does it answer as well as DeepSeek V4.1 Flash 1214, sooner?

DeepSeek isn't rerun. Its two locked runs of the same day are the baseline
([write-up](../system-evals/2026-12-28-answer-model-1214.md)): 113 and 113 of 120, 0 leaks, p50 5.10 and 4.41 s, p95 11.67
and 9.25 s.

## What the docs say (read 2026-12-28)

- [Model page](https://developers.cloudflare.com/workers-ai/models/inkling-2-small/): `@cf/thinkingmachines/inkling-2-small`,
  $0.30 per million input tokens, $0.10 cached, $1.00 output, 1M context, tools. `reasoning_effort` takes `none`, `minimal`,
  `low`, `medium`, `high` (default) and `max`. `chat_template_kwargs` is accepted and not explained.
- [Changelog, 2026-11-12](https://developers.cloudflare.com/changelog/post/2026-11-12-inkling-2-small-workers-ai/): `none`
  turns reasoning off. 20 requests a minute on standard billing.

## What the model does (18 small calls)

- **`none` doesn't turn reasoning off.** One logic puzzle took 766 output tokens at `none`, 657 at `low`, 861 at `medium`, 764
  at `high`, 767 with nothing sent and 650 at `max`. One call each, so this shows no visible effect, not proof of none.
- **`chat_template_kwargs.enable_thinking: false` is worse than useless.** On the puzzle the reasoning moved into the answer
  text. On a short extraction it stayed separate, and the model still reasoned.

So Inkling joins the models whose reasoning can't be turned off: citation repair and coverage send `reasoning_effort: "low"`
with room for 4,096 tokens, and no toggle. Two questions through each pass returned valid JSON and correct quotes. DeepSeek's
requests don't change.

## What ran

The 1214 method: a local `wrangler dev` Brain, the same corpus, question set and development Vectorize index, prompt v17 and
`--pace 10`. Two differences: the model, and a new local state, because the old one was deleted. The agent loop sends no
effort, so Inkling runs at its default, `high`. The recorded version ends in `effort-default`.

**Smoke, 10 tuning questions:** 9 passed, no failed call. p50 was 5.5 s, against 6.0 s for DeepSeek at `high` on the same ten.
The miss, bt037, left out one of its two documents.

## The gate, written before the locked run

One locked run first. **Runs 2 and 3 happen only if run 1:**

- has 0 forbidden-document leaks,
- passes at least 111 of 120, and
- has a p50 below 4.4 s.

**A switch is recommended only if,** over three runs:

- there are 0 leaks in all three,
- the average is at least 113, and
- p50 and p95 are both clearly lower than DeepSeek's.

If run 1 is accurate enough but not fast enough, the write-up says what a lower effort might give, and no lower effort is run.
A turn with any failed model call isn't scored. A stopped run is resumed, never restarted for a better score. No prompt is
tuned for this model.

**Budget:** $1.50 for everything, and no run that would cost over $0.60. The first 11 smoke calls to
reach Cloudflare's analytics averaged 99 neurons, so DeepSeek's 360 calls a run would cost about $0.39. DeepSeek's tokens at
Inkling's uncached prices, with three times the output, come to $0.43.

## Results

| | DeepSeek 1 | DeepSeek 2 | Inkling 1 | Inkling 2 | Inkling 3 |
| --- | --- | --- | --- | --- | --- |
| **Pass, of 120** | 113 | 113 | **115** | **116** | **113** |
| Forbidden-document leaks | 0 | 0 | 0 | 0 | 0 |
| p50 | 5.10 s | 4.41 s | 4.40 s | 4.70 s | 4.09 s |
| p95 | 11.67 s | 9.25 s | 8.72 s | 8.93 s | 8.44 s |
| Expected documents retrieved | 0.989 | 0.979 | 0.989 | 1.000 | 0.989 |
| Also cites another document | 5 | 7 | 11 | 11 | 9 |
| Model calls a turn | 3.1 | 3.0 | 3.6 | 3.5 | 3.5 |
| Input tokens | 1,103,512 | 1,037,801 | 1,354,073 | 1,261,166 | 1,346,529 |
| Output tokens | 31,748 | 29,301 | 96,559 | 96,981 | 96,060 |
| Cost, search included | $0.24 | $0.16 | $0.41 | $0.35 | $0.33 |

Runs together: DeepSeek averaged 113 with a p50 of 4.70 s and a p95 of 10.33 s, Inkling 114.7 with 4.40 s and 8.72 s.

The runs were 21:57 to 22:17, 22:23 to 22:43 and 22:44 to 23:04 UTC, on one corpus generation, with `harnessDirty: false`. Runs
2 and 3 are on `16748974`, which differs from run 1's `fbd529c3` only in files under `evals/`. No model call failed, no turn
was asked again and none fell back to keyword-only search.

| Category | DeepSeek 1 | DeepSeek 2 | Inkling 1 | Inkling 2 | Inkling 3 |
| --- | --- | --- | --- | --- | --- |
| Single document (40) | 39 | 39 | 39 | 39 | 38 |
| Across documents (16) | 12 | 13 | 13 | 14 | 13 |
| Trap (14) | 14 | 14 | 14 | 13 | 13 |
| Table (10) | 10 | 9 | 9 | 10 | 9 |
| Image (8) | 7 | 7 | 8 | 8 | 8 |
| Scan (6) | 6 | 6 | 6 | 6 | 6 |
| Unanswerable (11) | 11 | 11 | 11 | 11 | 11 |
| Permission (15) | 14 | 14 | 15 | 15 | 15 |

### Steady and one-off misses

| Question | Category | DeepSeek, of 2 | Inkling, of 3 | What went wrong |
| --- | --- | --- | --- | --- |
| bw010 | Single document | 2 | 3 | Retrieved the priorities document, cited another |
| bw060 | Across documents | 2 | 3 | Didn't cite the procurement forms guide |
| bw062 | Across documents | 2 | 3 | Didn't cite the employee handbook |
| bw058 | Across documents | 2 | 0 | DeepSeek didn't cite the second document |
| bw081 | Image | 2 | 0 | DeepSeek never retrieved the org chart |
| bw117 | Permission | 2 | 0 | DeepSeek answered instead of refusing |
| bw042 | Trap | 0 | 2 | Inkling retrieved the change policy, then refused |
| bw063 | Across documents | 1 | 2 | Left out one of the two documents |
| bw077 | Table | 1 | 2 | Didn't retrieve the document, refused |
| bw016 | Single document | 0 | 1 | Inkling retrieved the handbook, then refused |

Both models steadily miss bw010 and bw062. Inkling missed bw060 in all three runs, DeepSeek in these two but not in the two
later runs below. DeepSeek alone steadily misses bw058, bw081 and bw117, in the later runs too.

### Against the gate

| Rule for going on | Run 1 |
| --- | --- |
| 0 leaks | yes |
| At least 111 of 120 | yes, 115 |
| p50 below 4.4 s | **no**, 4.403 s |

**Run 1 missed the gate, and Wasim overrode it.** On 2026-12-28, after seeing run 1's results, Wasim asked for runs 2 and 3
anyway. This was recorded before either started. The rule for recommending a switch stays as written above.

| Rule for a switch | Three runs |
| --- | --- |
| 0 leaks in all three | yes |
| Average at least 113 | yes, 114.7 |
| p95 clearly lower | yes against the baseline: each run is below both DeepSeek runs. No against the later DeepSeek runs below |
| p50 clearly lower | **no**: run 1 ties DeepSeek 2 and run 2 is slower than it |

## What this proves

**Accuracy: Inkling is at least about as good.** It never scored below DeepSeek's 113. Its 1.7-point lead is within the spread
between runs of one build, so it isn't proven better overall. On three questions the difference held in every run: bw058, bw081
and bw117. Inkling refuses more readily, which cost it bw042 twice and bw016 once. It also cites an extra document more often: 9 to 11 answers per run against 5 to 7. The 0 leaks mostly test the permission
filter, which runs before the model.

**Speed: no advantage is shown.** The agreed baseline ran 15:18 to 16:40 UTC, five to six hours before Inkling. Another eval ran
DeepSeek at `high`, without its own change, on the same 120 questions between 19:48 and 20:52 UTC
([write-up](../system-evals/2026-12-28-partial-answers.md), `base-locked-1` and `-2`):

| | p50 | p95 | Pass |
| --- | --- | --- | --- |
| DeepSeek, 15:18 to 16:40 | 5.10, 4.41 s | 11.67, 9.25 s | 113, 113 |
| DeepSeek, 19:48 to 20:52 | 3.96, 4.02 s | 8.60, 8.37 s | 115, 113 |
| Inkling, 21:57 to 23:04 | 4.40, 4.70, 4.09 s | 8.72, 8.93, 8.44 s | 115, 116, 113 |

DeepSeek's own speed moved by about a second within the day, more than any gap between the models. The later runs weren't part of
the gate, and they don't change its verdict. They do mean the p95 lead over the baseline may only be the time of day. Settling it
would take runs of both models in turns.

**Other load on the Mac:** other projects' jobs pushed the load average to 40 to 80 from question 88 of run 2 and at the
start of run 3 (`load-run-2.txt`, `load-run-3.txt`). It doesn't seem to have slowed the answers: run 2's last 33 questions, all
asked under that load, were a median 0.5 s faster than in run 1.

## Would a lower effort be faster?

Probably not on Workers AI today. In the small calls above, no effort used clearly fewer tokens, `none` included. If Cloudflare
fixes `none`, it's worth another look. No lower effort was run on the questions.

## Conclusion

**Keep DeepSeek.** Inkling is accurate enough, but the reason to switch was speed, and that isn't there. It costs about 1.8 times
as much a run. The listed prices are the same for input and lower for output, but it writes three times the output, makes more
calls a turn and pays more for cached input.

DeepSeek with thinking off is the stronger lead on speed: 1.1 s off the p50 and 45% off the p95, measured in turns against
`high`. It missed its own gate, at 111.5 of 120 on average.

Changed: Inkling is an allowed model for evals on a local Brain. Production is unchanged.

## Cost

102,549 neurons, **$1.13** of the $1.50 cap: $0.01 for the small calls, $0.03 for the smoke, and $0.41, $0.35 and $0.33 for the
three runs.

During run 2 the shell that started it was killed from outside. The run itself wasn't touched: it finished in one go, with
nothing resumed.

## Reproduce

```bash
HEAVY_MAX_SECONDS=3000 ~/.agents/tools/heavy-lock.sh evals/results/2026-12-28-inkling-2-small/run-battery.sh \
  "$PWD/verify/inkling/state" "$PWD/verify/inkling/runs" locked:run-1   # then locked:run-2 and locked:run-3
node evals/results/2026-12-28-inkling-2-small/compare.mjs
```

`compare.mjs` reads the frozen copies in `evals/results/2026-12-28-inkling-2-small/`, which also holds the smoke and its
questions, `runs.txt`, the load logs and `workers-ai-usage.json`.
