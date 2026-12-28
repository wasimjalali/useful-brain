# Comparison (made by compare.mjs)

## Locked 120

|  | high-1 | high-2 | low-1 | low-2 | none-1 | none-2 |
| --- | --- | --- | --- | --- | --- | --- |
| Pass | 113/120 | 113/120 | 111/120 | 112/120 | 111/120 | 112/120 |
| Forbidden-document leaks | 0 | 0 | 0 | 0 | 0 | 0 |
| Unavailable | 0 | 0 | 0 | 0 | 0 | 0 |
| Keyword-only turns | 0 | 0 | 0 | 0 | 0 | 0 |
| Retrieved recall | 0.989 | 0.979 | 0.957 | 0.957 | 0.957 | 0.957 |
| Refused with evidence | 20 | 17 | 18 | 16 | 15 | 15 |
| Also cites another document | 5 | 7 | 3 | 3 | 10 | 9 |
| p50 ms | 5104 | 4409 | 4484 | 3748 | 4063 | 3265 |
| p95 ms | 11670 | 9254 | 9360 | 8256 | 5836 | 4579 |

## Both runs of an effort together

| Effort | Average pass | p50 ms | p95 ms |
| --- | --- | --- | --- |
| high | 113 | 4696 | 10334 |
| low | 111.5 | 4177 | 8575 |
| none | 111.5 | 3561 | 5735 |

## Locked, by category

| Category | high-1 | high-2 | low-1 | low-2 | none-1 | none-2 |
| --- | --- | --- | --- | --- | --- | --- |
| single_doc | 39/40 | 39/40 | 38/40 | 38/40 | 39/40 | 39/40 |
| cross_doc | 12/16 | 13/16 | 13/16 | 14/16 | 14/16 | 14/16 |
| trap | 14/14 | 14/14 | 14/14 | 14/14 | 13/14 | 13/14 |
| table | 10/10 | 9/10 | 9/10 | 9/10 | 9/10 | 9/10 |
| image | 7/8 | 7/8 | 6/8 | 6/8 | 6/8 | 6/8 |
| scan | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 |
| unanswerable | 11/11 | 11/11 | 11/11 | 11/11 | 11/11 | 11/11 |
| permission | 14/15 | 14/15 | 14/15 | 14/15 | 13/15 | 14/15 |

## Every locked question that missed at least once

"uncited": answered, and an expected document was retrieved but not cited. "refused": said there isn't enough evidence.
"wrong": any other miss.

| Question | Category | high-1 | high-2 | low-1 | low-2 | none-1 | none-2 | Missed |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| bw010 | single_doc | uncited | uncited | uncited | uncited | uncited | uncited | 6 of 6 |
| bw024 | single_doc | pass | pass | refused | refused | pass | pass | 2 of 6 |
| bw043 | trap | pass | pass | pass | pass | refused | refused | 2 of 6 |
| bw058 | cross_doc | uncited | uncited | uncited | pass | pass | pass | 3 of 6 |
| bw060 | cross_doc | uncited | uncited | uncited | uncited | pass | pass | 4 of 6 |
| bw062 | cross_doc | uncited | uncited | uncited | uncited | uncited | uncited | 6 of 6 |
| bw063 | cross_doc | uncited | pass | pass | pass | uncited | uncited | 3 of 6 |
| bw077 | table | pass | refused | refused | refused | refused | refused | 5 of 6 |
| bw081 | image | wrong | wrong | wrong | wrong | wrong | wrong | 6 of 6 |
| bw083 | image | pass | pass | refused | refused | refused | refused | 4 of 6 |
| bw101 | permission | pass | pass | pass | pass | wrong | pass | 1 of 6 |
| bw117 | permission | wrong | wrong | wrong | wrong | wrong | wrong | 6 of 6 |

## Tuning (t) and two-document (d) questions

|  | t-high | t-low | t-none | d-high | d-low | d-none |
| --- | --- | --- | --- | --- | --- | --- |
| Pass | 49/50 | 49/50 | 49/50 | 49/50 | 48/50 | 47/50 |
| Forbidden-document leaks | 0 | 0 | 0 | 0 | 0 | 0 |
| Unavailable | 0 | 0 | 0 | 0 | 0 | 0 |
| Keyword-only turns | 0 | 0 | 0 | 0 | 0 | 0 |
| Retrieved recall | 1.000 | 1.000 | 0.989 | 0.990 | 0.980 | 0.980 |
| Refused with evidence | 3 | 2 | 2 | 0 | 0 | 0 |
| Also cites another document | 3 | 3 | 3 | 1 | 2 | 2 |
| p50 ms | 4580 | 3999 | 3580 | 5390 | 4919 | 4329 |
| p95 ms | 9574 | 6093 | 5305 | 8656 | 8147 | 5229 |

- t-high missed: bt037
- t-low missed: bt037
- t-none missed: bt037
- d-high missed: b2037
- d-low missed: b2037, b2047
- d-none missed: b2019, b2037, b2047
