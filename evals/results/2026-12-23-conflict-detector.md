# Conflict detector (2026-12-23)

Issue #345. The feature (#346) ships only if precision on the held-out set is at least 80%.

**Result.** The frozen configuration `conflicts-v3` scored **96.8% precision (30 of 31 flags) and 100% recall (30 of 30)** on the held-out set, so it ships (decision 0019). On the tuning set it found 23 of 24 with no false flag. On Brightwell, where nobody planted any, it raised 9 flags on 8 clashes; read by hand, 4 clashes look real, 3 debatable and 1 wrong. Expect real libraries to land nearer that.

## Question

Can a cheap two-stage detector name passages in two documents that contradict each other, precisely enough to show an admin? The last detector scored 0% precision.

A conflict is one realistic situation inside the scope of both passages where no single action, or belief about a fact, satisfies both (CLASH, arXiv 2611.36774).

## Setup

| | |
|---|---|
| Code | `src/lib/conflicts/` (detector), `evals/conflicts/` (harness) |
| Chat model | DeepSeek V4.1 Flash, `@cf/deepseek-ai/deepseek-v4.1-flash-1017`, temperature 0, seed 7, thinking off |
| Embeddings | BGE-M3 on the production chunker's chunks (`300-30-v1`), same input as ingestion (the chunk text alone) |
| Tuning set | `content/conflicts/tuning.json`: 40 documents, 24 conflicts, 48 near misses |
| Unlabelled library | `content/brightwell`: 91 documents, 988 chunks |
| Prices | $0.30 per million input tokens, $0.006 cached, $1.20 output, $0.012 for embeddings (Cloudflare's list, read 2026-12-23) |

**Stage 1, candidates.** Each chunk's 4 nearest neighbours in other documents (cosine 0.5 or more), at most 1,600 pairs. Every chunk's closest neighbour goes first, then the second. One call screens 8 pairs and quotes the clause on each side, or says none.

**Stage 2, check.** Each pair alone, with titles, effective dates, the document's opening and 5 clauses either side. The model states both scopes, a shared situation, what each side requires there, then its verdict. A yes needs a second yes with the two sides swapped. The host rejects a quote that isn't in its passage, a missing situation, equal claims and a "yes, both can be done". An unreadable reply counts as "couldn't check".

**Scoring, fixed before the first run.** A flag is correct when its two documents match a labelled conflict and, on each side, the labelled quote lies inside the flagged chunk or overlaps the flagged quote. Every other flag is a false positive, unlabelled pairs included. Several flags for one conflict count once.

## Results on the tuning set

| Run | Precision | Recall | False flags | Chat calls | Cost |
|---|---|---|---|---|---|
| v1 | 100% (22/22) | 92% (22/24) | 0 | 194 | $0.078 |
| v2 | 88% (23/26) | 96% (23/24) | 3, all on unlabelled pairs | 156 | $0.063 |
| **v3, frozen** | **100% (23/23)** | **96% (23/24)** | 0 | 152 | $0.061 |

The screen drops most near misses before stage 2 sees them, so stage 2 was also given all 72 labelled pairs directly:

| Stage 2 alone | Conflicts confirmed | Near misses wrongly flagged | By kind |
|---|---|---|---|
| v2 | 23/24 | 2/48 | other role: 2 |
| **v3** | 23/24 | 1/48 | other role: 1 |

What changed between versions, each for a reason that holds outside this set:

- **v1 to v2.** 4 neighbours instead of 6, and the pair limit cuts by neighbour rank instead of similarity. All 24 conflicts were a chunk's closest neighbour, but by similarity they sat as low as 343rd (`tuning-neighbour-ranks.txt`), so a similarity cut would drop them in a big library. A reranker has nothing to add when the right pair is already first, so there is none. The prompt also said that following the stricter of two figures doesn't make them agree. That found one more conflict and caused false flags.
- **v2 to v3.** That sentence is gone. New rules: silence isn't a contradiction, a clash can't rest on a figure or a double role neither text mentions, and when unsure say no. A difference line that's too long is cut at a word instead of losing the conflict.

**The second vote earns its cost.** In v1 it overruled 3 first votes: 2 would have been false flags, 1 was a real conflict.

**The miss** (ct009) is two deadlines for the same notice, 48 and 72 hours. Meeting the shorter one satisfies both, so the two votes split.

**The remaining stage 2 false flag** (ct039): hiring managers may see salary bands, interviewers may not. The model points at a hiring manager who also interviews. That's arguable.

## Brightwell, once, with v3

299 chat calls and 50 embedding calls, $0.22. It screened 1,600 pairs and left 1,439 lower-ranked ones out. 87 went to stage 2 and 9 came out. The verdicts below are one reader's judgement (the agent that built the detector), not labels.

| # | Difference line | Documents | Reading |
|---|---|---|---|
| 1 | Quote validity extension: none or manager-approved | Deal Desk Playbook, Proposal and Quote Process | Real |
| 2 | Candidate data retention from process end or last activity | Recruiting and Interview Policy, Data Retention Policy | Real |
| 3 | Deal Desk review for sub-$50k standard deals: skip or required | Deal Desk Playbook, Sales Kickoff 2027 Notes | Real, for a named account |
| 4 | F-110 required for any approved purchase or only above limit | Procurement Forms Guide, Purchasing and Vendor Policy | Debatable: may be loose wording |
| 5 | Region change after go-live: allowed by migration or forbidden | Platform Architecture Overview, Lantern Portal Admin Guide | Debatable: both end in a migration project |
| 6 | Invoice currency set by contract or quote | Customer Invoicing, Deal Desk Playbook | Debatable: the quote comes before the contract |
| 7 | Candidate data retention clock: end of process or last active | Same two as #2 | Real, but the same clash as #2 (the policy says it in its text and in a table) |
| 8 | No-reply closure after 7 days or 10 business days | Support Macros Library, Support SLA Policy | Real |
| 9 | Unacknowledged P0 escalation: engineering secondary/manager or support… | On-Call Rotation Policy, Support Channels and Hours | Wrong: two different on-call teams |

#2 and #7 count once under the scoring rule. So precision here is between 50% (4 of 8) and 88% (7 of 8), depending on the debatable three: this is no proof of 80% on a real library. Nothing was changed after this run.

## Held-out set, once, with v3

45 documents, 30 conflicts, 60 clear pairs. Another model wrote it, a third audited it blind (90 of 90 labels agreed) and the detector's builder never opened it. One run, on 2026-12-23, after the configuration was frozen.

| Precision | Recall | False flags | Pairs screened | Sent to stage 2 | Chat calls | Cost |
|---|---|---|---|---|---|---|
| **96.8% (30/31)** | **100% (30/30)** | 1 | 351 | 90 | 168 | $0.077 |

- **The false flag** is on a pair nobody labelled: one document says entry to a prize draw is free and depends on nothing, another excludes booth volunteers. It counts as wrong.
- **Not lucky matching.** Counted more strictly, on the flagged words and not on the chunk around them, all 30 still match.
- **How sure.** 30 of 31 allows a true precision as low as 83% (exact 95% interval). The set is now used up: a new version needs a new one.

## Cost

$0.50 in all, of a $1.50 cap: $0.21 for tuning (a first attempt that stopped on the rate limit included), $0.22 for Brightwell and $0.08 for the held-out set. A library of about 90 documents costs $0.22 and 299 chat calls a scan. In the product the embeddings already exist.

## Known weaknesses

- **The tuning set is easier than real documents.** Its chunks average about 200 characters and hold one rule each; Brightwell's average about 600. The Brightwell reading is the better guide.
- **Small sample.** 23 right out of 23 still allows a true precision as low as 85% (exact 95% interval).
- **Same clash, two flags** when a document states a rule twice. The host merges only overlapping quotes.
- **Teams with similar names.** The Brightwell false flag mixed up support on-call and engineering on-call.
- **Big libraries aren't fully covered.** The limit left 1,439 of Brightwell's 3,039 pairs unscreened. `overLimit` reports it.
- **Rate limit.** Workers AI's per-minute limit, shared by the account, refused 78 attempts during the Brightwell run. The harness waits and tries again; #346 needs its own answer.
- **Conflicts within one document** are out of scope.

## Reproduce

```bash
~/.agents/tools/heavy-lock.sh evals/conflicts/run.sh --set tuning --out evals/results/<dir>/<run>
~/.agents/tools/heavy-lock.sh evals/conflicts/run.sh --set tuning --verify-labelled --out evals/results/<dir>/<run>
~/.agents/tools/heavy-lock.sh evals/conflicts/run.sh --set held-out --out evals/results/2026-12-23-conflict-detector/held-out-v3
```

Raw results are in `2026-12-23-conflict-detector/`, one folder per run: `result.json` (configuration, prompts, flags, score, usage) and `transcript.json` (every model input and reply). v1's `result.json` has no system prompts, because the harness didn't record them yet. They were v2's, without the "stricter of the two" sentence and with a difference line of "under 60 characters naming what differs and both values".
