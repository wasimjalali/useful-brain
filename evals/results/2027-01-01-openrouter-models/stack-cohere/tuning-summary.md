# stack-tuning, 2027-01-01

**50 of 50 asked: 48 right, 0 leaks, 4 of the 4 that must be refused.**

| Kind | Right | Asked |
| --- | --- | --- |
| single_doc | 24 | 24 |
| trap | 11 | 11 |
| cross_doc | 3 | 5 |
| table | 2 | 2 |
| image | 2 | 2 |
| scan | 2 | 2 |
| unanswerable | 4 | 4 |

Missed: bt037, bt039. Leaked: none.
Whole answer: p50 1.19 s, p95 2.39 s.
First words: with the whole answer, as the app shows nothing earlier (EARLY_PARAGRAPHS is off).
Model deepseek/deepseek-v4.1-flash-1214, configuration grounded-answer.v19|real-stack|300/30|0.70/0.30|emb-cohere/embed-5-fast|kw6|kr3|cb0.05|rr20|cohere/rerank-5-fast|floor0.354|top8|tc4|fts-stopword-or-v1|effort-high.
Answer key 37be246fe185907fabaffa45e47209bd, documents 037a0745570dd13968872caf74297bc020c98d79557473af96ab34ad1a7d213a, code 05a3604dbff5822df2bb4d97ff6e5ffbde4275b3.
Turns that weren't valid, because a call in them failed: 0, of which 0 had searched by keywords only. None of them is scored: none.
Vector search: exact, on this machine, not Vectorize.

| Model | Calls | Failed | Cost | Providers |
| --- | --- | --- | --- | --- |
| cohere/embed-5-fast | 199 | 0 | $0.0108 | Cohere |
| deepseek/deepseek-v4.1-flash-1214 | 121 | 0 | $0.0428 | Friendli |
| cohere/rerank-5-fast | 75 | 0 | $0.0051 | Cohere |

Spent by this step: $0.0586, counted from the replies, at most $0.40.
By the key's own count: $0.0159 by this step, $0.4888 in all, of $5.00 for all tests.
