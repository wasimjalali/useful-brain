# 0010: The promote guard runs the Brightwell questions, with its floor set from a measurement

Date: 2026-12-13. Status: built (#172, fleet `fleet/corpus-v2`). Lane 4: it changes what blocks a draft from going live. Wasim chose "measure, then set" on 2026-12-13 (#173).

## Context

Every draft (an upload, a sync, a reader change) runs the locked questions' retrieval against the draft before it may be promoted, and fails `RECALL_BELOW_FLOOR` under a fixed floor. The floor was 0.95, set for the Northwind corpus, where the guard recorded 0.969 on staging. With Northwind replaced by Brightwell everywhere (#172), the guard has to ask Brightwell's 120 locked questions: Northwind's ask about documents that are no longer there.

Brightwell is harder on purpose: paraphrased questions, facts that live only in tables, images and scans, and near-duplicate trap documents. A free local gauge (the fake-provider harness, which scores Northwind 0.964) put Brightwell at about 0.92, so a 0.95 floor would have failed every staging upload after the re-seed.

## Measurement

The guard's own code (`runRetrievalBatch`, `aggregateRecall`) over the 91 seeded Brightwell documents, on the real stack: BGE-M3 embeddings in a throwaway namespace of the development Vectorize index, the BGE reranker on Workers AI and a local corpus D1, with all 988 vectors deleted afterwards. Retrieval only, no answer model; well under $0.01.

| Run | Cross-document questions count as | Recall | ACL leaks |
|---|---|---|---|
| 1 | found when any expected document is retrieved | 0.883 | 0 |
| 2 | found only when every expected document is retrieved (as Northwind's multi-hop) | 0.872 | 0 |

Both runs missed the same 11 questions outright: 5 paraphrased single-document questions, 1 trap, 3 table questions (a price sheet and the headcount CSV), and the org chart and launch whiteboard images. Run 2 also half-missed 2 cross-document questions.

## Decision

- The ingestion workflow's guard reads `content/brightwell/questions.json` (120 questions, 15 principals, the same principals as Northwind).
- `cross_doc` questions need every expected document, like Northwind's `multi_hop`, so a draft that loses one leg of a cross-document answer counts against it.
- `DRAFT_LIVE_RECALL_FLOOR` is 0.85: the measured 0.872 minus 0.02, the same margin Northwind had. Zero ACL leaks is still required.

## What follows

The floor now guards against regressions from today's retrieval on Brightwell, not against an absolute quality bar. Raising it is retrieval work measured on the tuning set (`content/brightwell/tuning-questions.json`), never on the locked 120, and the deferred Brightwell eval will show where answers suffer. When retrieval improves, a new record raises the floor with its own measurement.
