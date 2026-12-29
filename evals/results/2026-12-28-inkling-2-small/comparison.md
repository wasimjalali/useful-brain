# Comparison (made by compare.mjs)

|  | DeepSeek 1 | DeepSeek 2 | Inkling 1 | Inkling 2 | Inkling 3 |
| --- | --- | --- | --- | --- | --- |
| Pass | 113/120 | 113/120 | 115/120 | 116/120 | 113/120 |
| Forbidden-document leaks | 0 | 0 | 0 | 0 | 0 |
| Unavailable | 0 | 0 | 0 | 0 | 0 |
| Keyword-only turns | 0 | 0 | 0 | 0 | 0 |
| Retrieved recall | 0.989 | 0.979 | 0.989 | 1.000 | 0.989 |
| Refused with evidence | 20 | 17 | 20 | 21 | 21 |
| Also cites another document | 5 | 7 | 11 | 11 | 9 |
| p50 ms | 5104 | 4409 | 4403 | 4704 | 4086 |
| p95 ms | 11670 | 9254 | 8722 | 8929 | 8436 |
| Slowest ms | 15220 | 11836 | 12167 | 12451 | 9986 |

Inkling 1 was faster than DeepSeek 1 and 2 on 88 and 66 of the 120 questions.
Inkling 2 was faster than DeepSeek 1 and 2 on 84 and 72 of the 120 questions.
Inkling 3 was faster than DeepSeek 1 and 2 on 90 and 78 of the 120 questions.

## Each model's runs together

|  | Average pass | p50 ms | p95 ms |
| --- | --- | --- | --- |
| DeepSeek, 2 runs | 113.0 | 4696 | 10334 |
| Inkling, 3 runs | 114.7 | 4403 | 8722 |

## By category

| Category | DeepSeek 1 | DeepSeek 2 | Inkling 1 | Inkling 2 | Inkling 3 |
| --- | --- | --- | --- | --- | --- |
| single_doc | 39/40 | 39/40 | 39/40 | 39/40 | 38/40 |
| cross_doc | 12/16 | 13/16 | 13/16 | 14/16 | 13/16 |
| trap | 14/14 | 14/14 | 14/14 | 13/14 | 13/14 |
| table | 10/10 | 9/10 | 9/10 | 10/10 | 9/10 |
| image | 7/8 | 7/8 | 8/8 | 8/8 | 8/8 |
| scan | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 |
| unanswerable | 11/11 | 11/11 | 11/11 | 11/11 | 11/11 |
| permission | 14/15 | 14/15 | 15/15 | 15/15 | 15/15 |

## Every question that missed at least once

"uncited": answered, and an expected document was retrieved but not cited. "refused": said there isn't enough evidence.
"wrong": any other miss.

| Question | Category | DeepSeek 1 | DeepSeek 2 | Inkling 1 | Inkling 2 | Inkling 3 |
| --- | --- | --- | --- | --- | --- | --- |
| bw010 | single_doc | uncited | uncited | uncited | uncited | uncited |
| bw016 | single_doc | pass | pass | pass | pass | refused |
| bw042 | trap | pass | pass | pass | refused | refused |
| bw058 | cross_doc | uncited | uncited | pass | pass | pass |
| bw060 | cross_doc | uncited | uncited | uncited | uncited | uncited |
| bw062 | cross_doc | uncited | uncited | uncited | uncited | uncited |
| bw063 | cross_doc | uncited | pass | uncited | pass | uncited |
| bw077 | table | pass | refused | refused | pass | refused |
| bw081 | image | wrong | wrong | pass | pass | pass |
| bw117 | permission | wrong | wrong | pass | pass | pass |
