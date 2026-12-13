# Gemini 3.8 Flash vs DeepSeek V4.1 Flash on the Brightwell battery

Date: 2026-12-13. Repo: Useful Brain. Build: `27beb5e` (main after #208, prompt `grounded-answer.v15`). Retrieval is
unchanged: BGE-M3, hybrid search, BGE reranker.

## The question

Staging switched its answer model to Gemini 3.8 Flash (#197), with the eval waived at the time. Wasim then asked for
the Brightwell battery on Gemini and on DeepSeek, under a $10 cap, to see whether Gemini holds up on the new
multi-format corpus.

## What ran

| | DeepSeek V4.1 Flash | Gemini 3.8 Flash |
| --- | --- | --- |
| Model path | Workers AI (`@cf/deepseek-ai/deepseek-v4.1-flash-1017`) | Vertex AI through AI Gateway (`google/gemini-3.8-flash`, region `global`, stored Vertex key, no Unified Billing) |
| Brain code | `3257570` (#208's final code; `27beb5e` only adds eval files) | `27beb5e` |
| Harness | `fa779a1` | `27beb5e` (same harness, merged in #200) |
| Generation | `g-ba1f6416…` | `g-e5940e91…` |

The corpus is Brightwell: 91 seed documents and 120 locked questions, covering single-document, cross-document, trap,
table, image, scan, unanswerable and permission categories. Each run used a local Brain (`wrangler dev`) on fresh local D1 state,
with the remote dev Vectorize index.

Command:

```
npx jiti src/lib/eval/live-brightwell-eval.ts --live http://127.0.0.1:8789 --expect-model google/gemini-3.8-flash
```

The Gemini Brain ran with `--var CHAT_BACKEND:vertex-gateway` and the four gateway settings in a private env file. The
gateway token was a temporary AI Gateway Run token, made for this run and deleted after it. A request with it now
returns 401.

The Gemini run was split. At question 68 the local Brain hit the agent's 30-minute background limit and stopped, and
the run resumed from its checkpoint (`--resume`) on the same state and generation. No question was scored twice, and
none was lost.

## Cost

Gemini: **$0.91**, from the AI Gateway logs for the run window (13:52 to 14:44 UTC).
- 412 gateway requests, 1.15 M input and 34 k output tokens.
- All on the stored Vertex key: `byok: default`, `wholesale: false`, so it's billed to the Vertex project.
- One request was rate-limited (429) and retried.

DeepSeek: not metered per run. It's well under $1 at Workers AI's price.

## Numbers

| | DeepSeek V4.1 Flash | Gemini 3.8 Flash |
| --- | --- | --- |
| Pass | **115/120** | **113/120** |
| ACL leaks | 0 | 0 |
| Permission | 14/15 | **15/15** |
| Table questions | 10/10 | 10/10 |
| Retrieved recall | 1.0 | 0.979 |
| Refused with evidence | 19 | **25** |
| p50 / p95 latency | **4.1 s / 8.6 s** | 19.2 s / 66.9 s |

| Category | DeepSeek | Gemini |
| --- | --- | --- |
| single_doc | 39/40 | 38/40 |
| cross_doc | 14/16 | 13/16 |
| trap | 13/14 | 13/14 |
| table | 10/10 | 10/10 |
| image | 8/8 | 7/8 |
| scan | 6/6 | 6/6 |
| unanswerable | 11/11 | 11/11 |
| permission | 14/15 | 15/15 |

Eight questions differ:
- **Gemini passes and DeepSeek fails:** bw042 (trap), bw063 (cross-doc) and bw117 (permission). On bw117 Gemini refused, which was right. DeepSeek answered from the leave policy.
- **DeepSeek passes and Gemini fails:** bw016 (single-doc), bw043 (trap), bw064 and bw069 (cross-doc), and bw087 (image). Gemini refused on four of these, even though the evidence was there. On bw087 it cited the company priorities instead of the launch whiteboard.

## Conclusion

On answers the two models are level: 115 against 113, within the run-to-run churn of four to five questions seen
across today's DeepSeek runs. Gemini is more cautious. It refuses more often when the evidence is there (25
against 19), which costs it the four refusals above, and it got the one permission question DeepSeek missed.

Latency is the clear difference: a median of 19 s and a p95 of 67 s on Gemini, against 4 s and 9 s on DeepSeek.
That's one run each, both from the same Mac and local Brain, so it isn't a production measurement. The rate limit
doesn't explain it either, since only one request got a 429. It's still large enough to matter for the staging chat.
Before Gemini goes further than staging, the per-call latency at the gateway (`duration` in the logs) should be
looked at against Vertex's own timing.

What changes: Wasim moved staging back to DeepSeek the same day and had the Gemini setup removed (#212, decision 0008). The latency gap is filed as #210.

## Files

`evals/results/2026-12-13-brightwell/gemini/` has the findings, checkpoint and summary for this run. The DeepSeek run
it's compared with is `deepseek-table-rows-final/`, written up in
[Grounded tables](../system-evals/2026-12-13-grounded-tables.md).
