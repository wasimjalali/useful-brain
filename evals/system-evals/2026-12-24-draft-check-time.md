# Where a draft's minutes go

2026-12-24, #379. From Sync now to a draft that can go live took 7 to 12 minutes in live QA, even for a one-line edit. This finds where the time went, what was cut and what can't be cut cheaply.

## What ran

- **Staging step timings.** Cloudflare Workflows keeps each step's start and end. We read 2 Drive syncs and 1 of their file jobs from before #373, and 8 checked drafts from after it (6 uploads, 2 deletions), all on 2026-12-23. For the base copy: 12 drafts, 2 before #373 and 10 after (`copy-refusals.txt`). The library holds 91 documents, 988 chunks.
- **Index lag, on three throwaway Vectorize indexes** (1,024 dimensions, 18,000 vectors each, deleted after). `index-lag.py` sent the same 1,000 new vectors three ways, 5 rounds. `index-lag-real-order.py` repeated it in the order a draft writes, 6 rounds. The ways ran at the same time, one per index, rotating between rounds. A round ends when every sampled id can be read back. No write failed.
- Cost: within the Vectorize allowance. No model calls beyond what staging had already run.

## Where 11.5 minutes went

The one-line edit, before #373 (`ds-2929c535`):

| Part | Seconds |
|---|---|
| Listing, fetching and opening the draft | 12 |
| Waiting for its own files, looking every 30 s | 124 |
| Waiting for the index to show the draft's vectors | 342 |
| Retrieval and ACL guard, six batches in a row | 205 |

The file's own job finished 100 s after it was queued, and 90 s of that was also a 30 s poll, for a base copy that takes about 20 s.

#373 already ran the six batches side by side (205 s to about 25 s) and polled the base copy every 3 s. In the 8 drafts since, the checks took a median of 225 s (178 to 313). The index wait was 190 s of it (140 to 286).

## The copy that Vectorize refuses

Every draft copies the live library into its own namespace: 50 upserts of 20 vectors. Before #373 they went one after another and took 82 and 85 s. #373 sent them six at a time, and in 4 of the 10 copies since, Vectorize refused some (`40041: Too Many Requests`):

| Copies since #373 | Count | Seconds | Refused upserts | Most tries one step needed |
|---|---|---|---|---|
| None refused | 6 | 15 to 18 | 0 | 1 |
| Some refused | 4 | 67 to 119 | 21 to 32 | 3, 4, 4 and 4 |

A step gets 4 tries. In three of those drafts a step passed only on its last one, so one more refusal would have failed the whole draft.

## Would bigger writes show up sooner?

Cloudflare's docs say to put more vectors in fewer requests.

| 1,000 vectors as | Median until all are visible | Range |
|---|---|---|
| 50 x 20, one after another | 150 s | 116 to 237 |
| 5 x 200 | 153 s | 68 to 189 |
| 1 x 1,000 | 96 s | 36 to 116 |

That looked like a win, but a draft also writes its changed file right after the copy. In that order:

| Copy, then 3 more vectors | Median | Range |
|---|---|---|
| 50 x 20, six at a time | 141 s | 113 to 185 |
| 1 x 1,000 | 140 s | 94 to 188 |
| 1 x 1,000 with nothing after it | 75 s | 37 to 110 |

**No measurable difference.** The limiter looks like Vectorize's asynchronous index jobs: a write that arrives after a job started waits for the next one, however small it is. So one big upsert doesn't shorten the index wait. It's worth it for the refusals above. These tests couldn't show those: they wrote through Cloudflare's HTTP API, and no write was refused.

## What changed

- The copy reads the library's vectors six reads at a time and sends up to 1,000 in one upsert, one page after another. A library this size is one upsert instead of 50.
- A sync looks for its files every 3 s for the first minute, then every 30 s. In the syncs above, with a copy that takes under a minute, that's up to 100 s less.
- Reconciliation looks every 15 s for about the first 4 minutes. The gaps had grown to 30 and 45 s just when the index was ready, so this saves at most 30 s a draft. The waits still add up to about 19 minutes before it gives up (the looks come on top), and what it checks is the same.
- Sources and Settings say the checks usually take up to 5 minutes. 7 of the 8 drafts did; the slowest took 5 min 13 s.

## Not done

Sending the whole draft, changed files included, in one upsert at the end would save about a minute by the last table. It means embedding files without storing their vectors until every file is in, which changes how uploads report progress and fail one by one. Not worth it for a minute.

## Limits of this

The lag tests ran from a laptop through Wrangler, not from a Worker, on random vectors, so staging's own lag is higher (median 190 s from reserving the checks, looks and listing included). The tests compare ways of writing; they don't predict staging's minutes. None of the changes had run on staging when this was written.

Raw data and scripts: [`results/2026-12-24-draft-check-time/`](../results/2026-12-24-draft-check-time/).
