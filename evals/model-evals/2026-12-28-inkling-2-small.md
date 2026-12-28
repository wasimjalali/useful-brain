# Inkling 2 Small as the answer model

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
