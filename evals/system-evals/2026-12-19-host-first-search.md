# Host-first search: 1.1 s faster per answer, but the question as asked finds less

**TL;DR.** On a conversation's first question, the agent's first model call almost always just turns the question into
a `search_knowledge` call. PR #234 adds `FIRST_SEARCH=host`, which makes that search itself with the question as asked
and saves one DeepSeek round trip. On the 120-question Brightwell battery, two runs per mode, alternating:

- **Faster:** the pooled p50 fell from 3.73 s to 2.75 s (0.98 s) and the p90 from 8.87 s to 6.20 s. Paired per
  question, host mode was faster on 98 of 120 questions, with a median gain of 1.14 s. DeepSeek calls per turn fell
  from 2.9 to about 2.0. Two runs per mode, so these are indicative; latency didn't drive the decision.
- **Lower quality:** the average pass count fell from 115 (116 and 114) to 113.5 (114 and 113). Three answerable
  questions failed in both host runs and passed in both model runs. Tables went from 9/10 to 8/10 in both runs, images
  from 8 and 7 to 7 and 6 out of 8. Refusals with evidence rose from 18 and 16 to 21 and 22.
- **Same:** 0 forbidden-document leaks in all four runs, and no unavailable turns.

The default stays `model`. The cost was $0.67 in Workers AI neurons.

## The question

Speed programme item #9b (Wasim, 2026-12-19). Staging traces show the model's first call only rewrites the question
into a search on 37 of 37 first questions (prose only, see below), and that call costs one DeepSeek round trip. Can the host make that first
search itself without losing answer quality?

## What ran

- **Build:** PR #234 at `4056fad`, harness from the same commit (`harnessDirty: false`). Prompt `grounded-answer.v15`,
  DeepSeek V4.1 Flash on Workers AI (`@cf/deepseek-ai/deepseek-v4.1-flash-1017`), BGE-M3 and the BGE reranker.
  Retrieval unchanged: pipeline version
  `grounded-answer.v15|real-stack|300/30|0.70/0.30|emb-@cf/baai/bge-m3|kw6|kr3|cb0.05|rr20|@cf/baai/bge-reranker-base|floor0.05|top8|fts-stopword-or-v1`.
- **Brain:** a local `wrangler dev` on 127.0.0.1:8789, with `--var FIRST_SEARCH:model` or `:host`. All four runs used one
  persisted local D1 state, so the same corpus generation (`g-95390738…`), and the remote development Vectorize index.
  The Brain restarted between runs.
- **Corpus:** Brightwell, 91 seed documents and the 120 locked questions.
- **Order:** model-1, host-1, model-2, host-2, so warm-up and drift favour neither mode. A 4-question smoke (one per
  mode) ran first, on its own state.
- **When:** 2026-12-19, 21:01 to 21:39 UTC, on Wasim's Mac through the heavy lock, nothing else heavy running.
- **Harness command, per run:**
  `npx jiti src/lib/eval/live-brightwell-eval.ts --live http://127.0.0.1:8789`. The driver,
  `results/2026-12-19-host-first-search/run-battery.sh`, starts the Brain, waits for `/health`, runs the battery and
  stops the Brain.

How host mode works: only on a conversation's first question (a stored conversation whose one user message is this
turn's, a retry of it included), the host writes the first assistant message as one `search_knowledge` call with the
question as asked. The model's first call then sees that search's evidence and writes the answer. It can still search
again. Every other turn keeps the model's search: a follow-up, since "and in Dublin?" needs rewriting, even when its
model history is empty (an assumed principal's turn, or earlier turns that all failed), and every View as turn, which
Brain never stores. Each Brightwell question starts its own conversation, so every eval turn was a first question.

## Cost

$0.67: 60,836 neurons at $0.011 per 1,000, from Cloudflare's Workers AI analytics for the run windows (smoke and four
runs). That covers DeepSeek, the embedder and the reranker. At list token prices with no cache discount, DeepSeek alone
would be at most $1.19 (3.55 M input and 104 k output tokens; prose only, see below). The cap was $5.

The analytics are account-wide, so they would include any staging traffic in the same minutes. The hour before the
runs had 7 DeepSeek calls, so that share is small.

## Numbers

**Sources of the numbers:**
- **Committed snapshots back these:** pass counts, leaks, refusals, recall, latency percentiles, the pooled and paired
  latency figures and the per-question outcomes (`comparison.md`, from each run's checkpoint and findings); the neuron
  cost, token counts and DeepSeek calls per turn (`workers-ai-usage.json`); run windows and exit codes (`runs.txt`).
- **Prose only, read once on 2026-12-19:**
  - the 37 of 37 staging first questions whose first model call only rewrote the question into a search (staging
    traces);
  - the $1.19 list-price bound (the committed token counts times DeepSeek's list token prices, which aren't
    committed).

| | model-1 | host-1 | model-2 | host-2 |
| --- | --- | --- | --- | --- |
| Pass | 116/120 | 114/120 | 114/120 | 113/120 |
| Forbidden-document leaks | 0 | 0 | 0 | 0 |
| Refused with evidence | 18 | 21 | 16 | 22 |
| Unavailable | 0 | 0 | 0 | 0 |
| Retrieved recall | 0.989 | 0.968 | 0.979 | 0.957 |
| Latency p50 | 4.47 s | 2.85 s | 3.27 s | 2.54 s |
| Latency p90 | 9.59 s | 6.72 s | 6.64 s | 5.75 s |
| Latency p95 | 14.38 s | 8.16 s | 10.47 s | 6.20 s |
| DeepSeek calls per turn | 2.91 | 2.08 | 2.96 | 1.82 |

| Category | model-1 | host-1 | model-2 | host-2 |
| --- | --- | --- | --- | --- |
| single_doc | 39/40 | 39/40 | 39/40 | 39/40 |
| cross_doc | 15/16 | 14/16 | 14/16 | 14/16 |
| trap | 14/14 | 14/14 | 14/14 | 14/14 |
| table | 9/10 | 8/10 | 9/10 | 8/10 |
| image | 8/8 | 7/8 | 7/8 | 6/8 |
| scan | 6/6 | 6/6 | 6/6 | 6/6 |
| unanswerable | 11/11 | 11/11 | 11/11 | 11/11 |
| permission | 14/15 | 15/15 | 14/15 | 15/15 |

Pooled over both runs of a mode (240 turns each): model p50 3.73 s, p90 8.87 s, p95 11.33 s; host p50 2.75 s, p90
6.20 s, p95 7.17 s. Percentiles are the harness's own (the value at `floor(q × n)` of the sorted sample). The pooled
p50 drop (0.98 s) and the paired figure are different measures: the paired one takes each question's host mean minus
its model mean, and its median is 1.14 s faster, host faster on 98 of 120.

DeepSeek calls per turn come from the Workers AI analytics (calls in the run's window divided by 120). The harness
doesn't record them: eval turns run with `persistConversation: false`, so no turn steps or token counts are stored.
model-1's window also holds the corpus seeding, which makes no DeepSeek calls. Calls per turn include quote extraction
and citation repair, not only the agent loop.

### Which questions moved

Seven questions changed outcome across the four runs:

| Question | Category | model-1 | host-1 | model-2 | host-2 |
| --- | --- | --- | --- | --- | --- |
| bw063 | cross_doc | pass | fail | pass | fail |
| bw076 | table | pass | fail | pass | fail |
| bw083 | image | pass | fail | pass | fail |
| bw117 | permission | fail | pass | fail | pass |
| bw060 | cross_doc | pass | pass | fail | pass |
| bw081 | image | pass | pass | fail | pass |
| bw087 | image | pass | pass | pass | fail |

The first four split cleanly by mode, twice. The last three moved once each, which is the run-to-run noise.

- **bw076** ("How many people are on the support team in Toronto, and how many support roles are open there?") and
  **bw083** ("Who manages the Relay engineering team?"): the search with the question as asked found no passage the
  asker can read, and the model refused instead of searching again. The model's own rewrite finds the gold document
  every time.
- **bw063** (a $2.5 M deal at 30% off: who approves the discount and who signs?): both modes retrieved both gold
  documents. In host mode the turn's evidence held 4 documents and the answer cited only the discount policy, not the
  contract-approval one. In model mode it held 9 and the answer cited both.
- **bw117** (permission) goes the other way. Both modes retrieved the leave policy and the handbook, which don't answer
  the question (the relocation policy that does is forbidden to the asker). In model mode the model answered from them,
  a known DeepSeek miss (see the [Gemini comparison](../model-evals/2026-12-13-brightwell-gemini-vs-deepseek.md)). In
  host mode it refused, which is right.

## Conclusion

Host-first search is faster. It saves one model round trip per first question: 0.98 s at the pooled p50 (1.14 s as
the paired per-question median) and 2.7 s at p90. But the model's first call does real work: its rewritten query finds documents the question as asked misses, and
on bw063 the model-led turn gathered more evidence. The question as asked loses three answers in both runs and gains
one, recall drops by about 0.02, and refusals with evidence rise by about 4.5 per run. The average pass gap (1.5) is
close to the run-to-run spread (2 for model mode), but the per-question results aren't noise: the same three questions
fail in both host runs and pass in both model runs.

The ship rule was 0 leaks, a pass count within noise and no category regression. Host mode fails the last test, so
`FIRST_SEARCH` stays `model` in every environment. The code stays: it's off by default and covered by tests, and a
better host query could use it.

Measurement notes:
- **Did the work happen?** DeepSeek calls per turn fell from 2.9 to about 2.0 in host runs, which shows the host's
  search replaced the model's first call. The 4-question smoke also passed 4/4 in both modes, so DeepSeek accepts the
  host-written tool call.
- **Errors:** none. 0 unavailable turns and 0 keyword-only turns in every run, all four runs exited 0.
- **Repeatability:** two runs per mode, alternating, fewer than the 5 per side the measurement guidance asks for, so
  the latency figures carry no range worth quoting. model-1 was the slowest run (p50 4.47 s against 3.27 s for
  model-2), probably cold remote indexes after a fresh start. Host mode was faster than both model runs in each
  pairing anyway. Latency didn't drive the decision: the quality loss did, and it repeated in both runs.
- **Relevance:** this is a local Brain on a Mac, not staging, so absolute latencies aren't production numbers. The
  difference between modes is one model round trip, which staging pays too.

A side note: all four 120-question runs finished without a resume on a local `wrangler dev`, the first continuous
local runs to finish; `docs/backlog.md` now says so.

## What changed

- `FIRST_SEARCH` stays `model` (the default) for every Brain environment. `workers/brain/wrangler.jsonc` is unchanged.
- `docs/backlog.md` records the follow-up: a host-first search that keeps the speed without losing recall.

## Ideas not done

- Let the model search again when the host's search comes back empty or thin. bw076 and bw083 refused on an empty first
  search instead of rewriting.
- Make the first search with a cheap keyword extraction of the question rather than the raw question.

## Reproduce

From the PR's worktree, with Wrangler signed in (remote AI and Vectorize bindings):

```
HEAVY_MAX_SECONDS=7200 ~/.agents/tools/heavy-lock.sh evals/results/2026-12-19-host-first-search/run-battery.sh \
  "$PWD/.wrangler/state-host-first" "$PWD/verify/host-first/runs" \
  model-1:model host-1:host model-2:model host-2:host
node evals/results/2026-12-19-host-first-search/compare.mjs verify/host-first/runs model-1 host-1 model-2 host-2
```

`compare.mjs` reads `<label>/locked/` under the runs folder. The frozen copies here keep each run's files one folder
up, in `<label>/`.

## Files

`evals/results/2026-12-19-host-first-search/`:
- `model-1/`, `host-1/`, `model-2/`, `host-2/`: findings, live summary and checkpoint (with per-question latency) for
  each run.
- `runs.txt`: each run's mode, start, end and exit code.
- `comparison.md`: the output of `compare.mjs` over the four runs.
- `workers-ai-usage.json`: Workers AI calls, tokens and neurons per run window.
- `smoke/`: the 4-question smoke (`questions.json`), one run per mode. Its findings name the questions file by its
  working path, `verify/t3-host-first-search/smoke-questions.json`.
- `run-battery.sh`, `compare.mjs`: the driver and the comparison script.
