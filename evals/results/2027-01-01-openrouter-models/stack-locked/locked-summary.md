# stack-locked, 2027-01-01

**120 of 120 asked: 117 right, 0 leaks, 26 of the 26 that must be refused.**

| Kind | Right | Asked |
| --- | --- | --- |
| single_doc | 40 | 40 |
| trap | 14 | 14 |
| cross_doc | 15 | 16 |
| table | 8 | 10 |
| image | 8 | 8 |
| scan | 6 | 6 |
| permission | 15 | 15 |
| unanswerable | 11 | 11 |

Missed: bw060, bw076, bw077. Leaked: none.
Whole answer: p50 1.30 s, p95 2.83 s.
First words: with the whole answer, as the app shows nothing earlier (EARLY_PARAGRAPHS is off).
Model deepseek/deepseek-v4.1-flash-1214, configuration grounded-answer.v19|real-stack|300/30|0.70/0.30|emb-cohere/embed-5-fast|kw6|kr3|cb0.05|rr20|cohere/rerank-5-fast|floor0.354|top8|tc4|fts-stopword-or-v1|effort-high.
Answer key 4b848cdb3d032b328c187f493e31fec2, documents 037a0745570dd13968872caf74297bc020c98d79557473af96ab34ad1a7d213a, code c3c4efe17a6dd8f85cd34addeb69640fd1b62d2a.
Turns that weren't valid, because a call in them failed: 0, of which 0 had searched by keywords only. None of them is scored: none.
Vector search: exact, on this machine, not Vectorize.

| Model | Calls | Failed | Cost | Providers |
| --- | --- | --- | --- | --- |
| cohere/embed-5-fast | 352 | 0 | $0.0109 | Cohere |
| deepseek/deepseek-v4.1-flash-1214 | 309 | 0 | $0.1183 | Friendli |
| cohere/rerank-5-fast | 228 | 0 | $0.0159 | Cohere |

Spent by this step: $0.1451, counted from the replies, at most $0.60.
By the key's own count: $0.1225 by this step, $0.7232 in all, of $5.00 for all tests.
