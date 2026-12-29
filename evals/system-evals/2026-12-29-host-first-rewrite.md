# Host-first search with a rewrite: faster at the median, and one answer short

**The gate was missed, so nothing ships and `FIRST_SEARCH` stays `model`.** Host mode searches a first question as
asked. This try also had the model write its own query when that search came back thin (#448). On the 100 tuning
questions, host mode got one more right than model mode in pair 1 and one fewer in pair 2. The gate said not lower in
any pair. Pair 3 and the locked runs didn't run.

## Why December's host mode lost answers

From the frozen results of [2026-12-19](2026-12-19-host-first-search.md), three questions failed in both host runs and
passed in both model runs:

- **bw076 and bw083:** the question as asked returned no passage, and the model refused instead of searching again.
- **bw063:** host mode retrieved both documents and cited one. That search wasn't thin, so this change doesn't target it.

## What was tried

When the host's search is thin, the model's first call reads the question alone, as in `model` mode, so it writes its
own query. Its later calls read the host's hits too. The host's search spends none of the model's budget.

**Thin:** fewer documents scoring at least 0.05 on the reranker than the question needs, which is one, or two when it
asks for several facts. A free check on the 100 tuning questions, searched as asked: 13 are thin, and they hold 8 of the
14 whose search missed a needed document (`thin-rule.txt`). At a relevance floor of 0.005 to 0.05 the same 13 are thin.

## What ran

2026-12-29, 16:14 to 17:50 UTC, on commit `0417706f` (`76c5088d` plus `app-and-harness.patch`): a local Brain, DeepSeek
V4.1 Flash 1214 at high effort, relevance floor 0.05, early paragraphs on in both modes to time the first word. The 50
tuning and 50 two-document questions, one run at a time, the order balanced inside each pair and flipped between pairs.
No run stopped.

**Gate, fixed before any run:** right answers not lower in any pair, p50 to the full answer at least 0.8 s faster, 0
leaks. A miss stops the runs.

| | model-1 | host-1 | model-2 | host-2 |
| --- | --- | --- | --- | --- |
| Right | 98 | 99 | 99 | **98** |
| Leaks | 0 | 0 | 0 | 0 |
| Full answer p50 | 4.17 s | 3.08 s | 4.08 s | 2.93 s |
| Full answer p90 | 6.35 s | 6.58 s | 6.72 s | 7.43 s |
| First word p50 | 3.63 s | 2.73 s | 3.59 s | 2.58 s |
| First word p90 | 5.82 s | 5.97 s | 6.33 s | 6.75 s |
| Model calls a turn | 2.80 | 1.96 | 2.78 | 1.98 |
| Thin searches | - | 13 | - | 13 |

- **Right answers:** 197 of 200 in each mode. Pair 1 passed; **pair 2 missed**, 98 against 99.
- **p50:** 1.08 s and 1.15 s faster, which passes.
- **p90:** 0.23 s and 0.71 s slower. The thin questions cost it: they pay for the host's search and the model's as well.
  They were 0.74 s slower at the median, and 5 and 6 of the 10 slowest host turns were thin.
- **Leaks:** 0. The tuning sets name no forbidden documents, so `score.ts` counts any retrieved document the asker may
  not read.

**Cost:** about $0.70, an estimate: 990 DeepSeek calls, warm-ups included, at the cost per call of the whole-answers runs
earlier that day ($0.22 for 305 calls). It wasn't read from Cloudflare's analytics. The cap was $3.

## The questions that moved

| Question | model-1 | host-1 | model-2 | host-2 |
| --- | --- | --- | --- | --- |
| b2047 (thin) | fail | fail | pass | fail |
| bt037 (thin) | pass | pass | pass | fail |
| b2037 | fail | pass | fail | pass |

- **b2047, how quickly Legal answers on a press release:** the rewrite ran and its queries missed too. In host-2 the
  model's two press release queries found one passage, from another policy, then none. It stopped with one search
  unused and said a part wasn't found. model-2 passed on a differently worded fourth query, "press release review Legal
  approval turnaround business days". This is the weak passage of #431: only some wordings lift it over the floor.
- **bt037, a $20,000 subscription outside the budget:** the rewrite folded two topics into one query. The other three
  runs searched for unbudgeted spend on its own and got the budget document's "Spending Rules", which holds the CFO
  rule. host-2 asked for "purchase approval thresholds sign-off authority software subscription not in budget", then
  for the general approval path. It got the budget document, but only its "Department Budget Structure" section. The
  answer took the CFO rule from the purchasing policy, which the key doesn't accept for it.
- **b2037, the payday during parental leave in Dublin:** host mode passed twice and model mode failed twice. After
  reading the host's hits, the model searched for Dublin's payroll schedule and found the payroll document, which model
  mode never retrieved.

## Conclusion

Host mode with a rewrite is about 1.1 s faster at the median, and it missed the gate. A rewrite gives the model a second
chance at a good query, not a good query: both losses in pair 2 came after one. Two pairs can't tell a one-answer
difference from chance in either direction, so they don't show that host mode is as accurate either.

The rule was picked on the same 100 questions it was measured on, so its thin rate and its catches are a best case. The
locked questions, where December's losses were, weren't asked.

## What to try next

- **Together with the lower relevance floor of #538 (0.035), if it lands.** b2047's passage scores 0.046 in the host's
  own search, so that floor would hand it to the model. The rule's 0.05 is separate, so the search stays thin and the
  model still writes its own query first. This needs new runs: every search returns more at a lower floor.
- **On fresh questions,** written without looking at the rule, with a gate and a number of pairs that can tell one
  answer from noise.
- **The slower p90:** let the model's own search run beside the host's instead of after it. That spends a model call on
  every first question, so measure its cost too.

## Start again from here

`app-and-harness.patch` applies to `76c5088d`. It holds the rewrite, the tests and the eval's switch: a request field,
`evalFirstSearch`, that Brain refuses outside loopback identity. `run.sh` builds that checkout itself.

```
HEAVY_MAX_SECONDS=10800 ~/.agents/tools/heavy-lock.sh evals/results/2026-12-29-host-first-rewrite/run.sh 1 2
npx jiti evals/results/2026-12-29-host-first-rewrite/score.ts evals/results/2026-12-29-host-first-rewrite/runs 1 2
```

`run.sh`, `score.ts` and `thin-rule.ts` were changed after the runs, only to apply the patch, read gzipped files and
carry the rule themselves. The scores are the same before and after.
