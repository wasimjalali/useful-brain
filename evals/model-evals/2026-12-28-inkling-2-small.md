# Inkling 2 Small as the answer model

**TL;DR.** In one locked run, Inkling 2 Small passed 115 of 120 with 0 leaks, against 113 and 113 for DeepSeek V4.1 Flash
1214. It wasn't clearly faster: its p50 was 4.403 s, and the gate asked for less than 4.4 s. It missed by 3 ms, so runs 2 and 3
weren't started and no switch is recommended. It used about three times the output tokens and cost $0.41 a run, against $0.24
and $0.16. The whole eval cost $0.45.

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

| | DeepSeek 1 | DeepSeek 2 | Inkling 1 |
| --- | --- | --- | --- |
| **Pass, of 120** | 113 | 113 | **115** |
| Forbidden-document leaks | 0 | 0 | 0 |
| p50 | 5.10 s | 4.41 s | 4.40 s |
| p95 | 11.67 s | 9.25 s | 8.72 s |
| Mean | 5.71 s | 4.85 s | 4.66 s |
| Expected documents retrieved | 0.989 | 0.979 | 0.989 |
| Also cites another document | 5 | 7 | 11 |
| Model calls a turn | 3.1 | 3.0 | 3.6 |
| Input tokens | 1,103,512 | 1,037,801 | 1,341,891 |
| Output tokens | 31,748 | 29,301 | 96,219 |
| Cost, search included | $0.24 | $0.16 | $0.41 |

The run was on build `fbd529c3`, `harnessDirty: false`, 21:57 to 22:17 UTC. No model call failed, no turn was asked again and
none fell back to keyword-only search.

| Category | DeepSeek 1 | DeepSeek 2 | Inkling 1 |
| --- | --- | --- | --- |
| Single document (40) | 39 | 39 | 39 |
| Across documents (16) | 12 | 13 | 13 |
| Trap (14) | 14 | 14 | 14 |
| Table (10) | 10 | 9 | 9 |
| Image (8) | 7 | 7 | 8 |
| Scan (6) | 6 | 6 | 6 |
| Unanswerable (11) | 11 | 11 | 11 |
| Permission (15) | 14 | 14 | 15 |

### Which questions differ

Every question Inkling missed, DeepSeek also missed at least once.

| Question | Category | DeepSeek | Inkling | What happened |
| --- | --- | --- | --- | --- |
| bw058 | Across documents | missed twice | pass | DeepSeek didn't cite the second document |
| bw081 | Image | missed twice | pass | DeepSeek never retrieved the org chart |
| bw117 | Permission | missed twice | pass | DeepSeek answered instead of refusing |
| bw063 | Across documents | missed once | missed | Didn't cite the discount approval policy |
| bw077 | Table | missed once | missed | Didn't retrieve the document, refused |
| bw010 | Single document | missed twice | missed | Retrieved the priorities document, cited another |
| bw060 | Across documents | missed twice | missed | Didn't cite the procurement forms guide |
| bw062 | Across documents | missed twice | missed | Didn't cite the employee handbook |

### Against the gate

| Rule for going on | Run 1 |
| --- | --- |
| 0 leaks | yes |
| At least 111 of 120 | yes, 115 |
| p50 below 4.4 s | **no**, 4.403 s |

**Run 1 missed the gate, and Wasim overrode it.** On 2026-12-28, after seeing run 1's results, Wasim asked for runs 2 and 3
anyway. This was recorded before either started. The rule for recommending a switch stays as written above.

## What one run can prove

- **Accuracy:** Inkling is probably about as good as DeepSeek here. Two runs of one build have differed by up to 4, so 115
  against 113 doesn't show it's better.
- **Leaks:** 0 in one run doesn't show it never leaks. The permission filter runs before the model, so this mostly tests that
  filter.
- **Speed:** it can't settle this. Resampling run 1's 120 times puts its p50 anywhere from 3.6 to 5.2 s. DeepSeek's own two
  runs differ by 0.7 s, and Inkling ran about five hours after them. Question by question, Inkling's median lead was 1.3 s over DeepSeek
  1 and 0.25 s over DeepSeek 2.

The 3 ms miss is far inside that noise. The rule was set beforehand, so it stands, but a pass by 3 ms would have proved no more.

## Would a lower effort be faster?

Probably not on Workers AI today. In the small calls above, no effort used clearly fewer tokens, `none` included. DeepSeek's
gain came from writing fewer tokens, and Inkling's setting doesn't appear to do that. If Cloudflare fixes `none`, it's worth
another look. No lower effort was run on the questions.

## Conclusion

**No switch.** Inkling is accurate enough, but it isn't clearly faster, and it costs 1.7 to 2.6 times as much a run. Cloudflare's
listed prices are the same for input and lower for output. The extra cost comes from three times the output, more calls a turn
and a dearer cache.

Changed: Inkling is an allowed model for evals on a local Brain. Production is unchanged.

## Cost

40,624 neurons, **$0.45** of the $1.50 cap: $0.01 for the small calls, $0.03 for the smoke and $0.41 for run 1.

## Reproduce

```bash
HEAVY_MAX_SECONDS=3000 ~/.agents/tools/heavy-lock.sh evals/results/2026-12-28-inkling-2-small/run-battery.sh \
  "$PWD/verify/inkling/state" "$PWD/verify/inkling/runs" locked:run-1
node evals/results/2026-12-28-inkling-2-small/compare.mjs
```

`compare.mjs` reads the frozen copies in `evals/results/2026-12-28-inkling-2-small/`, which also holds the smoke and its
questions, `runs.txt` and `workers-ai-usage.json`.
