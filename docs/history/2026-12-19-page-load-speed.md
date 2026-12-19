# Page-load speed (approved 2026-12-19)

Wasim approved this plan on 2026-12-19, with a 30-second browser cache window. Raw numbers and the write-up live in `evals/results/2026-12-19-page-load/`.

## Root cause

Page time was database round trips in a row, not data size or distance. The staging corpus is 1,976 chunks, and its SQL runs in under 1 ms per query; staging is served from Frankfurt and D1 sits in Eastern Europe.

- **People (and so Sources).** `listPeople` ran one readable-count query per person, one after another: 149 people, about 152 round trips, Brain p50 6.7 s. Sources fetched that whole list for one head count.
- **Every page.** Each Brain call opened with a `PRAGMA foreign_keys = ON` round trip, which does nothing because D1 always enforces foreign keys. The shell made 4 Brain calls (`/whoami` twice on admin pages), then `/knowledge`, which shipped every chunk's text to read 2 status fields. `/admin/sources`, `/admin/groups`, `/admin/health` and opening a chat each ran their reads one by one.
- **Tail.** About 1 in 8 requests met a cold start costing 0.5 to 1.3 s (14 MB web bundle).

## Baseline (staging, full HTML, p50, 2026-12-19)

Sources 7,502 ms, People about 7,900 ms, Chat 609, Library 547, Overview 520, Evals 535, Activity 519.

## Phases, one PR each, measured on staging after each deploy

- **A. Collapse round trips.**
  - One `/shell` Brain call.
  - Batched readable counts, one per ACL shape.
  - A head-count route for Sources.
  - Parallel reads in Sources, health and the chat view.
  - No per-request PRAGMA.
  - `workers/brain/test/page-round-trips.test.ts` caps every page-load route at 3 round trips (4 to open a chat with citations).
- **B. Place Brain next to D1** with an explicit placement region. Measured before and after; reverted if it doesn't help.
- **C. Repeat visits and the tail.**
  - A 30 s client router cache for dynamic pages.
  - Find what makes the web bundle 14 MB.

## Status

- **Phase A shipped** in #218 (2026-12-19). Sources fell to 279 ms (27x) and People to 474 ms (17x); every other page is now 176 to 249 ms (`evals/system-evals/2026-12-19-page-load-round-trips.md`).
- **Phase B replaced, shipped in #220 (2026-12-19), approved by Wasim.** Instead of Worker placement, staging's corpus database moved from Bucharest to Frankfurt, beside the operations one. Sources fell to 155 ms, People to 296 ms and every other page to 89 to 117 ms (same write-up).
- **Phase C replaced, shipped in #223 to #233 (2026-12-19), approved by Wasim.** The 30 s cache wasn't shipped: a revisited chat could show without its newest answer (`docs/backlog.md`). Instead two audits' recommendations shipped: readable counts from one corpus read, lighter table rows, chat-answer waits from 26 to 7, parallel searches, keyword first, a shorter reveal and overlays loaded on first use. People fell to 164 ms (48x overall) and Sources to 128 ms (59x); chat answers take about 2.9 s server time, from about 5.1 s (same write-up). Searching before the model's first call (#234) was measured and stays off.
- **Done.** Both targets are met.

## Targets

Sources and People at or under 250 ms (about 30x). The other pages at or under 200 ms.
