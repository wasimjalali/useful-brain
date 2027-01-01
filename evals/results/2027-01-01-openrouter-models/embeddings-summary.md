# embeddings, 2027-01-01

| Embeddings | First (of 25) | Top 8 | Top 24 | Top 8 English (of 15) | Top 8 German (of 10) | Lowest cosine with ours (50 texts) | p50 | p95 | All texts | Failed calls | Bar |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| baai/bge-m3 on DeepInfra | 18 | 24 | 25 | 14 | 10 | 1.00000 (middle 1.00000) | 0.27 s | 1.24 s | $0.0015 | 0 | missed: p95 |
| baai/bge-m3 on Parasail | 18 | 24 | 25 | 14 | 10 | 1.00000 (middle 1.00000) | 0.43 s | 1.27 s | $0.0015 | 0 | missed: p95 |
| qwen/qwen3-embedding-8b | 21 | 25 | 25 | 15 | 10 | - | 0.64 s | 1.91 s | $0.0013 | 0 | missed: clear gain, p95 |
| cohere/embed-5-fast | 22 | 25 | 25 | 15 | 10 | - | 0.20 s | 0.27 s | $0.0108 | 0 | missed: clear gain |

Spent by this step: $0.0151, counted from the replies, at most $0.15.
By the key's own count: $0.0043 by this step, $0.1264 in all, of $5.00 for all tests.
