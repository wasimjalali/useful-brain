# VERIFY.md - Useful Brain

## 1. Verification principle

Never call a change done from reading code alone. Prove it with automated checks and, for user-facing work, the running app, and report the exact commands and results. Say which check you skipped and why. When a bug escapes, add a test so it can't return. Where each check runs (light on the laptop, the rest in CI): `AGENTS.md` §4. CI is three jobs, `check`, `build` and `e2e`, rolled up into the required `ci` check, plus `pr-gates` for the `Verified:` trailer and scratch files (`docs/ci.md`).

## 2. What tests to write

- Vitest: component and logic tests in jsdom (`*.test.ts(x)` next to the code) and workerd tests for Brain and Ingestion (`workers/*/test/`), which run real D1 migrations in-process.
- Playwright (`e2e/`) on the model-free demo stack: `visual.spec.ts` for each screen's look and axe, and the member and admin flow specs. Writes the demo refuses (sign-in, upload, approve, invite) stay at a lower layer until the preview specs land (#83).
- Property tests for parsers, chunking, ACL predicates and state logic. Differential tests when swapping a system (an embedder, a store, a model path).

Test rules (every test is code someone reads, runs and fixes):

- One test per behaviour, at the lowest layer that can catch it.
- Extend an existing case table or property before adding a new example test.
- Name a test after the behaviour, never a review round or issue number.
- No wall-clock assertions or fixed sleeps; use a fake clock or an operation count.
- A bug fix shows its regression test failing on the old code (say how in the PR body or the `Verified:` trailer), then passing with the fix.
- Test data is synthetic Brightwell only (`content/northwind/` is frozen history).
- Playwright: desktop only, 1440px. Linux baselines change only through CI's `update-baselines` job (`docs/ci.md`), never from a Mac. `KNOWN_AXE` only shrinks. Specs run by file name on one worker: one that adds chats or activity sorts after `visual.spec.ts` or signs in its own visitor.

**The test map.** Catch each bug at the lowest group that can.

| Group | What | Where |
|---|---|---|
| A. Light | `npx tsc --noEmit`, `npm run typecheck:workers`, `npm run lint`, `npm test` (jsdom and workerd) | Laptop (light lock) and CI's `check` job |
| B. Build | `npm run build`, the Wrangler dry runs, the dependency audit, `npm run test:e2e` (screens, axe and flows) | CI's `build` and `e2e` jobs |
| C. Real world | Staging and the demo after a deploy, the Northwind eval | Cloud, on request |

## 3. Booting and driving

- Local stack (laptop only when Wasim asks, heavy lock): `npm run preview:cf` serves web, Brain and Ingestion on 127.0.0.1:8787 as the loopback admin. Applies local D1 migrations first (`npm run db:local`).
- Corpus: upload `content/brightwell/` in Sources as an admin and promote the draft once its checks pass (images and scans are read by Workers AI; the draft check runs the 120 Brightwell questions).
- People: `DEMO_PASSWORD=<pw> npm run seed:demo` seeds demo people into the local database.
- Deployed: only CI deploys (`docs/ci.md`): `main` to staging (synthetic data), the demo by a manual job. Fleet branches don't deploy (decision 0005).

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

- Live QA (user-facing or agent-behaviour changes): run the `live-qa` skill against staging once the fleet's merge to `main` has deployed, never a local build, in a fresh context that isn't the builder. Note `Live QA: PASS - <what you did>` on the PR plus the reel's local path (reels stay in gitignored `verify/<branch>/qa/`).
- Visual proof (UI changes): the `e2e` job's screenshots (§2); `/open` must also read on a phone. Keep other screenshots in gitignored `verify/<branch>/`.
