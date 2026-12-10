# VERIFY.md - Useful Brain

## 1. Verification principle

Never call a change done from reading code alone. Prove it with automated checks and, for user-facing work, the running app, and report the exact commands and results. Say which check you skipped and why. When a bug escapes, add a test so it can't return. Where each check runs (light on the laptop, the rest in CI): `AGENTS.md` §4. CI is two jobs, `check` and `build`, rolled up into the required `ci` check, plus `pr-gates` for the `Verified:` trailer and scratch files (`docs/ci.md`).

## 2. What tests to write

- Vitest is the only runner today: component and logic tests in jsdom (`*.test.ts(x)` next to the code) and workerd tests for Brain and Ingestion (`workers/*/test/`), which run real D1 migrations in-process.
- No Playwright yet. E2E on real user flows is a roadmap theme (#82); until it lands, cover a flow at the lowest layer that can (a workerd route test for Brain behaviour, a jsdom test for the screen).
- Property tests for parsers, chunking, ACL predicates and state logic. Differential tests when swapping a system (an embedder, a store, a model path).

Test rules (every test is code someone reads, runs and fixes):

- One test per behaviour, at the lowest layer that can catch it.
- Extend an existing case table or property before adding a new example test.
- Name a test after the behaviour, never a review round or issue number.
- No wall-clock assertions or fixed sleeps; use a fake clock or an operation count.
- A bug fix shows its regression test failing on the old code (say how in the PR body or the `Verified:` trailer), then passing with the fix.
- Test data is synthetic Northwind only.

**The test map.** Catch each bug at the lowest group that can.

| Group | What | Where |
|---|---|---|
| A. Light | `npx tsc --noEmit`, `npm run typecheck:workers`, `npm run lint`, `npm test` (jsdom and workerd) | Laptop (light lock) and CI's `check` job |
| B. Build | `npm run build`, the four Wrangler dry runs, the dependency audit | CI's `build` job |
| C. Real world | Staging and the public demo after a deploy, the Northwind eval, the Mac app | Cloud or Mac, on request |

## 3. Booting and driving

- Local stack (laptop only when Wasim asks, heavy lock): `npm run preview:cf` serves web, Brain and Ingestion on 127.0.0.1:8787 as the loopback admin. Applies local D1 migrations first (`npm run db:local`).
- Corpus: upload `content/northwind/` in Sources as an admin and promote the draft once its checks pass.
- People: `DEMO_PASSWORD=<pw> npm run seed:demo` seeds demo people into the local database.
- PR previews: none yet (#83). Staging and the demo are deployed by hand from `docs/runbooks/`.

## 4. Checks by change type, and re-runs

- Any code change (laptop): `~/.agents/tools/light-lock.sh npx tsc --noEmit`, then the same for `npm run typecheck:workers`, `npm run lint` and `npm test`.
- Wrangler config or bindings: the dry runs in CI, and `src/lib/cf/wrangler-config.test.ts` locally.
- Prompt, retrieval or model change: the Northwind battery, `npm run eval:northwind` (paid, needs Wasim's OK on the cap). Follow the global `evals` skill; commit results under `evals/results/<date>-<topic>/` and the write-up under `evals/`. Never tune on the locked 120 questions; use a tuning set (`content/northwind/tuning-abstention-questions.json`).

**Narrow to fix, wide to prove, once.** The full suite is the proof and runs once, on the final commit, as the PR's own CI run.

1. While coding, run only what you touch (`npx vitest run <file>`).
2. Before every push, run the light set once, with the `Verified:` trailer already in the commit.
3. Push once with every fix batched; don't push while a run on the branch is still going.
4. On a failure, read the log first. No test results (cancelled, install or runner failure): re-run the failed job once. A test failed: re-run it on the same commit. Fails again: real, fix it. Passes: flaky; add it to `docs/backlog.md` with the run link. Never add retries or edit a test just to pass.

## 5. Live QA and visual proof

- Live QA (user-facing or agent-behaviour changes): run the `live-qa` skill against a deployed URL, never a local build, in a fresh context that isn't the builder. Until PR previews exist, that's staging or the demo after the deploy; before merge, the proof is the jsdom and workerd tests. Note `Live QA: PASS - <what you did>` on the PR plus the reel's local path (reels stay in gitignored `verify/<branch>/qa/`).
- Visual proof (UI changes): check light and dark at phone and desktop widths for clipping, overflow, contrast and wrapping. Keep screenshots in gitignored `verify/<branch>/`.
- Mac app (`macos/`, only when the change touches it or Wasim asks): `make -C macos test|bundle|install` under the heavy lock (`docs/macos-app.md`), then drive the app window in the background with the `mac-computer-use` skill. Anything that moves is checked frame by frame from a window recording, not spaced screenshots. Artifacts go in `verify/<branch>/`.
