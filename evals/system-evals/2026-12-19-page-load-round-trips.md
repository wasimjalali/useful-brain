# Page load: from 7.5 s to under 0.2 s by counting database round trips

**TL;DR.** Staging's Sources page took 7.5 seconds to load and People about 7.9. The data wasn't big and the database wasn't far away. The cause was the number of database round trips the pages made one after another: People made one query per person, 149 in a row. Collapsing every page-load route to at most 3 sequential round trips (4 for opening a chat with citations) made Sources 27x faster (7,502 to 279 ms at p50) and People 17x faster (about 7,900 to 474 ms). Every other page got 2.1 to 3.4x faster, now 176 to 249 ms. Shipped in #218. Moving the corpus database from Bucharest to Frankfurt, beside the operations one (#220), then took Sources to 155 ms (48x overall), People to 296 ms (27x overall) and every other page to 89 to 117 ms (5 to 6x overall).

## The question

Why do staging's pages, Sources above all, load slowly, and how much faster can they get?

## Setup

- **Target:** staging (`brain-app`), Next.js 16 on OpenNext with the Brain Worker behind a service binding, two D1 databases.
- **Who and where:** an admin account; the browser in Germany, served from Cloudflare's Frankfurt data center.
- **What was timed:** each page's full server-rendered HTML, from request to the end of the stream. That includes every Suspense boundary, so it's the moment the page is fully there.
  - The harness, `results/2026-12-19-page-load/page-bench.js`, runs inside Wasim's signed-in Aside browser with its cookie-carrying `fetch`. The session cookie never left the browser.
  - It runs sequentially, with a cache-busting query on each request.
- **Runs:** 20 per page (12 for Sources and People before the fix, because each run took 7.5 s).
- **When:** before at about 17:00 UTC on 2026-12-19; after at about 18:10 UTC, minutes after #218 deployed (`73ca3e3`). Same data, same harness, same page order.
- **Cost:** none. No model calls, read-only pages.

## Root cause

- **Not data size.** The corpus is 1,976 chunks in 182 documents. Its queries run in under 1 ms of SQL each, and a readable-count query in 6 ms.
- **Not distance to the user.** The browser is served from Frankfurt.
- **Round trips in a row.** Each costs a network hop from the Worker to the database.
  - **People.** `listPeople` awaited one readable-document count per person inside a loop: about 152 sequential trips. Brain's own log put `admin-people` at p50 6.7 s.
  - **Sources.** It waited on that whole People list to show one number ("All N people").
  - **Every Brain call** opened with `PRAGMA foreign_keys = ON`. That's a wasted trip: D1 always enforces foreign keys.
  - **The shell** called `/whoami` (twice on admin pages), `/conversations` and `/workspace`. Then it called `/knowledge`, which loaded every chunk's text to report 2 status fields.
  - **Groups, the Sources view, health and opening a chat** each read one query after another.
- **The two databases sit in different data centers.** D1's query metadata (`served_by_colo`) shows operations in Frankfurt and corpus in Bucharest. A corpus round trip from Frankfurt costs about 40 ms, an operations one about 10 ms. That is why the corpus-heavy People count was so expensive per person.

## Results

**Sources of the numbers:**
- **Committed snapshots back these:** the page timings (`baseline-staging.txt`, `after-phase-a-staging.txt`), the Brain route timings and each database's data center (`brain-routes-and-colos.txt`), and the round-trip counts (a test you can re-run).
- **Prose only, read once from staging on 2026-12-19:**
  - the corpus counts (1,976 chunks, 182 documents) and the 6 ms count query (`wrangler d1 execute`);
  - 149 people in 23 distinct ACL cases;
  - the ~40 ms and ~10 ms per-wave costs (inferred from the Brain timings);
  - the 5-of-40 health-endpoint cold starts.

### Full page, p50 (ms)

| Page | Before p50 | After p50 | After p90 | Speed-up |
|---|---|---|---|---|
| Sources | 7,502 | 279 | 453 | 27x |
| People | ~7,900 (7,462 and 8,401, two batches) | 474 | 603 | 17x |
| Chat | 609 | 180 | 225 | 3.4x |
| Library | 547 | 200 | 303 | 2.7x |
| Overview | 520 | 188 | 232 | 2.8x |
| Evals | 535 | 176 | 199 | 3.0x |
| Activity | 519 | 249 | 425 | 2.1x |

### Brain route, p50 (ms)

Source: `results/2026-12-19-page-load/brain-routes-and-colos.txt`.

Brain's own log, sampled at 10%. The before figures come from 7 days of traffic; the after figures from the first 40 minutes, with n from 1 to 14, so read them as indicative.

| Route | Before | After |
|---|---|---|
| `admin-people` | 6,717 | 211 |
| `admin-sources` | 646 | 122 |
| Shell (`whoami` 107 then `knowledge` 302) | ~410 | 106 (`/shell`) |
| `admin-health` | 221 | 101 |

### Sequential D1 round trips per route

Measured by `workers/brain/test/page-round-trips.test.ts` on a 29-person test workspace.

| Route | Before | After |
|---|---|---|
| People | 32 (about 152 on staging; grows with head count) | 3 (fixed) |
| Groups | 21 | 3 |
| Sources | 10, plus the People wait | 3 |
| Shell | 12 | 3 |
| Opening a chat with citations and a ticket | 11 | 4 |

## What changed (#218)

- **Readable counts.**
  - A person's readable count reads their id only in the ACL predicate's private branch. So people with the same roles and departments who own no private document share one count.
  - Each distinct case still runs the unchanged predicate, all in one D1 batch: 23 cases for staging's 149 people.
  - A differential test checks every person against the per-person oracle.
- **Sources** reads a head count from `/admin/people/count` and its own view in two parallel waves.
- **The shell** is one `/shell` call: one sign-in check, then identity, chats, workspace names and the admin corpus status (one statement, no inventory).
- **No per-request PRAGMA on the page-load path.** Login, logout, invite accept, demo sign-in, deleting a chat and the loopback seed still run it (`docs/backlog.md`).
- **Health and opening a chat** read in parallel waves. The chat's ticket now comes in the approval's own query.

## Vetting

- **Limiter.**
  - Brain routes now take 100 to 300 ms against a 3-to-4-wave floor, with corpus waves at about 40 ms to Bucharest.
  - The rest of each page is the web Worker's render and the network from the browser: a static asset takes about 70 ms from this machine.
  - People's 474 ms is the Groups call (300 ms: 17 readable-count statements in its batch, roughly 6 ms of SQL each, plus 2 corpus waves), then the render of a 1.2 MB HTML table.
- **Errors.** No run hit the sign-in page: that is checked on every run. Status, final path and size were recorded for the first run of each page only. All were 200 on their own path, and sizes match between before and after (for example Sources 546,080 and 546,037 characters). The harness now records all three for every run.
- **Repeatability.** 20 runs per side (12 before for Sources and People). The before runs sit within 7,281 to 8,881 ms; the after runs mostly within 150 to 600 ms. The gap is far wider than either range.
- **Caveat: not interleaved.** The old build is gone once the new one deploys, so before and after ran about 70 minutes apart, not as A, B, A, B.
- **Cold starts.** Each page has at most 1 run over 900 ms (cold starts, see below), so the p50s aren't affected.
- **Relevance.** These are the full page loads a person waits on, not micro-benchmarks.

## Honest caveats

- **Cold starts.** They still happen, costing 0.5 to 1.3 s: 5 of 40 requests to the health endpoint before the change, and 6 of 140 page runs after (about 1 in 23). The web bundle is 14 MB. Phase A doesn't address it.
- **The 4th wave.** Opening a chat with citations takes 4 waves, because cited titles need the evidence's document ids first.
- **Different users.** Numbers come from one admin, in one country, on synthetic data.

## Phase B: the corpus database moved to Frankfurt (#220)

- **What changed.** Staging's corpus database was copied exactly into a new D1 database served from Frankfurt, beside the operations one. Both Workers now bind it, and the Bucharest one is deleted. No code changed.
- **Copy check.** Every table's data export matched the old database byte for byte, and so did the schema, the autoincrement counters and full-text search counts on 5 terms. Before the delete, a fresh export of the old database still matched the backup (14 of 14 tables), so no write landed there after the copy.
- **When.** About 19:20 UTC on 2026-12-19, 5 minutes after the deploy (`63e606f`). Same harness, account, page order and 20 runs per page. Raw: `results/2026-12-19-page-load/after-corpus-move-staging.txt`.

| Page | Original p50 | After #218 p50 | After #220 p50 | After #220 p90 | #220 alone | Overall |
|---|---|---|---|---|---|---|
| Sources | 7,502 | 279 | 155 | 175 | 1.8x | 48x |
| People | ~7,900 | 474 | 296 | 413 | 1.6x | 27x |
| Chat | 609 | 180 | 117 | 151 | 1.5x | 5.2x |
| Library | 547 | 200 | 106 | 171 | 1.9x | 5.2x |
| Overview | 520 | 188 | 102 | 122 | 1.8x | 5.1x |
| Evals | 535 | 176 | 89 | 132 | 2.0x | 6.0x |
| Activity | 519 | 249 | 102 | 120 | 2.4x | 5.1x |

- **Errors.** All 140 runs returned 200 on their own path, none hit the sign-in page, and sizes match the earlier runs.
- **Cold starts.** 1 run in 140 (Chat, 851 ms). People's 2 runs over 400 ms are its normal spread, not cold starts.
- **Against the plan's targets.** Sources (155 ms) and every page under 200 ms meet them. People (296 ms) misses its 250 ms target: its Groups call still runs 17 readable-count statements, and it renders a 1.2 MB table.
- **Same caveat as above.** Before and after ran about an hour apart, not interleaved.

## Next

- **People.** Count every reader from one query of the generation's access rules instead of one statement per access case, and slim the table's markup. Two audits (DeepSeek V4.1 Flash, Muse Ember 1.1) proposed both.
- **A 30-second client router cache** needs a chat-specific refresh first. Without one, a revisited chat can show without its newest answer. Access-dependent pages need a way to drop it when someone's access changes.

## Reproduce

In the Aside REPL, signed in to staging, define the variables and paste the harness, one page per call:

```js
const BASE = 'https://brain-app.usefulbuild.com'; const PATHS = ['/admin/sources']; const N = 20;
// then paste evals/results/2026-12-19-page-load/page-bench.js
```

Round trips:

```bash
npx vitest run --config workers/brain/vitest.config.mts test/page-round-trips.test.ts
```

Raw results: `results/2026-12-19-page-load/baseline-staging.txt`, `after-phase-a-staging.txt` and `after-corpus-move-staging.txt` (page timings). `brain-routes-and-colos.txt` holds the Brain log extracts and each database's serving data center.
