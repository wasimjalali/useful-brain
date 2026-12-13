# Grounded tables: answers keep their Markdown tables without losing accuracy

Date: 2026-12-13. Repo: Useful Brain. PR #202 (fixes #198 and #206). Model: DeepSeek V4.1 Flash
(`@cf/deepseek-ai/deepseek-v4.1-flash-1017`). Prompt `grounded-answer.v14` on both builds; retrieval unchanged.

## The question

Live QA on staging (2026-12-13, comment on #193) caught two broken table answers. A closure-days answer came back as a stray
fragment ("Patrick's Day |"), and a leave answer showed one table per row. The cause was grounding, not rendering. The
grounding check validates each blank-line paragraph against the cited text, as prose. A table's pipes and delimiter
row never match prose, so a table either failed and fell back, or the verbatim-quote salvage cut a fragment out of it.

PR #202 teaches grounding to check a table as a table: every header must bind to exactly one source column, and every
row must be one whole source row under those columns. A table split across two chunks borrows its header only from
the chunk directly before it (same document, section and index generation). The question for this eval: does the
change cost anything on the full Brightwell battery?

## What ran

| | Baseline | Grounded tables |
| --- | --- | --- |
| Brain build | `main` at the time (before #202) | `fix/grounded-tables` at `5e5fdf6` |
| Harness | `c96a3b6` (pre-review harness: no `citedOther` or digests) | `fa779a1` (the harness merged in #200) |
| Index generation | `g-d74471eb…` | `g-b9078939…` |
| Corpus | Brightwell, 91 seed documents, 120 locked questions | same |

Both runs used a local Brain (`wrangler dev`, fresh local D1 state, the remote dev Vectorize index) and Workers AI for
the model, embeddings and reranker. Command:
`npx jiti src/lib/eval/live-brightwell-eval.ts --live http://127.0.0.1:8789`.

Cost: two 120-question runs on Workers AI with DeepSeek V4.1 Flash, plus about 10 probe turns. It wasn't metered per
run. At this model's price, a battery is well under $1.

## Numbers

| | Baseline | Grounded tables |
| --- | --- | --- |
| Pass | **114/120** | **114/120** |
| Table questions | 10/10 | 10/10 |
| ACL leaks (forbidden doc retrieved or cited) | 0 | 0 |
| Retrieved recall | 0.989 | 0.989 |
| Refused with evidence | 19 | 17 |
| Vector-degraded turns | 0 | 0 |
| p50 / p95 latency | 3.5 s / 7.9 s | 3.7 s / 10.1 s |

| Category | Baseline | Grounded tables |
| --- | --- | --- |
| single_doc | 38/40 | 39/40 |
| cross_doc | 13/16 | 14/16 |
| trap | 14/14 | 14/14 |
| table | 10/10 | 10/10 |
| image | 8/8 | 7/8 |
| scan | 6/6 | 6/6 |
| unanswerable | 11/11 | 11/11 |
| permission | 14/15 | 13/15 |

Four questions changed, two each way. None of the four answers is a table:

- **bw016 and bw058:** fail on main, pass on #202.
- **bw081** ("Who does the CISO report to?"): this run never retrieved the org chart (main's run did, at rank 4), so it
  answered from the privacy policy. That's a retrieval miss that depends on the model's search wording, not grounding.
  Two probe turns after the run: one refused, one answered from the privacy policy again.
- **bw099** (corporate-card pre-approval, asked by a user who can't read the card policy): the forbidden document was
  never retrieved, so it isn't a leak. The model answered from the onboarding guide's purchasing table. Two probe
  turns after the run both refused correctly.

The other failures match on both builds: bw010, bw060, bw062 and bw117.

## Conclusion

No measurable change on the battery: 114/120 on both builds, the same failures apart from two swaps each way, all
of them model or retrieval variance in prose answers. The p95 latency rose from 7.9 s to 10.1 s. That's one run each,
and the median moved 0.2 s, so it isn't evidence of a slowdown. A known Medium from review: `completeProseCitations`
re-parses chunks for each paragraph (0.87 s at 60 chunks with 12 tables), left to the backlog.

What changed in the product: on a local Brain at `5e5fdf6`, the leave question that QA flagged returns one cited table
with its header. DeepSeek's draft for the closure question put a 5-column header over 7-cell rows, which would show
Denver's figures under "Dublin". #202 correctly refuses that table and the answer falls back to prose. On staging
(main), a closure answer was cut down to the fragment QA saw.

## Follow-up: #208, prompt v15 and copied rows

Live QA on staging after the merge still FAILED on tables. Staging runs Gemini 3.8 Flash, and the agent prompt told it
to cite each copied row in its own paragraph. Each of these answers grounded, and none showed as one table:
- leave rows without their header, stored as one line of pipes;
- seven one-row tables for the closure days;
- the raw lines of the OCR'd calendar, cut at the chunk boundary.

#208 asks for one Markdown table in prompt v15. It also rebuilds rows copied from one cited table as that table
under the source's header, and joins one-row tables under one header. Each rewrite must pass the same table check.

Same battery, same model, build `15a8aba`, harness `fa779a1`, generation `g-82feb089…`:

| | #202 (v14) | #208 (v15) |
| --- | --- | --- |
| Pass | 114/120 | **114/120** |
| Table questions | 10/10 | 10/10 |
| ACL leaks | 0 | 0 |
| Retrieved recall | 0.989 | 0.979 |
| Refused with evidence | 17 | 18 |
| p50 / p95 latency | 3.7 s / 10.1 s | 4.5 s / 10.0 s |

Two questions changed. bw016 went from pass to fail (refused), and it failed on main too. bw099 went from fail to pass.
The other failures are the same as before. The p50 rose 0.8 s. The Mac was running another heavy job's lock window
during this run, and the p95 didn't move, so this one run isn't evidence of a slowdown.

After round 2 of the review (`3257570`: stricter header and label rules, no prompt change), the battery ran
once more on a fresh Brain (generation `g-ba1f6416…`). It scored **115/120**, with tables 10/10, 0 leaks, recall
1.0, 19 refused with evidence, and p50 / p95 4.1 s / 8.6 s. Five questions changed against the `15a8aba` run:
bw016, bw060 and bw081 now pass, and bw042 and bw063 now fail. That's the same churn seen between every run
today, with no table answer among them.

The three QA questions, asked on the same local Brain after the run (DeepSeek), each came back as one cited table
with its header:
- leave by office, plus the carry-over sentence;
- the 14 Dublin closure days, with rows from both chunks of the calendar;
- P1 targets.

Gemini couldn't be checked locally (no gateway settings on this Mac), so staging QA after the merge is the check
for it.

## Files

`evals/results/2026-12-13-brightwell/`:

- `deepseek-main/`: baseline findings, checkpoint and summary.
- `deepseek-grounded-tables/`: the same three files for the #202 run.
- `deepseek-table-rows/`: the same three files for the #208 run (v15, `15a8aba`).
- `deepseek-table-rows-final/`: the run on #208's final code (`3257570`).
