# Cold starts and first load: which requests are slow, and half the script for a new chat

**TL;DR.** About a quarter of requests to staging took 0.25 to 1.2 s to answer, against about 0.1 s for the rest. They are cold starts of the web Worker, and they depend on the connection: with a new connection each time 25 of 88 requests were slow, on one kept open 2 of 78, both the very first request. A browser keeps its connection, so mostly the first request of a visit is exposed. We can't change how often Cloudflare starts a fresh copy, only what each start costs. In a lab of fresh processes the web Worker's cold `/login` went from 417 to 377 ms and Brain's from 112 to 84 ms. The browser side moved much further: a new chat's first scripts went from 424 to 236 KB and a saved chat's from 424 to 342 KB (gzip), and the fonts from 155 to 47 KB. Minifying the Worker, the obvious fix, made cold starts slower, so it didn't ship.

## The question

Why do so many first responses on staging take 0.3 s and more, what can we do about it, and how much less can the browser download to open a chat (#259)? The targets were under 1 in 20 slow first responses, and about a third less script and font.

## Which requests are slow

`results/2026-12-21-cold-starts/probe.py` timed the first byte from Germany (every request through Frankfurt), after the connection was set up. "Slow" is 250 ms or more. Raw: `staging-probes.txt` beside it.

| What answers | Connection | Slow | Median |
|---|---|---|---|
| Cloudflare's edge, no Worker (`/cdn-cgi/trace`) | new each time | 0 of 14 | 28 ms |
| A static file (`/_next/static`) | new each time | 1 of 14 | 84 ms |
| Web Worker alone (`/icon.svg`, a 404 page) | new each time | 16 of 54 | 69 to 188 ms |
| Web Worker, then Brain (`/api/health`) | new each time | 9 of 34 | 95 to 117 ms |
| Web Worker alone (`/icon.svg`) | kept open | 0 of 30 | 38 ms |
| Web Worker, then Brain (`/api/health`) | kept open | 0 of 30 | 44 ms |

- **It isn't the network or the edge.** The no-Worker path on the same host never passed 47 ms.
- **It isn't the database or a Durable Object.** `/api/health` touches neither, and paths that never reach Brain are slow just as often.
- **It's a Worker starting.** A data center has many servers, and each needs its own running copy (isolate). A new connection can land on a server without one; a kept one stays where the copy already runs. Cloudflare's docs say there is no guarantee two requests reach the same isolate, and that isolates are evicted.
- **An idle connection stays warm.** 9 rounds 45 s apart on one connection: the first request of each path was slow (950 ms, then 357 ms for Brain), the other 16 took 21 to 84 ms.

## What a cold start costs

Cloudflare's own startup figure is small (15 to 25 ms for web, 25 to 38 ms for Brain, from four deploy logs), but it leaves out loading and compiling the script, and the first request, where OpenNext runs its server for the first time.

The lab (`lab.sh`, `lab-cold.mjs`) built the real Workers in CI and started each one 15 times in a new `workerd` process, taking turns, with a stub for Brain. Medians, range in brackets. An empty Worker takes 41 ms.

| | Process up | First request | Total |
|---|---|---|---|
| Web `/login`, before | 247 (242 to 254) | 170 (164 to 173) | 417 |
| Web, lighter code | 240 (234 to 244) | 168 (163 to 172) | 408 |
| **Web, lighter code and `keep_names: false`** | 219 (215 to 225) | 158 (153 to 164) | **377** |
| Brain `/health`, before | 109 (107 to 114) | 3 (3 to 4) | 112 |
| **Brain without the MCP SDK** | 81 (79 to 91) | 3 (3 to 4) | **84** |

A third request takes 10 to 13 ms (web) and 1 ms (Brain), so this is all start cost. The limiter is compiling JavaScript: 8.9 MB of it for web, most of it Next.js and React.

### What changed

- **Brain drops the MCP SDK.** A test-only MCP server shared a file with two text helpers Brain uses, so Brain parsed and ran the SDK, zod and ajv on every start. In its own file, Brain goes from 2.00 to 1.43 MB.
- **Web keeps no function names (`keep_names: false`).** OpenNext minifies the server, then Wrangler wraps every function in a `__name()` call to keep its name: 13,269 calls that preserve names like `"W"`. OpenNext documents the setting.
- **One copy of the Markdown renderer on the server, without `parse5` and `marked`** (below).

### What didn't work: minifying

`minify: true` cut the web Worker from 8.9 to 5.5 MB (gzip 1.94 to 1.62 MB) and brought the process up 71 ms sooner, but its first request took 104 ms longer: 458 ms in total for `/login` against 425 ms, with no overlap between the ranges. V8 seems to put off more of the compiling until the code first runs; we didn't trace it further. It would download faster to a server, which this lab can't see, so a trial on staging is the only way to overturn this.

## The browser's first load

Measured from Next's build manifests by `scripts/check-first-load.mjs`: every script the first HTML asks for, gzipped, and the preloaded fonts.

| | Before | After | Change |
|---|---|---|---|
| New chat, scripts | 424 KB | 236 KB | -44% |
| Saved chat, scripts | 424 KB | 342 KB | -19% |
| Fonts, any page | 155 KB | 47 KB | -70% |
| New chat, both | 579 KB | 283 KB | -51% |
| Saved chat, both | 579 KB | 389 KB | -33% |

- **A new chat doesn't load the answer view first.** The Markdown renderer was one 156 KB chunk. It, the evidence panel and the reader now load once the page is idle. The bytes still arrive, just not before the page works.
- **A saved chat keeps its answer view**, because its answers are in the first HTML.
- **`parse5` and `marked` are gone.** Streamdown imports both and our renderer never calls either.
- **The wordmark's font is one static cut**, 24 KB instead of 132 KB: it only ever draws the product name at 17px Medium.

These landed in two steps. The script changes came first (#278): a new chat at 391 KB (-32%) and a saved chat at 497 KB (-14%), with fonts still at 155 KB. The font came later, on its own, because it draws the name 3px wider and moves every screen's baseline.

The build now fails when either chat passes its budget.

## Honest caveats

- **The target of under 1 in 20 slow is met on a kept connection and not on new ones, and we can't fix the latter.** How many servers a request can land on, and how long an idle copy lives, is Cloudflare's choice. More traffic helps. A keep-warm cron doesn't: it warms one copy on one server.
- **The lab isn't staging.** It has no script download, no other tenants and a different CPU. The 10% (web) and 25% (Brain) are the parts to trust, not the milliseconds. Only staging can show what they're worth.
- **Few requests, one place, one evening.** About 200 requests from one laptop that was busy with other work. The control path on the same machine stayed fast.
